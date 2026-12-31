import { load as parseHTML, CheerioAPI } from 'cheerio';
import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';

const makeAbsolute = (
  relativeUrl: string | undefined,
  baseUrl: string,
): string | undefined => {
  if (!relativeUrl) return undefined;
  try {
    if (relativeUrl.startsWith('//')) {
      return new URL(baseUrl).protocol + relativeUrl;
    }
    if (
      relativeUrl.startsWith('http://') ||
      relativeUrl.startsWith('https://')
    ) {
      return relativeUrl;
    }
    return new URL(relativeUrl, baseUrl).href;
  } catch {
    return undefined;
  }
};

class ixdzs8Plugin implements Plugin.PluginBase {
  id = 'ixdzs8';
  name = '爱下电子书';
  site = 'https://ixdzs8.com/';
  version = '2.2.11';
  icon = 'src/cn/ixdzs8/favicon.png';

  imageRequestInit = {
    headers: {
      Referer: this.site,
    },
  };

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}hot/?page=${pageNo}`;
    const response = await fetchApi(url);
    // The site has no page after the last one of the list.
    if (pageNo > 1 && response.status === 404) return [];
    const $ = await this.openPage(response, url);
    const novels: Plugin.NovelItem[] = [];
    const processedPaths = new Set<string>();

    $('ul.u-list > li.burl').each((_i, el) => {
      const $el = $(el);

      const $link = $el.find('.l-info h3 a');
      const novelPath: string | undefined = $link.attr('href')?.trim();
      const novelName: string | undefined = (
        $link.attr('title') ||
        $link.text() ||
        ''
      ).trim();
      const novelCover: string | undefined = $el
        .find('.l-img img')
        .attr('src')
        ?.trim();

      if (novelPath && novelName) {
        novels.push({
          name: novelName,
          path: novelPath,
          cover: makeAbsolute(novelCover, this.site),
        });
        processedPaths.add(novelPath);
      }
    });

    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const novelUrl = makeAbsolute(novelPath, this.site);
    if (!novelUrl) throw new Error('Invalid novel URL');

    const $ = await this.openPage(await fetchApi(novelUrl), novelUrl);
    const $novel = $('div.novel');
    const $intro = $('p#intro.pintro');
    // Remove any child elements you don't want, e.g., the "read more" icon
    $intro.find('span.icon').remove();
    // Get text and normalize whitespace
    const summary = $intro
      .html() // get inner HTML
      ?.replace(/<br\s*\/?>/gi, '\n') // convert <br> to line breaks
      .replace(/<[^>]+>/g, '') // remove remaining tags like <font>
      .replace(/\u3000/g, ' ') // replace full-width spaces
      .replace(/&nbsp;/g, ' ') // replace spaces
      .split('\n') // split into lines
      .map(line => line.trim()) // trim each line
      .filter(line => line.length > 0) // remove empty lines
      .join(' '); // join into one paragraph

    const $tagsDiv = $('div.panel div.tags');
    // find all <a> inside <em> and get their text
    // Select <p> that contains <a.nsort>

    const statOngoing = $novel.find('.n-text p span.lz').text().trim();
    const statEnd = $novel.find('.n-text p span.end').text().trim();
    let detail: 'Ongoing' | 'Completed' | 'Unknown' = 'Unknown';
    if (statEnd.length > 0) {
      detail = 'Completed';
    } else if (statOngoing.length > 0) {
      detail = 'Ongoing';
    } else {
      detail = 'Unknown';
    }

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: $novel.find('.n-text h1').text().trim() || 'Untitled',
      cover: makeAbsolute($novel.find('.n-img img').attr('src'), this.site),
      summary: summary,
      author: $novel.find('.n-text p a.bauthor').text().trim() || undefined,
      genres: $tagsDiv
        .find('em a')
        .map((_i, el) => $(el).text().trim())
        .get()
        .filter(tag => tag.length > 0) // remove empty strings
        .join(', '),
      status:
        detail === 'Ongoing'
          ? NovelStatus.Ongoing
          : detail === 'Completed'
            ? NovelStatus.Completed
            : NovelStatus.Unknown,
      chapters: [],
    };

    const chapterListPath = $('#bid').attr('value'); // get bid from page
    if (chapterListPath) {
      novel.chapters = await this.parseChapterList(chapterListPath);
    }

    return novel;
  }

  async parseChapterList(bid: string | number): Promise<Plugin.ChapterItem[]> {
    // Convert bid to string just in case
    const bookId = String(bid);

    // POST request to fetch chapter list JSON
    const url = `${this.site}novel/clist/`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `bid=${bookId}`,
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch chapters for bid=${bookId}`);
    }

    const json: ChapterJSON = await res.json();

    if (json.rs !== 200 || !Array.isArray(json.data)) {
      throw new Error('Invalid response format from chapter list');
    }

    // Build chapters array
    const chapters: Plugin.ChapterItem[] = json.data.map(ch => {
      return {
        name: ch.title,
        path: ch.ctype === '0' ? `read/${bookId}/p${ch.ordernum}.html` : '', // only normal chapters get link
        releaseTime: undefined, // optional, not provided here
      };
    });

    return chapters;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const chapterUrl = makeAbsolute(chapterPath, this.site);
    if (!chapterUrl) throw new Error('Invalid chapter URL');

    const $ = await this.chapterPage(chapterUrl);
    const $content = $('article section');

    // Remove ads & junk
    $content
      .find(
        'script, style, ins, iframe, [class*="abg"], [class*="ads"], [id*="ads"], [class*="google"], [id*="google"], [class*="recommend"], div[align="center"], p:contains("推薦本書"), a[href*="javascript:"]',
      )
      .remove();

    // Drop empty <p>
    $content.find('p').each((_i, el) => {
      const $p = $(el);
      if (!$p.text().trim() && !$p.find('img').length) $p.remove();
    });

    // Remove HTML comments
    $content
      .contents()
      .filter(function () {
        return this.type === 'comment';
      })
      .remove();

    // Unwrap <font>
    $content.find('font').each((_i, el) => {
      const $el = $(el);
      $el.replaceWith($el.html() || '');
    });

    // One paragraph for each block of the page. A line break of the HTML
    // source is only a space, so another character marks the blocks. U+FFFC
    // holds the place of a picture.
    const mark = '\u2029';
    const images: string[] = [];
    $content.find('img').each((_i, el) => {
      images.push($.html(el));
      $(el).replaceWith(`${mark}\uFFFC${mark}`);
    });
    $content.prepend(mark).find('p, div, br').before(mark).after(mark);
    const chapterText = $content
      .text()
      .split(mark)
      .map(line => line.replace(/[\t\r\n ]+/g, ' '))
      .filter(line => line.trim())
      .map(line =>
        line === '\uFFFC'
          ? `<p>${images.shift()}</p>`
          : `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
      )
      .join('');
    if (!chapterText) {
      throw createPluginError(PluginError.EmptyContent, { url: chapterUrl });
    }
    return chapterText;
  }

  /** The site sends its checks with HTTP 200, in place of a page. */
  private async readPage(response: Response, url: string) {
    const html = await checkResponse(response).text();
    const $ = parseHTML(html);
    if (this.isChapter($)) return { $, isCheck: false };
    assertNoChallenge(html, url);

    // One check gives a token for the next request. The other one comes once
    // a day: its script sets a cookie.
    const token = html.match(/let token\s*=\s*"([^"]+)"/)?.[1];
    const isCheck =
      Boolean(token) ||
      this.isTokenCheck($) ||
      /document\.cookie\s*=\s*["']__cn_v=/.test(html);
    return { $, isCheck, token };
  }

  private async openPage(response: Response, url: string) {
    const { $, isCheck } = await this.readPage(response, url);
    if (isCheck) {
      throw createPluginError(PluginError.Captcha, { status: 403, url });
    }
    return $;
  }

  private isTokenCheck($: CheerioAPI) {
    return $('title').text().trim().startsWith('正在進行安全驗證');
  }

  private isChapter($: CheerioAPI) {
    return !this.isTokenCheck($) && $('article section').length > 0;
  }

  /** The page of a chapter, after the checks that the site puts before it. */
  private async chapterPage(chapterUrl: string): Promise<CheerioAPI> {
    let url = chapterUrl;
    for (let request = 1; request <= 3; request++) {
      const page = await this.readPage(await fetchApi(url), url);
      if (!page.isCheck) return page.$;
      if (!page.token) break;
      url = `${chapterUrl}?challenge=${encodeURIComponent(page.token)}`;
    }
    return this.passSiteCheck(chapterUrl);
  }

  /**
   * Opens the chapter in the app's hidden WebView, which runs the script of
   * the check. The app keeps the cookie, so the next chapters need no WebView.
   * An app without the hidden WebView asks the reader to open the page.
   */
  private async passSiteCheck(url: string): Promise<CheerioAPI> {
    if (typeof fetchViaWebview === 'function') {
      const page = await fetchViaWebview(url, {
        // The title is there for a chapter with only pictures too.
        waitForSelector: 'article h2, article section',
        timeoutMs: 30000,
      }).catch(() => undefined);
      const $ = parseHTML(page?.html || '');
      if (this.isChapter($)) return $;
    }
    throw createPluginError(PluginError.Captcha, { status: 403, url });
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    let searchUrl = `${this.site}bsearch?q=${encodeURIComponent(searchTerm)}`;
    if (pageNo > 1) searchUrl += `&page=${pageNo}`;
    const response = await fetchApi(searchUrl);
    // The site answers 404 when it finds no novel, and after the last page.
    if (response.status === 404) return [];
    const $ = await this.openPage(response, searchUrl);
    const novels: Plugin.NovelItem[] = [];

    $('ul.u-list li.burl').each((_i, el) => {
      const $el = $(el);

      const novelPath = $el.attr('data-url')?.trim();
      const novelName = $el.find('h3.bname a').text().trim();
      const novelCover = $el.find('.l-img img').attr('src')?.trim();

      if (novelPath && novelName) {
        novels.push({
          name: novelName,
          path: novelPath,
          cover: makeAbsolute(novelCover, this.site),
        });
      }
    });

    return novels;
  }
}

export default new ixdzs8Plugin();

type ChapterJSON = {
  rs: number;
  data?: {
    ctype: string;
    ordernum: string;
    title: string;
  }[];
};
