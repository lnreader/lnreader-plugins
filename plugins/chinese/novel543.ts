import { load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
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

class Novel543Plugin implements Plugin.PluginBase {
  id = 'novel543';
  name = 'Novel543';
  site = 'https://www.novel543.com/';
  version = '1.0.2';
  icon = 'src/cn/novel543/icon.png';

  imageRequestInit = {
    headers: {
      Referer: this.site,
    },
  };

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];

    const $ = await this.openPage(this.site);
    const novels: Plugin.NovelItem[] = [];
    const processedPaths = new Set<string>();

    $('ul.list > li.media, ul.list li > a[href^="/"][href$="/"]').each(
      (_i, el) => {
        const $el = $(el);
        let novelPath: string | undefined;
        let novelName: string | undefined;
        let novelCover: string | undefined;

        if ($el.is('li.media')) {
          const $link = $el.find('.media-content h3 a');
          novelPath = $link.attr('href')?.trim();
          novelName = $link.text().trim();
          novelCover = $el.find('.media-left img').attr('src')?.trim();
        } else if ($el.is('a')) {
          novelPath = $el.attr('href')?.trim();
          novelName =
            $el.find('h3, b, span').first().text().trim() ||
            $el.parent().find('h3').text().trim() ||
            $el.text().trim();
          novelCover =
            $el.find('img').attr('src')?.trim() ||
            $el.parent().find('img').attr('src')?.trim();
        }

        if (
          novelPath &&
          novelName &&
          novelPath.match(/^\/\d+\/$/) &&
          !processedPaths.has(novelPath)
        ) {
          novels.push({
            name: novelName,
            path: novelPath,
            cover: makeAbsolute(novelCover, this.site),
          });
          processedPaths.add(novelPath);
        }
      },
    );

    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const { novel, chapterListPath } = await this.readNovelPage(novelPath);
    if (chapterListPath) {
      novel.chapters = await this.parseChapterList(chapterListPath);
    }
    return novel;
  }

  private async readNovelPage(novelPath: string) {
    const novelUrl = makeAbsolute(novelPath, this.site);
    if (!novelUrl) throw new Error('Invalid novel URL');

    const $ = await this.openPage(novelUrl);
    const $infoSection = $('section#detail div.media-content.info');
    const $modSection = $('section#detail div.mod');

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: $infoSection.find('h1.title').text().trim() || 'Untitled',
      cover: makeAbsolute(
        $('section#detail div.cover img').attr('src'),
        this.site,
      ),
      summary: $modSection.find('div.intro').text().trim() || undefined,
      author:
        $infoSection.find('p.meta span.author').text().trim() || undefined,
      genres:
        $infoSection
          .find('p.meta a[href*="/bookstack/"]')
          .map((_i, el) => $(el).text().trim())
          .get()
          .join(', ') || undefined,
      status: NovelStatus.Unknown,
      chapters: [],
    };

    const chapterListPath =
      $modSection
        .find('p.action.buttons a.button.is-info[href$="/dir"]')
        .attr('href') ||
      $infoSection.find('a.button.is-info[href$="/dir"]').attr('href');

    return { novel, chapterListPath };
  }

  async parseChapterList(
    chapterListPath: string,
  ): Promise<Plugin.ChapterItem[]> {
    const chapterListUrl = makeAbsolute(chapterListPath, this.site);
    if (!chapterListUrl) return [];

    const $ = await this.openPage(chapterListUrl);
    const chapters: Plugin.ChapterItem[] = [];

    $('div.chaplist ul.all li a').each((index, el) => {
      const $el = $(el);
      const chapterName = $el.text().trim();
      const chapterUrl = $el.attr('href')?.trim();

      if (chapterName && chapterUrl) {
        chapters.push({
          name: chapterName,
          path: chapterUrl,
          chapterNumber: index + 1,
        });
      }
    });

    const sortButtonText = $('div.chaplist .header button.reverse span')
      .last()
      .text()
      .trim();
    if (sortButtonText === '倒序') {
      chapters.reverse();
      chapters.forEach((chap, index) => (chap.chapterNumber = index + 1));
    }

    return chapters;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const chapterUrl = makeAbsolute(chapterPath, this.site);
    if (!chapterUrl) throw new Error('Invalid chapter URL');

    // A long chapter has more pages: <chapter>_2.html, <chapter>_3.html, ...
    // The page links the next one, and its heading ends with "(1/2)". But the
    // title of a short chapter can end with "(1/3)" too. The site then sends
    // the same page again for <chapter>_2.html.
    const { origin, pathname } = new URL(chapterUrl);
    let chapterText = '';
    let pageUrl = chapterUrl;
    let pageCount = 1;
    let isLinked = true;
    for (let page = 1; ; page++) {
      const { text, links, index, count } = await this.readChapterPage(pageUrl);
      if (page > 1 && index !== page && (index || !isLinked)) {
        if (!isLinked && text === chapterText) return chapterText;
        throw this.missingPage(page, pageUrl);
      }
      chapterText += text;
      if (index === page) pageCount = Math.max(pageCount, count);

      const nextPath = pathname.replace(/(\.html)?$/, `_${page + 1}.html`);
      const next = links.find(link => link.pathname === nextPath);
      if (!next && page >= pageCount) return chapterText;
      if (!next && page > 1) throw this.missingPage(page + 1, pageUrl);
      isLinked = Boolean(next);
      pageUrl = origin + (next ? next.pathname + next.search : nextPath);
    }
  }

  private missingPage(page: number, url: string) {
    return createPluginError(PluginError.InvalidResponse, {
      message: `The site did not send page ${page} of this chapter.`,
      url,
    });
  }

  private async openPage(url: string) {
    const html = await checkResponse(await fetchApi(url)).text();
    assertNoChallenge(html, url);
    return parseHTML(html);
  }

  private async readChapterPage(pageUrl: string) {
    const $ = await this.openPage(pageUrl);
    const $content = $('div.content.py-5');

    $content
      .find(
        'script, style, ins, iframe, [data-ad], .gadBlock, .adBlock, [class*="ads"], [id*="ads"], [class*="google"], [id*="google"], [class*="recommend"], div[align="center"], p:contains("推薦本書"), a[href*="javascript:"], a[href*="govip"], div:has(> a[href*="govip"])',
      )
      .remove();

    $content.find('p').each((_i, el) => {
      const $p = $(el);
      const pText = $p.text().trim();
      if (
        pText.includes('請記住本站域名') ||
        pText.includes('手機版閱讀網址') ||
        pText.includes('novel543') ||
        pText.includes('稷下書院') ||
        pText.includes('章節報錯') ||
        // An advertisement word is story text unless the line names a site.
        (/最快更新|最新章節|\bapp\b|下載|客户端|关注微信|公众号/i.test(pText) &&
          /本站|網址|网址|域名|https?:\/\/|www\./i.test(pText)) ||
        (pText.length === 0 && $p.find('img').length === 0) ||
        pText.includes('溫馨提示')
      ) {
        $p.remove();
      }
    });

    $content
      .contents()
      .filter(function () {
        return this.type === 'comment';
      })
      .remove();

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
    const text = $content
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
    if (!text) {
      throw createPluginError(PluginError.EmptyContent, { url: pageUrl });
    }

    const links: URL[] = [];
    $('.foot-nav a[href]').each((_, el) => {
      try {
        links.push(new URL($(el).attr('href') || '', pageUrl));
      } catch {
        // Not an address of a page.
      }
    });
    const [, index, count] =
      $('h1')
        .text()
        .match(/\((\d+)\/(\d+)\)\s*$/) || [];
    return { text, links, index: +index || 0, count: +count || 1 };
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];

    if (/^\d+$/.test(searchTerm)) {
      try {
        const novelPath = `/${searchTerm}/`;
        const { novel } = await this.readNovelPage(novelPath);
        return [
          {
            name: novel.name,
            path: novelPath,
            cover: novel.cover,
          },
        ];
      } catch {
        return [];
      }
    }

    const searchUrl = `${this.site}search/${encodeURIComponent(searchTerm)}`;
    let body = '';

    try {
      const result = await fetchApi(searchUrl);
      if (!result.ok) {
        if (result.status === 403 || result.status === 503) {
          throw new Error(
            'Cloudflare protection detected (HTTP error). Please try opening the plugin in WebView first to solve the challenge.',
          );
        }
        return [];
      }

      body = await result.text();
      const $ = parseHTML(body);
      const pageTitle = $('title').text().toLowerCase();

      // Check for various Cloudflare challenge indicators
      if (
        pageTitle.includes('attention required') ||
        pageTitle.includes('just a moment') ||
        pageTitle.includes('please wait') ||
        pageTitle.includes('verifying') ||
        body.includes('Verifying you are human') ||
        body.includes('cf-browser-verification') ||
        body.includes('cf_captcha_container')
      ) {
        throw new Error(
          'Cloudflare protection detected. Please try opening the plugin in WebView first to solve the challenge.',
        );
      }
    } catch (error) {
      if (error instanceof Error) {
        // If it's already our custom error, re-throw it
        if (error.message.includes('Cloudflare protection detected')) {
          throw error;
        }
        // For other errors, throw a generic error
        throw new Error(`Failed to fetch search results: ${error.message}`);
      }
      throw error;
    }

    const $ = parseHTML(body);
    const novels: Plugin.NovelItem[] = [];

    $('div.search-list ul.list > li.media').each((_i, el) => {
      const $el = $(el);
      const $link = $el.find('.media-content h3 a');
      const novelPath = $link.attr('href')?.trim();
      const novelName = $link.text().trim();
      const novelCover = $el.find('.media-left img').attr('src')?.trim();

      if (novelPath && novelName && novelPath.match(/^\/\d+\/$/)) {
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

export default new Novel543Plugin();
