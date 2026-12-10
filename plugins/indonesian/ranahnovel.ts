import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';

const SITE = 'https://ranahnovel.com';

const SORT_URLS: Record<string, string> = {
  '': '/novels',
  new: '/novels?sort=new',
  trending: '/trending',
  top: '/top',
  completed: '/completed',
};

/** Collapses the source's stray newlines and repeated spaces. */
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** MTL response contains paragraphs with zero-width chars; strip them. */
const cleanMtlText = (text: string) =>
  text.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim();

class RanahNovelPlugin implements Plugin.PluginBase {
  id = 'ranahnovel';
  name = 'RanahNovel';
  icon = 'src/id/ranahnovel/icon.png?v=4';
  site = `${SITE}/`;
  version = '1.0.5';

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

  /** Fetch chapter content from the site's MTL (machine translation) JSON endpoint. */
  private async fetchChapterContent(
    chapterPath: string,
  ): Promise<string | undefined> {
    // First get the chapter page to extract the MTL/source URLs with tokens
    const html = await this.fetchHtml(`${SITE}/${chapterPath}`);
    const $ = parseHTML(html);

    const mtlUrl = $('#chapter-mtl-content').attr('data-mtl-url');
    const sourceUrl = $('#lang-switch').attr('data-source-url');

    // Prefer MTL (Indonesian machine translation)
    if (mtlUrl) {
      try {
        const res = await fetchApi(`${SITE}${mtlUrl}`);
        checkResponse(res);
        const data = JSON.parse(await res.text());
        if (data.paragraphs?.length) {
          return data.paragraphs.map(cleanMtlText).join('\n\n');
        }
      } catch {
        // fall through to source
      }
    }

    // Fallback to English source
    if (sourceUrl) {
      try {
        const res = await fetchApi(`${SITE}${sourceUrl}`);
        checkResponse(res);
        const data = JSON.parse(await res.text());
        if (data.source_items?.length) {
          return data.source_items
            .filter((i: { kind: string; text: string }) => i.kind === 'text')
            .map((i: { text: string }) => i.text)
            .join('\n\n');
        }
      } catch {
        // fall through
      }
    }

    return undefined;
  }

  private parseNovelCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (!/^\/novel\/[^/]+\/?$/.test(href)) return;
      const slug = href.replace(/^\/novel\//, '').replace(/\/$/, '');
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const card = $(el).closest('.novel-card');
      const cover =
        (card.length ? card.find('img.cover').first().attr('src') : '') ||
        card.find('img').first().attr('data-src') ||
        card.find('img').first().attr('src') ||
        undefined;

      novels.push({
        name: $(el).text().trim() || slug,
        cover: cover?.startsWith('/') ? `${SITE}${cover}` : cover,
        path: `novel/${slug}`,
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
    const genre = filters?.genre?.value || '';
    const sort = showLatestNovels ? 'new' : filters?.sort?.value || '';

    let base: string;
    if (genre) {
      base = `${SITE}/genre/${encodeURIComponent(genre)}`;
    } else {
      base = SITE + (SORT_URLS[sort] || SORT_URLS['']);
    }
    const url =
      page > 1 ? `${base}${base.includes('?') ? '&' : '?'}page=${page}` : base;

    const html = await this.fetchHtml(url);
    return this.parseNovelCards(parseHTML(html));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = novelPath.replace(/^\/+/, '');
    const url = `${SITE}/${path}`;
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = parseHTML(html);

    const metaValue = (label: string) => {
      let out = '';
      $('.meta-item').each((_, el) => {
        const item = $(el);
        if (item.find('.meta-label').text().trim() === label) {
          out = collapse(
            item.clone().find('.meta-label').remove().end().text(),
          );
        }
      });
      return out;
    };

    const statusText = metaValue('Status').toLowerCase();
    const status = statusText.includes('ongoing')
      ? NovelStatus.Ongoing
      : statusText.includes('completed') || statusText.includes('tamat')
        ? NovelStatus.Completed
        : statusText.includes('hiatus')
          ? NovelStatus.OnHiatus
          : NovelStatus.Unknown;

    const ratingText = $('.rating-text').first().text().trim();
    const rating = parseFloat(ratingText);
    const totalText = metaValue('Total');
    const totalChapters = parseInt(totalText, 10) || 0;

    const chapters = await this.fetchChapters(path, totalChapters);

    const cover =
      $('.novel-cover img').first().attr('src') ||
      $('meta[property="og:image"]').attr('content') ||
      undefined;

    return {
      path,
      name:
        collapse($('h1').first().text()) || collapse($('.novel-title').text()),
      cover: cover?.startsWith('/') ? `${SITE}${cover}` : cover,
      author: metaValue('Author') || undefined,
      summary: collapse($('#tab-about').first().text()) || undefined,
      genres:
        $('.novel-genre-tags .tag')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean)
          .join(', ') || undefined,
      status,
      rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
      info: [
        { label: 'Asal', value: metaValue('Asal') },
        { label: 'Total', value: totalText },
        { label: 'Estimasi Baca', value: metaValue('Estimasi Baca') },
      ].filter(item => Boolean(item.value)),
      chapters,
    };
  }

  private async fetchChapters(
    novelPath: string,
    total: number,
  ): Promise<Plugin.ChapterItem[]> {
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();

    // The chapter list is paginated with ~200 chapters per page.
    for (let page = 1; page < 30; page++) {
      const url = `${SITE}/${novelPath}/chapters-list?page=${page}`;
      const html = await this.fetchHtml(url);
      const $ = parseHTML(html);
      const found: Plugin.ChapterItem[] = [];

      $('a[href*="/chapter-"]').each((_, el) => {
        const href = $(el).attr('href') || '';
        const match = href.match(/\/(novel\/[^/]+)\/chapter-(\d+)\/?$/);
        if (!match) return;
        const chapterNo = parseInt(match[2], 10);
        const key = `${match[1]}/chapter-${chapterNo}`;
        if (seen.has(key)) return;
        seen.add(key);
        found.push({
          name: collapse($(el).text()) || `Chapter ${chapterNo}`,
          path: key,
          chapterNumber: chapterNo,
        });
      });

      if (!found.length) break;
      chapters.push(...found);
      const last = found[found.length - 1].chapterNumber || 0;
      if (found.length < 200 || (total && last >= total)) break;
    }

    return chapters.sort(
      (a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0),
    );
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = chapterPath.replace(/^\/+/, '');
    const url = `${SITE}/${path}`;

    // Try to fetch content from the MTL/source JSON endpoints first
    const jsonContent = await this.fetchChapterContent(path);
    if (jsonContent) {
      // Wrap plain text paragraphs in <p> and sanitize for consistent output
      const $json = parseHTML('<div></div>');
      const jsonDiv = $json('div');
      jsonContent
        .split('\n\n')
        .filter(Boolean)
        .forEach(p => jsonDiv.append($json('<p>').text(p)));
      const sanitized = sanitizeContent($json, jsonDiv, { baseUrl: url });
      if (sanitized && !/belum punya terjemahan AI/i.test(sanitized)) {
        return sanitized;
      }
      // Fall through to HTML parsing if sanitization fails
    }

    // Fallback: parse HTML (for chapters that have AI translation rendered server-side)
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const $ = parseHTML(html);
    const content = $('.chapter-content').first();

    // Free chapters past the open window are time-locked behind a login.
    if (!content.length && $('.wait-lock').length) {
      throw createPluginError(PluginError.AuthRequired, { url });
    }
    if (!content.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    const chapterText = sanitizeContent($, content, { baseUrl: url });
    if (!chapterText || /belum punya terjemahan AI/i.test(chapterText)) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return chapterText;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const page = Math.max(1, pageNo || 1);
    const url = `${SITE}/search?q=${encodeURIComponent(searchTerm)}&page=${page}`;
    const html = await this.fetchHtml(url, { search: true });
    return this.parseNovelCards(parseHTML(html));
  }

  resolveUrl = (path: string): string => {
    if (path.startsWith('http')) return path;
    return `${SITE}/${path.replace(/^\/+/, '')}`;
  };

  filters = {
    sort: {
      label: 'Urutkan',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Default', value: '' },
        { label: 'Baru Ditambahkan', value: 'new' },
        { label: 'Trending', value: 'trending' },
        { label: 'Terbaik', value: 'top' },
        { label: 'Selesai', value: 'completed' },
      ],
    },
    genre: {
      label: 'Genre',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        { label: 'Action', value: 'Action' },
        { label: 'Adventure', value: 'Adventure' },
        { label: 'Comedy', value: 'Comedy' },
        { label: 'Drama', value: 'Drama' },
        { label: 'Ecchi', value: 'Ecchi' },
        { label: 'Fantasy', value: 'Fantasy' },
        { label: 'Harem', value: 'Harem' },
        { label: 'Historical', value: 'Historical' },
        { label: 'Horror', value: 'Horror' },
        { label: 'Isekai', value: 'Isekai' },
        { label: 'Josei', value: 'Josei' },
        { label: 'Martial Arts', value: 'Martial Arts' },
        { label: 'Mature', value: 'Mature' },
        { label: 'Mecha', value: 'Mecha' },
        { label: 'Mystery', value: 'Mystery' },
        { label: 'Psychological', value: 'Psychological' },
        { label: 'Reincarnation', value: 'Reincarnation' },
        { label: 'Romance', value: 'Romance' },
        { label: 'School Life', value: 'School Life' },
        { label: 'Sci-fi', value: 'Sci-fi' },
        { label: 'Seinen', value: 'Seinen' },
        { label: 'Shoujo', value: 'Shoujo' },
        { label: 'Shounen', value: 'Shounen' },
        { label: 'Slice of Life', value: 'Slice of Life' },
        { label: 'Sports', value: 'Sports' },
        { label: 'Supernatural', value: 'Supernatural' },
        { label: 'Transmigration', value: 'Transmigration' },
        { label: 'Tragedy', value: 'Tragedy' },
        { label: 'Wuxia', value: 'Wuxia' },
        { label: 'Xianxia', value: 'Xianxia' },
        { label: 'Xuanhuan', value: 'Xuanhuan' },
      ],
    },
  } satisfies Filters;
}

export default new RanahNovelPlugin();
