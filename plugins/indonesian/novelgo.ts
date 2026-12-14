import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';

type NoveilsChapterItem = {
  ID: number;
  post_title: string;
  post_date?: string;
  permalink: string;
};

class NovelGoPlugin implements Plugin.PluginBase {
  id = 'novelgo.id';
  name = 'NovelGo';
  icon = 'src/id/novelgo/icon.png?v=4';
  site = 'https://novelgo.id/';
  version = '1.0.5';

  private toAbsoluteUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    return this.site + path.replace(/^\/+/, '');
  }

  private toPath(href: string | undefined): string {
    if (!href) return '';
    return href
      .replace(/^https?:\/\/(?:www\.)?novelgo\.id\//i, '')
      .replace(/^\/+/, '');
  }

  /** Reads `background-image: url(...)`, greedy so filenames with "(...)" survive. */
  private styleCover(style: string): string | undefined {
    return (
      style
        .match(/url\(([\s\S]*)\)/i)?.[1]
        ?.trim()
        .replace(/^['"]|['"]$/g, '') || undefined
    );
  }

  private async fetchHtml(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    const res = await fetchApi(url);
    const html = await res.text();
    assertNoChallenge(html, url, res.url);
    checkResponse(res, options);
    return html;
  }

  private parseNovelCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('.novel-item').each((_, el) => {
      const card = $(el);
      const link = card.find('.novel-item-title a').first();
      const href =
        link.attr('href') || card.find('a.novel-item-img').attr('href');
      const path = this.toPath(href);
      const name = link.text().trim();

      if (!path || !name || seen.has(path)) return;
      seen.add(path);

      const style = card.find('.novel-item-img').attr('style') || '';
      const cover =
        this.styleCover(style) ||
        card.find('img').attr('data-src') ||
        card.find('img').attr('src') ||
        undefined;

      novels.push({
        name,
        path,
        cover,
      });
    });

    return novels;
  }

  private decodeText(raw: string): string {
    if (!raw) return '';
    return raw
      .replace(/&#(\d+);/g, (_, code) =>
        String.fromCharCode(parseInt(code, 10)),
      )
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&ndash;/g, '–')
      .replace(/&mdash;/g, '—')
      .trim();
  }

  private toIsoDate(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return undefined;
    // Format from local parts so "July 27, 2019" stays on the 27th in UTC+7.
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  private async fetchAllChapters(
    category: string,
  ): Promise<Plugin.ChapterItem[]> {
    const apiUrl =
      `${this.site}wp-json/noveils/v1/chapters` +
      `?paged=1&perpage=-1&category=${encodeURIComponent(category)}`;

    const res = await fetchApi(apiUrl);
    const text = await res.text();
    assertNoChallenge(text, apiUrl, res.url);
    checkResponse(res);

    let items: unknown;
    try {
      items = JSON.parse(text);
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url: apiUrl });
    }

    if (!Array.isArray(items)) return [];

    return (items as NoveilsChapterItem[])
      .filter(item => item && item.permalink && item.post_title)
      .map((item, idx) => ({
        name: this.decodeText(item.post_title),
        path: this.toPath(item.permalink),
        releaseTime: this.toIsoDate(item.post_date),
        chapterNumber: idx + 1,
      }));
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const page = Math.max(1, pageNo || 1);
    const genre = filters?.genre?.value || '';
    const status = filters?.status?.value || '';
    const type = filters?.type?.value || '';
    const sort = showLatestNovels ? '' : filters?.sort?.value || '';

    const params: string[] = [];
    if (status) params.push(`status=${encodeURIComponent(status)}`);
    if (type) params.push(`type=${encodeURIComponent(type)}`);
    if (sort) params.push(`sort=${encodeURIComponent(sort)}`);

    const hasGenreRoute = Boolean(genre || params.length);
    const base = genre
      ? `${this.site}genre/${genre}/`
      : hasGenreRoute
        ? `${this.site}genre/`
        : `${this.site}novel/`;
    const pagedBase = page > 1 ? `${base}page/${page}/` : base;
    const url = params.length ? `${pagedBase}?${params.join('&')}` : pagedBase;

    const html = await this.fetchHtml(url);
    return this.parseNovelCards(parseHTML(html));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const page = Math.max(1, pageNo || 1);
    const base = page > 1 ? `${this.site}page/${page}/` : `${this.site}`;
    const url = `${base}?post_type=novel&s=${encodeURIComponent(searchTerm.trim())}`;

    const html = await this.fetchHtml(url, { search: true });
    return this.parseNovelCards(parseHTML(html));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = this.toPath(novelPath);
    const url = this.toAbsoluteUrl(path);
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = parseHTML(html);

    const coverStyle = $('.novel-thumbnail').first().attr('style') || '';
    const cover = this.styleCover(coverStyle);

    const statusText = $('.noveils-current-status').text().trim().toLowerCase();
    const status = statusText.includes('ongoing')
      ? NovelStatus.Ongoing
      : statusText.includes('completed') || statusText.includes('tamat')
        ? NovelStatus.Completed
        : statusText.includes('hiatus')
          ? NovelStatus.OnHiatus
          : NovelStatus.Unknown;

    const genres = $('.novel-categories a')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean)
      .join(', ');

    const author = $('.noveils-current-author a')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean)
      .join(', ');

    const synContainer = $('h3:contains("Synopsis")').parent().clone();
    synContainer.find('h3, script, style, .code-block').remove();
    const summary = synContainer.text().replace(/\s+/g, ' ').trim();

    const ratingVal = parseFloat(
      $('.novel-ratings .color-black').first().text().trim(),
    );

    const wrapper = $('.noveils-chapters-wrapper').first();
    const category =
      wrapper.attr('data-id') ||
      path.replace(/^novel\//, '').replace(/\/+$/, '');

    const chapters = category ? await this.fetchAllChapters(category) : [];

    return {
      path,
      name: $('.novel-title').first().text().trim() || 'Untitled',
      cover: cover || undefined,
      author: author || undefined,
      genres: genres || undefined,
      status,
      summary: summary || undefined,
      rating:
        Number.isFinite(ratingVal) && ratingVal > 0 ? ratingVal : undefined,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.toAbsoluteUrl(this.toPath(chapterPath));
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const $ = parseHTML(html);

    const content = $('#chapter-post-content').first();
    const chapterText = sanitizeContent($, content, {
      baseUrl: url,
      remove: '.code-block, .ads',
    });
    if (!chapterText) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return chapterText;
  }

  resolveUrl = (path: string): string => this.toAbsoluteUrl(path);

  filters = {
    status: {
      label: 'Status',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
      ],
    },
    type: {
      label: 'Tipe',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        { label: 'Web Novel', value: 'web-novel' },
        { label: 'Web Novel (CN)', value: 'web-novel-cn' },
        { label: 'Web Novel (JP)', value: 'web-novel-jp' },
        { label: 'Web Novel (KR)', value: 'web-novel-kr' },
        { label: 'Light Novel (JP)', value: 'light-novel-jp' },
        { label: 'Raw Novel', value: 'raw-novel' },
      ],
    },
    sort: {
      label: 'Urutkan',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Default', value: '' },
        { label: 'Rating Tertinggi', value: 'rating' },
        { label: 'Terpopuler', value: 'popular' },
      ],
    },
    genre: {
      label: 'Genre',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        { label: 'Action', value: 'action' },
        { label: 'Adult', value: 'adult' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Game Element', value: 'game-element' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Josei', value: 'josei' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-Fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shoujo Ai', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Shounen Ai', value: 'shounen-ai' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Smut', value: 'smut' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Video Games', value: 'video-games' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yaoi', value: 'yaoi' },
      ],
    },
  } satisfies Filters;
}

export default new NovelGoPlugin();
