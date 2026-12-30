import { load as parseHTML, CheerioAPI } from 'cheerio';
import { fetchApi, fetchViaWebview } from '@libs/fetch';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';

/**
 * novelhall.com sits behind a Cloudflare check: plain requests get a 403
 * challenge page, which the old plugin parsed as empty lists. Pages are
 * read in the app's hidden WebView when the app has one
 * (`fetchViaWebview`) and fetched directly otherwise. The canonical host
 * is `www.novelhall.com`; the apex host only serves the challenge.
 */
const WEBVIEW_TIMEOUT_MS = 45000;

class NovelHall implements Plugin.PluginBase {
  id = 'novelhall';
  name = 'Novel Hall';
  version = '1.0.5';
  icon = 'src/en/novelhall/icon.png';
  site = 'https://www.novelhall.com/';

  private async page(url: string, ready: string): Promise<CheerioAPI> {
    const res =
      typeof fetchViaWebview === 'function'
        ? await fetchViaWebview(url, {
            waitForSelector: ready,
            timeoutMs: WEBVIEW_TIMEOUT_MS,
            settleMs: 300,
          })
        : undefined;
    if (res && (res.ok || res.html)) {
      assertNoChallenge(res.html, url, url);
      const $ = parseHTML(res.html);
      if (!$(ready).length) {
        throw createPluginError(PluginError.InvalidResponse, {
          message: `Novel Hall did not show its page in time: ${url}`,
          url,
        });
      }
      return $;
    }
    const response = await fetchApi(url);
    checkResponse(response);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return parseHTML(html);
  }

  /** Site-relative path without leading slashes, from any href shape. */
  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const path = href
      .replace(/^https?:\/\/(www\.)?novelhall\.com\//i, '')
      .replace(/^\/+/, '');
    return path || undefined;
  }

  async popularNovels(page: number): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}all2022-${page}.html`;
    const loadedCheerio = await this.page(url, 'li.btm');

    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('li.btm').each((idx, ele) => {
      const novelName = loadedCheerio(ele).text().trim();
      const novelUrl = this.toPath(loadedCheerio(ele).find('a').attr('href'));
      if (!novelUrl) return;

      novels.push({
        name: novelName,
        path: novelUrl,
      });
    });

    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = this.toPath(novelPath) || novelPath;
    const loadedCheerio = await this.page(this.site + path, '.book-info > h1');

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: loadedCheerio('.book-info > h1').text().trim() || 'Untitled',
      cover: loadedCheerio('meta[property="og:image"]').attr('content'),
      summary: loadedCheerio('.intro').text().trim(),
      chapters: [],
    };

    loadedCheerio('.total').find('p').remove();
    novel.author = loadedCheerio('.total span:contains("Author")')
      .text()
      .replace('Author：', '')
      .trim();

    novel.status = loadedCheerio('.total span:contains("Status")')
      .text()
      .replace('Status：', '')
      .replace('Active', 'Ongoing')
      .trim();

    novel.genres = loadedCheerio('.total a')
      .map((a, ex) => loadedCheerio(ex).text())
      .toArray()
      .join(',');

    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();

    loadedCheerio('#morelist ul > li').each((idx, ele) => {
      const chapterName = loadedCheerio(ele).find('a').text().trim();
      const chapterUrl = this.toPath(loadedCheerio(ele).find('a').attr('href'));
      if (!chapterUrl || seen.has(chapterUrl)) return;
      seen.add(chapterUrl);

      chapters.push({
        name: chapterName,
        path: chapterUrl,
      });
    });

    // The site catalog is not always in reading order (a block of recent
    // chapters can precede chapter 1); chapter ids in the path are
    // sequential, so sort by them when present.
    const chapterId = (chapter: Plugin.ChapterItem): number => {
      const match = chapter.path.match(/\/(\d+)\.html$/);
      return match ? parseInt(match[1], 10) : 0;
    };
    if (chapters.every(chapter => chapterId(chapter) > 0)) {
      chapters.sort((a, b) => chapterId(a) - chapterId(b));
    }

    novel.chapters = chapters;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = this.toPath(chapterPath) || chapterPath;
    const loadedCheerio = await this.page(this.site + path, '#htmlContent');
    return loadedCheerio('#htmlContent').html() || '';
  }

  async searchNovels(searchTerm: string): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}index.php?s=so&module=book&keyword=${encodeURIComponent(searchTerm)}`;
    const loadedCheerio = await this.page(url, 'table');

    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('table tr').each((idx, ele) => {
      const novelName = loadedCheerio(ele)
        .find('td:nth-child(2)')
        .text()
        .replace(/\t+/g, '')
        .replace(/\n/g, ' ')
        .trim();
      const novelUrl = this.toPath(
        loadedCheerio(ele).find('td:nth-child(2) a').attr('href'),
      );
      if (!novelUrl) return;

      novels.push({
        name: novelName,
        path: novelUrl,
      });
    });

    return novels;
  }
}

export default new NovelHall();
