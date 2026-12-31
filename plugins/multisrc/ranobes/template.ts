import { Parser } from 'htmlparser2';
import { load as parseHTML } from 'cheerio';
import { fetchApi, FetchInit } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';

type RanobesOptions = {
  lang?: string;
  path: string;
};

export type RanobesMetadata = {
  id: string;
  sourceSite: string;
  sourceName: string;
  options?: RanobesOptions;
};

const SITE_PAGE_SIZE = 25;

export class RanobesPlugin implements Plugin.PluginBase {
  id: string;
  name: string;
  icon: string;
  site: string;
  version: string;
  options: RanobesOptions;

  constructor(metadata: RanobesMetadata) {
    this.id = metadata.id;
    this.name = metadata.sourceName;
    this.icon = 'multisrc/ranobes/ranobes/icon.png';
    this.site = metadata.sourceSite;
    this.version = '2.0.6';
    this.options = metadata.options as RanobesOptions;
  }

  async safeFecth(url: string, init?: FetchInit): Promise<string> {
    return (await this.fetchPage(url, init)).html;
  }

  private async fetchPage(url: string, init?: FetchInit, emptyOn404?: boolean) {
    const r = await fetchApi(url, init);
    if (r.status === 404 && emptyOn404) return { html: '', url };
    if (!r.ok)
      throw new Error(
        'Could not reach site (' + r.status + ') try to open in webview.',
      );
    const data = await r.text();
    const title = data.match(/<title>(.*?)<\/title>/)?.[1]?.trim();

    if (
      title &&
      (title == 'Bot Verification' ||
        title == 'You are being redirected...' ||
        title == 'Un instant...' ||
        title == 'One moment...' ||
        title == 'Just a moment...' ||
        title == 'Redirecting...')
    )
      throw new Error('Captcha error, please open in webview');

    return { html: data, url: r.url || url };
  }

  parseNovels(html: string, pageUrl = this.site) {
    const $ = parseHTML(html);
    const novels: Plugin.NovelItem[] = [];
    const sourceHost = new URL(this.site).host;
    const resolveLink = (value?: string) => {
      const link = value?.trim();
      if (!link || /^[?#]/.test(link)) return;
      try {
        const url = new URL(link, pageUrl);
        if (url.username || url.password) return;
        if (url.protocol === 'https:' || url.protocol === 'http:') return url;
      } catch {
        return;
      }
    };

    $('.short-cont').each((_, card) => {
      const findInCard = (selector: string) =>
        $(card)
          .find(selector)
          .filter(
            (_, element) => $(element).closest('.short-cont')[0] === card,
          );
      const title = findInCard('h2.title a[href]').first();
      const name = title.text().trim();
      const href = title.attr('href');
      const link = resolveLink(href);
      if (!name || link?.host !== sourceHost || link.pathname === '/') return;

      // The library keys older entries by the exact path from the title link.
      const path = href?.startsWith(this.site + '/')
        ? href.slice(this.site.length)
        : link.href.slice(link.origin.length);
      const novel: Plugin.NovelItem = {
        name,
        path,
      };
      findInCard('figure img').each((_, image) => {
        const cover =
          resolveLink($(image).attr('data-src')) ||
          resolveLink($(image).attr('src'));
        if (!cover) return;
        novel.cover = cover.href;
        return false;
      });
      if (!novel.cover) {
        findInCard('figure[style]').each((_, figure) => {
          const image = $(figure)
            .attr('style')
            ?.match(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i);
          const cover = resolveLink(image?.[1] ?? image?.[2] ?? image?.[3]);
          if (!cover) return;
          novel.cover = cover.href;
          return false;
        });
      }
      novels.push(novel);
    });
    return novels;
  }

  parseChapters(data: { chapters: ChapterEntry[] }) {
    const chapter: Plugin.ChapterItem[] = [];
    data.chapters.map((item: ChapterEntry) => {
      chapter.push({
        name: item.title,
        releaseTime: new Date(item.date).toISOString(),
        path: item.link.slice(this.site.length),
      });
    });
    return chapter.reverse();
  }

  parseDate = (date: string) => {
    const now = new Date();
    if (!date) return now.toISOString();
    if (this.id === 'ranobes-ru') {
      if (date.includes(' в ')) return date.replace(' в ', ' г., ');

      const [when, time] = date.split(', ');
      if (!time) return now.toISOString();
      const [h, m] = time.split(':');

      switch (when) {
        case 'Сегодня':
          now.setHours(parseInt(h, 10));
          now.setMinutes(parseInt(m, 10));
          break;
        case 'Вчера':
          now.setDate(now.getDate() - 1);
          now.setHours(parseInt(h, 10));
          now.setMinutes(parseInt(m, 10));
          break;
        default:
          return now.toISOString();
      }
    } else {
      const [num, xz, ago] = date.split(' ');
      if (ago !== 'ago') return now.toISOString();

      switch (xz) {
        case 'minutes':
          now.setMinutes(parseInt(num, 10));
          break;
        case 'hour':
        case 'hours':
          now.setHours(parseInt(num, 10));
          break;
        case 'day':
        case 'days':
          now.setDate(now.getDate() - parseInt(num, 10));
          break;
        case 'month':
        case 'months':
          now.setMonth(now.getMonth() - parseInt(num, 10));
          break;
        case 'year':
        case 'years':
          now.setFullYear(now.getFullYear() - parseInt(num, 10));
          break;
        default:
          return now.toISOString();
      }
    }
    return now.toISOString();
  };

  async popularNovels(page: number): Promise<Plugin.NovelItem[]> {
    const link = `${this.site}/${this.options.path}/page/${page}/`;
    const { html, url } = await this.fetchPage(link);
    return this.parseNovels(html, url);
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const baseUrl = this.site;
    const html = await this.safeFecth(baseUrl + novelPath);
    const novel: Plugin.SourceNovel & { totalPages: number } = {
      path: novelPath,
      name: '',
      summary: '',
      chapters: [],
      totalPages: 1,
    };
    let isCover = false;
    let isAuthor = false;
    let isSummary = false;
    let isDescription = false;
    let isStyle = false;
    let isStatus = false;
    let isStatusText = false;
    let isGenres = false;
    let isGenresText = false;
    let isMaxChapters = false;
    let isChapter = false;
    let isChapterTitle = false;
    let isChapterDate = false;
    const genreArray: string[] = [];
    const chapters: Plugin.ChapterItem[] = [];
    let tempchapter: Plugin.ChapterItem = {};
    let maxChapters = 0;
    const fixDate = this.parseDate;
    const parser = new Parser({
      onopentag(name, attribs) {
        if (attribs['class'] === 'poster') {
          isCover = true;
        }
        if (isCover && name === 'img') {
          novel.name = attribs['alt'];
          novel.cover = baseUrl + attribs['src'];
        }
        if (
          (name === 'div' &&
            attribs['class'] === 'moreless cont-text showcont-h') ||
          (attribs['class'] === 'cont-text showcont-h' &&
            attribs['itemprop'] === 'description')
        ) {
          isSummary = true;
        }
        // newer markup: the first cont-text block inside .r-desription
        if (name === 'div' && attribs['class']?.includes('r-desription')) {
          isDescription = true;
        }
        if (
          isDescription &&
          name === 'div' &&
          attribs['class']?.startsWith('cont-text')
        ) {
          isSummary = true;
          isDescription = false;
        }
        if (name === 'style') {
          isStyle = true;
        }
        if (
          name === 'li' &&
          attribs['title'] &&
          (attribs['title'].includes('Original status') ||
            attribs['title'].includes('Статус оригинала'))
        ) {
          isStatus = true;
        }
        if (name === 'a' && attribs['rel'] === 'chapter') {
          isChapter = true;
          tempchapter.path = attribs['href'].replace(baseUrl, '');
        }
        if (
          isChapter &&
          name === 'span' &&
          attribs['class'] === 'title ellipses'
        ) {
          isChapterTitle = true;
        }
        if (isChapter && name === 'span' && attribs['class'] === 'grey') {
          isChapterDate = true;
        }
        if (
          name === 'li' &&
          (attribs['title'] ==
            'Glossary + illustrations + division of chapters, etc.' ||
            attribs['title'] ===
              'Глоссарий + иллюстраций + разделение глав и т.д.')
        ) {
          isMaxChapters = true;
        }
      },
      onopentagname(name) {
        if (isSummary && name === 'br') {
          novel.summary += '\n';
        }
        if (isStatus && name === 'a') {
          isStatusText = true;
        }
        if (isGenres && name === 'a') {
          isGenresText = true;
        }
      },
      onattribute(name, value) {
        if (name === 'itemprop' && value === 'creator') {
          isAuthor = true;
        }
        if (name === 'id' && value === 'mc-fs-genre') {
          isGenres = true;
        }
      },
      ontext(data) {
        if (isAuthor) {
          novel.author = data;
        }
        if (isSummary && !isStyle) {
          novel.summary += data;
        }
        if (isStatusText) {
          novel.status =
            data === 'Ongoing' || data == 'В процессе'
              ? NovelStatus.Ongoing
              : NovelStatus.Completed;
        }
        if (isGenresText) {
          genreArray.push(data);
        }
        if (isMaxChapters) {
          const isNumber = data.replace(/\D/g, '');
          if (isNumber) {
            maxChapters = parseInt(isNumber, 10);
          }
        }
        if (isChapter) {
          if (isChapterTitle) tempchapter.name = data.trim();
          if (isChapterDate) tempchapter.releaseTime = fixDate(data.trim());
        }
      },
      onclosetag(name) {
        if (name === 'a') {
          isCover = false;
          isAuthor = false;
          isStatusText = false;
          isGenresText = false;
          isStatus = false;
        }
        if (name === 'style') {
          isStyle = false;
        }
        if (name === 'p' && isSummary) {
          novel.summary += '\n\n';
        }
        if (name === 'div') {
          isSummary = false;
          isGenres = false;
        }
        if (name === 'li') {
          isMaxChapters = false;
        }
        if (name === 'a') {
          isChapter = false;
          if (tempchapter.name) {
            chapters.push({ ...tempchapter, page: '1' });
            tempchapter = {};
          }
        }
        if (name === 'span') {
          if (isChapterTitle) isChapterTitle = false;
          if (isChapterDate) isChapterDate = false;
        }
      },
    });
    parser.write(html);
    parser.end();
    novel.summary = novel.summary
      ?.replace(/[ \t]*\n[ \t]*/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    novel.genres = genreArray.join(', ');
    novel.totalPages = Math.ceil((maxChapters || 1) / 25);

    // The novel page only lists the latest chapters, so the list comes from
    // the table of contents. Errors are not swallowed: the latest chapters
    // would end up on page 1 in the wrong order.
    const toc = await this.getToc(novelPath, html);
    novel.totalPages = Math.max(Math.ceil(toc.total / toc.pageSize), 1);
    novel.latestChapter = toc.newest[0];
    novel.chapters = (await this.getAppPage(toc, 1)).map(chapter => ({
      ...chapter,
      page: '1',
    }));
    if (!novel.chapters.length && chapters.length) {
      novel.chapters = chapters.reverse();
    }

    return novel;
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const cached = this.tocCache[novelPath];
    const toc = cached
      ? await this.refreshToc(cached)
      : await this.getToc(novelPath);
    return { chapters: await this.getAppPage(toc, parseInt(page, 10) || 1) };
  }

  tocCache: Record<string, Toc> = {};

  // The site's table of contents is newest first, so every new chapter
  // shifts all its pages. Chapters are placed by their index counted from
  // the first chapter, which does not change when new ones are published:
  // app page k shows indexes [size * (k - 1), size * k).
  async getAppPage(toc: Toc, page: number): Promise<Plugin.ChapterItem[]> {
    const size = toc.pageSize;
    const from = size * (page - 1);
    const to = Math.min(toc.total, size * page) - 1;
    if (from > to) return [];

    // The newest website page may be partially filled.
    // Subsequent website pages contain SITE_PAGE_SIZE chapters.
    const newestCount = toc.newest.length;
    if (!newestCount) {
      throw new Error('No chapters on newest directory page');
    }

    const sitePageForPosition = (position: number): number =>
      position < newestCount
        ? 1
        : 2 + Math.floor((position - newestCount) / size);

    const firstSitePage = sitePageForPosition(toc.total - 1 - to);
    const lastSitePage = sitePageForPosition(toc.total - 1 - from);
    const result: Plugin.ChapterItem[] = [];

    for (let sitePage = firstSitePage; sitePage <= lastSitePage; sitePage++) {
      // toc.newest is fresh: getToc/refreshToc read it right before this call
      const list =
        sitePage === 1
          ? toc.newest
          : (await this.fetchChapterList(toc.chaptersPath, sitePage)).chapters;
      list.forEach((chapter, position) => {
        const siteOffset =
          sitePage === 1 ? 0 : newestCount + size * (sitePage - 2);
        const index = toc.total - 1 - (siteOffset + position);
        if (index >= from && index <= to) result[index - from] = chapter;
      });
    }
    if (
      result.length !== to - from + 1 ||
      Array.from({ length: to - from + 1 }, (_, index) => result[index]).some(
        chapter => !chapter,
      )
    ) {
      throw new Error('Incomplete Ranobes chapter page');
    }

    return result;
  }

  // re-reads the newest page and counts the chapters published since
  async refreshToc(toc: Toc): Promise<Toc> {
    const newest = (await this.fetchChapterList(toc.chaptersPath, 1)).chapters;
    const added = newest.findIndex(
      chapter => chapter.path === toc.newest[0]?.path,
    );
    if (added < 0) return this.buildToc(toc.novelPath, toc.chaptersPath);
    toc.total += added;
    toc.newest = newest;
    return toc;
  }

  async getToc(novelPath: string, novelHtml?: string): Promise<Toc> {
    // the table of contents slug may differ from the novel slug, take the
    // link from the novel page
    const html = novelHtml ?? (await this.safeFecth(this.site + novelPath));
    const pagePath =
      this.id == 'ranobes'
        ? novelPath.split('-')[0]
        : '/' + novelPath.split('-').slice(1).join('-').split('.')[0];
    const chaptersPath =
      html.match(/\/chapters\/[^"'/?#]+\/(?=["'])/)?.[0].slice(0, -1) ||
      '/chapters' + pagePath.replace(this.options.path + '/', '');
    return this.buildToc(novelPath, chaptersPath);
  }

  async buildToc(novelPath: string, chaptersPath: string): Promise<Toc> {
    const first = await this.fetchChapterList(chaptersPath, 1);
    const pageSize = SITE_PAGE_SIZE;
    let total = first.totalCount;

    if (total === undefined) {
      const lastPageCount =
        first.pagesCount > 1
          ? (await this.fetchChapterList(chaptersPath, first.pagesCount))
              .chapters.length
          : first.chapters.length;

      total =
        first.pagesCount > 1
          ? first.chapters.length +
            Math.max(0, first.pagesCount - 2) * SITE_PAGE_SIZE +
            lastPageCount
          : first.chapters.length;
    }

    const toc: Toc = {
      novelPath,
      chaptersPath,
      pageSize,
      total,
      newest: first.chapters,
    };
    this.tocCache[novelPath] = toc;
    return toc;
  }

  // chapters of one site page, newest first
  async fetchChapterList(
    chaptersPath: string,
    sitePage: number,
  ): Promise<{
    chapters: Plugin.ChapterItem[];
    pagesCount: number;
    totalCount?: number;
  }> {
    const pageBody = await this.safeFecth(
      this.site + chaptersPath + '/page/' + sitePage,
    );
    const baseUrl = this.site;
    let isScript = false;
    let isChapter = false;
    let isChapterInfo = false;
    let isChapterDate = false;

    let chapters: Plugin.ChapterItem[] = [];
    let tempchapter: Plugin.ChapterItem = {};
    const fixDate = this.parseDate;

    let dataJson: {
      pages_count?: string | number;
      count_all?: string | number;
      chapters: ChapterEntry[];
    } = { chapters: [] };

    // Modern Ranobes pages store chapter data in an embedded JSON element.
    const embeddedJson = parseHTML(pageBody)('#chapters-data').text().trim();
    if (embeddedJson) {
      dataJson = JSON.parse(embeddedJson);
    }

    const parser = new Parser({
      onopentag(name, attribs) {
        if (name === 'div' && attribs['class'] === 'cat_block cat_line') {
          isChapter = true;
        }
        if (isChapter && name === 'a' && attribs['title'] && attribs['href']) {
          tempchapter.name = attribs['title'];
          tempchapter.path = attribs['href'].replace(baseUrl, '');
        }
        if (name === 'span' && attribs['class'] === 'grey small') {
          isChapterInfo = true;
        }
        if (name === 'small' && isChapterInfo) {
          isChapterDate = true;
        }
      },
      ontext(data) {
        if (isChapterDate) tempchapter.releaseTime = fixDate(data.trim());
        if (isScript && !embeddedJson) {
          if (data.includes('window.__DATA__ =')) {
            dataJson = JSON.parse(data.replace('window.__DATA__ =', ''));
          }
        }
      },
      onclosetag(name) {
        if (name === 'a' && tempchapter.name) {
          chapters.push(tempchapter);
          tempchapter = {};
        }
        if (name === 'div') {
          isChapter = false;
        }
        if (name === 'span') {
          isChapterInfo = false;
        }
        if (name === 'small') {
          isChapterDate = false;
        }
        if (name === 'main') {
          isScript = true;
        }
        if (name === 'script') {
          isScript = false;
        }
      },
    });
    parser.write(pageBody);
    parser.end();

    if (dataJson.chapters?.length) {
      // parseChapters returns oldest first
      chapters = this.parseChapters(dataJson).reverse();
    }

    const pageLinks = pageBody
      .split(chaptersPath + '/page/')
      .slice(1)
      .map(rest => parseInt(rest, 10) || 1);
    const pagesCount = Math.max(
      Number(dataJson.pages_count) || 1,
      sitePage,
      ...pageLinks,
    );
    const reportedTotal = Number(dataJson.count_all);
    const totalCount =
      Number.isSafeInteger(reportedTotal) && reportedTotal > 0
        ? reportedTotal
        : undefined;
    return { chapters, pagesCount, totalCount };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const html = await this.safeFecth(this.site + chapterPath);

    const $ = parseHTML(html);
    const content = $('#arrticle');
    content.find('script, style, ins, [id^="bg-ssp"]').remove();
    return content.html()?.trim() || '';
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    let result;
    if (this.id === 'ranobes-ru') {
      result = await this.fetchPage(this.site + '/index.php?do=search', {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: this.site + '/',
        },
        method: 'POST',
        body: new URLSearchParams({
          do: 'search',
          subaction: 'search',
          search_start: page.toString(),
          story: searchTerm,
        }).toString(),
      });
    } else {
      const link = `${this.site}/search/${encodeURIComponent(searchTerm)}/page/${page}`;
      // the English site answers 404 when nothing is found
      result = await this.fetchPage(link, undefined, true);
    }
    return this.parseNovels(result.html, result.url);
  }
}

type ChapterEntry = {
  id: number;
  title: string;
  date: string;
  link: string;
};

type Toc = {
  novelPath: string;
  chaptersPath: string;
  pageSize: number;
  total: number;
  // the site's first table of contents page, newest first
  newest: Plugin.ChapterItem[];
};
