import { fetchApi } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { load as loadCheerio } from 'cheerio';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';

const SITE = 'https://novelid.org';

class NovelIdPlugin implements Plugin.PagePlugin {
  id = 'novelId';
  name = 'NovelID';
  icon = 'src/id/novelId/icon.png?v=4';
  site = SITE;
  version = '1.0.7';

  private async fetchHtml(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    const response = await fetchApi(url);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    checkResponse(response, options);
    return html;
  }

  private absolutePath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    try {
      const url = new URL(href, this.site);
      if (url.hostname !== new URL(this.site).hostname) return undefined;
      // NovelID's detail page emits a doubled slash before /bab/.
      // Normalize it to the canonical URL shape used by the site.
      return url.pathname.replace(/\/{2,}/g, '/') + url.search;
    } catch {
      return undefined;
    }
  }

  private parseNovelCards(
    $: ReturnType<typeof loadCheerio>,
  ): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('a[href]').each((_, element) => {
      const anchor = $(element);
      const path = this.absolutePath(anchor.attr('href'));
      if (!path || !/^\/novel\/[^/]+\/?$/.test(path)) return;

      const slug = path.replace(/^\/novel\//, '').replace(/\/$/, '');
      if (!slug || seen.has(slug)) return;

      const card = anchor.closest(
        '.top-content-item, .genre-item-box, .novel-item, .book-item, .search-item, .detail-item, .fiction-item, li, article',
      );
      const scope = card.length ? card : anchor;
      const image = scope.find('img').first();
      const coverRaw =
        image.attr('data-src') ||
        image.attr('data-original') ||
        image.attr('data-lazy-src') ||
        image.attr('src');

      const name =
        anchor.attr('title')?.trim() ||
        scope
          .find(
            '.content-title, .genre-item-title, .like-item-title, .novel-title, .book-title, .title, h3, h4',
          )
          .first()
          .text()
          .trim() ||
        image.attr('alt')?.trim() ||
        anchor.text().trim();

      if (!name) return;
      seen.add(slug);
      novels.push({
        name,
        path,
        cover: coverRaw ? new URL(coverRaw, this.site).href : undefined,
      });
    });

    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const page = Math.max(1, pageNo || 1);
    const genre = showLatestNovels ? 'terbaru' : filters?.genre?.value || '';
    const base = genre ? `${this.site}/genre/${genre}/` : `${this.site}/genre/`;
    const url = page === 1 ? base : `${base}${genre ? '' : '/'}page/${page}/`;
    const html = await this.fetchHtml(url);
    return this.parseNovelCards(loadCheerio(html));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const page = Math.max(1, pageNo || 1);
    const query = `s=${encodeURIComponent(searchTerm)}`;
    const url =
      page === 1
        ? `${this.site}/?${query}`
        : `${this.site}/page/${page}/?${query}`;
    const html = await this.fetchHtml(url, { search: true });
    return this.parseNovelCards(loadCheerio(html));
  }

  private async parseChapterListPage(
    novelPath: string,
    page: string,
  ): Promise<Plugin.ChapterItem[]> {
    const url = new URL(novelPath, this.site);
    url.searchParams.set('page', page);
    const html = await this.fetchHtml(url.href);
    const $ = loadCheerio(html);
    const chapters: Plugin.ChapterItem[] = [];

    $('.episodes-info-a-item').each((_, element) => {
      const item = $(element);
      const href = this.absolutePath(item.attr('href'));
      const title = item.find('.episode-item-title').first().text().trim();
      const numberText = item.find('.episode-item-num').first().text().trim();
      const chapterNumber = Number(numberText);

      if (!href || !title) return;
      chapters.push({
        name: title,
        path: href,
        chapterNumber: Number.isFinite(chapterNumber)
          ? chapterNumber
          : undefined,
      });
    });

    return chapters;
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const path = this.absolutePath(novelPath) ?? novelPath;
    const html = await this.fetchHtml(new URL(path, this.site).href, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = loadCheerio(html);

    const name = $('.detail-title').first().text().trim() || 'Untitled';
    const coverStyle = $('.detail-top').attr('style') ?? '';
    // Greedy up to the last ")" so cover filenames containing "(...)" survive.
    const coverMatch = coverStyle.match(/url\(([\s\S]*)\)/i);
    const coverFromImage =
      $('.detail-top img').first().attr('data-src') ||
      $('.detail-top img').first().attr('src');
    const coverRaw = (coverMatch?.[1] || coverFromImage || '')
      .trim()
      .replace(/^['"]|['"]$/g, '');

    const author =
      $('.detail-author.web-author')
        .first()
        .text()
        .replace(/^Nama Author\s*[:：]\s*/i, '')
        .trim() ||
      $('.detail-author.app-author')
        .first()
        .text()
        .replace(/^Author\s*:\s*/i, '')
        .trim();

    const tags = $('.detail-tag-item')
      .map((_, element) => $(element).text().trim())
      .get()
      .filter(Boolean);
    const statusText = tags.join(' ').toLowerCase();
    const status =
      statusText.includes('tamat') || statusText.includes('completed')
        ? NovelStatus.Completed
        : statusText.includes('ongoing') || statusText.includes('berjalan')
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown;
    const genres = tags
      .filter(tag => !/^(tamat|ongoing|berjalan|completed)$/i.test(tag))
      .join(', ');

    const summary = $('.detail-desc-info').first().text().trim();
    const scoreText = $('.detail-score').first().text().trim();
    const scoreMatch = scoreText.match(/(\d+(?:\.\d+)?)/);
    const score = scoreMatch ? Number(scoreMatch[1]) : undefined;

    const pageNumbers = $('.pagination-number')
      .map((_, element) => Number($(element).text().trim()))
      .get()
      .filter(number => Number.isFinite(number) && number > 0);
    const totalPages = pageNumbers.length ? Math.max(...pageNumbers) : 1;
    const chapters = await this.parseChapterListPage(path, '1');

    return {
      path,
      name,
      cover: coverRaw ? new URL(coverRaw, this.site).href : undefined,
      author,
      genres,
      summary,
      status,
      rating: score !== undefined ? Math.min(5, score / 2) : undefined,
      chapters,
      totalPages,
    };
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    return {
      chapters: await this.parseChapterListPage(novelPath, page),
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = this.absolutePath(chapterPath) ?? chapterPath;
    const url = new URL(path, this.site).href;
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const $ = loadCheerio(html);
    const content = $('.watch-chapter-detail').first();

    if (!content.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    const chapterText = sanitizeContent($, content, {
      baseUrl: url,
      remove: '.adsbygoogle',
    });
    if (!chapterText) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return chapterText;
  }

  resolveUrl = (path: string): string => new URL(path, this.site).href;

  filters = {
    genre: {
      label: 'Genre / Kategori',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        { label: 'Terbaru', value: 'terbaru' },
        { label: 'Tamat', value: 'tamat' },
        { label: 'Novel Translate', value: 'novel-translate' },
        { label: 'Aksi', value: 'aksi' },
        { label: 'Fantasi', value: 'fantasi' },
        { label: 'Horror', value: 'horror' },
        { label: 'Komedi', value: 'komedi' },
        { label: 'Komik', value: 'komik' },
        { label: 'Motivasi', value: 'motivasi' },
        { label: 'Novel Anak', value: 'novel-anak' },
        { label: 'Religi', value: 'religi' },
        { label: 'Romantis', value: 'romantis' },
        { label: 'Sastra', value: 'sastra' },
      ],
    },
  } satisfies Filters;
}

export default new NovelIdPlugin();
