import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  isPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

/**
 * BoxNovel moved to novelnice.com and, in December 2026, replaced the
 * Madara WordPress theme with a Next.js site (see #2982), so the Madara
 * multisrc entry could no longer read any page. Routes now are
 * `novels?sort=views&page=<n>` (popular), `latest-updates?page=<n>`,
 * `novels?q=<query>&page=<n>` (search), `read/<slug>` (novel),
 * `read/<slug>/chapters?page=<n>` (chapter index, 100 per page) and
 * `read/<slug>/chapter-<n>`. Cloudflare answers plain requests with a
 * check but lets a browser through, so pages are read in the app's
 * hidden WebView when the app has one (`fetchViaWebview`) and fetched
 * directly otherwise, like Asianovel.
 */
const WEBVIEW_TIMEOUT_MS = 45000;
const LIST_READY = 'a[href^="/read/"]';
const NOVEL_READY = 'h1';
const CHAPTER_READY = 'main p, article p';

class BoxNovelPlugin implements Plugin.PluginBase {
  id = 'boxnovel';
  name = 'BoxNovel';
  icon = 'src/en/boxnovel/icon.png';
  site = 'https://novelnice.com/';
  version = '3.0.0';

  resolveUrl = (path: string) => this.site + this.normalizePath(path);

  filters: Filters = {
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Completed', value: 'completed' },
      ],
    },
  };

  /**
   * The page at `url` once `ready` matches, read the way the app allows. An
   * empty answer that is not ok means there is no WebView to read it with
   * (outside the app), so the page is fetched directly instead.
   */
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
          message: `BoxNovel did not show its page in time: ${url}`,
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

  /** Site-relative path for a same-site href, without a leading slash. */
  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    let url: URL;
    try {
      url = new URL(href, this.site);
    } catch {
      return undefined;
    }
    if (url.origin + '/' !== this.site) return undefined;
    return url.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  }

  /**
   * Saved paths from the Madara version look like `novel/<slug>/...`;
   * the new site serves the same slug under `read/<slug>`, sometimes
   * with a `-boxnovel` suffix. Map the old shape onto the new one.
   */
  private normalizePath(path: string): string {
    const clean = path.replace(/^\/+/, '').replace(/\/+$/, '');
    const legacy = clean.match(/^novel\/([^/]+)(\/.*)?$/);
    if (legacy) return `read/${legacy[1]}${legacy[2] || ''}`;
    return clean;
  }

  private cards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $('a[href^="/read/"], a[href^="https://novelnice.com/read/"]').each(
      (_, a) => {
        const link = $(a);
        const path = this.toPath(link.attr('href'));
        // Novel cards link to read/<slug>; chapter links have a third part.
        if (!path || !/^read\/[^/]+$/.test(path) || seen.has(path)) return;
        const img = link.find('img').first();
        const name = (
          link.find('h3').first().text() ||
          img.attr('alt') ||
          link.attr('aria-label') ||
          ''
        ).trim();
        if (!name) return;
        seen.add(path);
        const cover = img.attr('src');
        novels.push({
          name,
          path,
          cover: cover ? new URL(cover, this.site).href : undefined,
        });
      },
    );
    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    if (showLatestNovels) {
      return this.cards(
        await this.page(
          `${this.site}latest-updates?page=${pageNo}`,
          LIST_READY,
        ),
      );
    }
    const status = filters?.status?.value;
    const url = status
      ? `${this.site}novels?status=${status}&page=${pageNo}`
      : `${this.site}novels?sort=views&page=${pageNo}`;
    return this.cards(await this.page(url, LIST_READY));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const query = encodeURIComponent(searchTerm.trim());
    return this.cards(
      await this.page(
        `${this.site}novels?q=${query}&page=${pageNo}`,
        LIST_READY,
      ),
    );
  }

  /** Novel page, retrying the `-boxnovel` slug the migration added. */
  private async novelPage(
    novelPath: string,
  ): Promise<{ $: CheerioAPI; path: string }> {
    const path = this.normalizePath(novelPath);
    try {
      return { $: await this.page(this.site + path, NOVEL_READY), path };
    } catch (error) {
      const slug = path.match(/^read\/([^/]+)$/)?.[1];
      const notFound =
        isPluginError(error) && error.code === PluginError.NovelNotFound;
      const http404 = /\(404\)|status 404/i.test(String(error));
      if (!slug || slug.endsWith('-boxnovel') || !(notFound || http404)) {
        throw error;
      }
      const retryPath = `read/${slug}-boxnovel`;
      return {
        $: await this.page(this.site + retryPath, NOVEL_READY),
        path: retryPath,
      };
    }
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const { $, path } = await this.novelPage(novelPath);
    const name = $('h1')
      .first()
      .text()
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\s*[\u2014-]\s*Read Novel Online Free.*$/i, '');
    if (!name) {
      throw createPluginError(PluginError.NovelNotFound, {
        url: this.site + path,
      });
    }

    const pageText = $('body').text().replace(/\s+/g, ' ');
    const status = /#COMPLETED|Completed[^A-Za-z]{0,3}Status/.test(pageText)
      ? NovelStatus.Completed
      : /Ongoing[^A-Za-z]{0,3}Status/.test(pageText)
        ? NovelStatus.Ongoing
        : NovelStatus.Unknown;

    const genres = $('a[href*="/novel-genre/"]')
      .toArray()
      .map(a => $(a).text().trim())
      .filter((g, i, all) => g && all.indexOf(g) === i);

    // The synopsis sits under its heading; fall back to the meta
    // description the site sets for the novel.
    let summary = '';
    $('h2, h3').each((_, heading) => {
      if (summary || !/synopsis/i.test($(heading).text())) return;
      const parts: string[] = [];
      $(heading)
        .nextAll('p')
        .each((__, p) => {
          const text = $(p).text().trim();
          if (text) parts.push(text);
        });
      summary = parts.join('\n\n').replace(/^Description\s+/, '');
    });
    if (!summary) {
      summary =
        $('meta[property="og:description"]').attr('content')?.trim() ||
        $('meta[name="description"]').attr('content')?.trim() ||
        '';
    }

    const cover =
      $('meta[property="og:image"]').attr('content') ||
      $('main img, article img').first().attr('src') ||
      undefined;

    const author = $('a[href*="/author/"]').first().text().trim();

    return {
      path,
      name,
      cover: cover ? new URL(cover, this.site).href : undefined,
      author,
      summary,
      genres: genres.join(', '),
      status,
      chapters: await this.chapters(path),
    };
  }

  /** Every chapter from the index pages, in reading order. */
  private async chapters(novelPath: string): Promise<Plugin.ChapterItem[]> {
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    let totalPages = 1;
    for (let pageNo = 1; pageNo <= totalPages; pageNo++) {
      const url = `${this.site}${novelPath}/chapters?page=${pageNo}`;
      const $ = await this.page(url, 'a[href*="/chapter-"]');
      const pageMatch = $('body')
        .text()
        .match(/Page\s+\d+\s+of\s+([\d,]+)/i);
      if (pageMatch) {
        totalPages = Math.max(
          totalPages,
          Number(pageMatch[1].replace(/,/g, '')) || 1,
        );
      }
      let added = 0;
      $('a[href*="/chapter-"]').each((_, a) => {
        const link = $(a);
        const path = this.toPath(link.attr('href'));
        if (!path || !/^read\/[^/]+\/chapter-[^/]+$/.test(path)) return;
        if (seen.has(path)) return;
        // Link text is "<name> <date>"; drop a trailing date.
        const chapterName = link
          .text()
          .trim()
          .replace(/\s+/g, ' ')
          .replace(
            /\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4}$/,
            '',
          );
        if (!chapterName) return;
        seen.add(path);
        added++;
        const number = Number(path.match(/chapter-(\d+)/)?.[1]);
        chapters.push({
          name: chapterName,
          path,
          chapterNumber: Number.isFinite(number) ? number : undefined,
        });
      });
      if (!added) break;
    }
    return chapters;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = this.normalizePath(chapterPath);
    const url = this.site + path;
    const $ = await this.page(url, CHAPTER_READY);
    const paragraphs = $('main p, article p')
      .toArray()
      .map(p => $(p))
      .filter(p => p.text().trim().length > 0);
    if (!paragraphs.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return paragraphs.map(p => `<p>${p.html() || ''}</p>`).join('\n');
  }
}

export default new BoxNovelPlugin();
