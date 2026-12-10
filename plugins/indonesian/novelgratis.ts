import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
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

const SITE = 'https://novelgratis.com';
const PER_PAGE = 100;

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Site prints counts with thousand dots, e.g. "1.289 Chapter". */
const toCount = (text: string) => parseInt(text.replace(/\./g, ''), 10) || 0;

const toDate = (text: string): string | undefined => {
  const date = new Date(collapse(text));
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Chapter bodies are a plain article; keep the markup, drop wrappers. */
const cleanChapterHtml = (html: string, baseUrl: string): string => {
  const $ = parseHTML(html);
  const content = $('body').length ? $('body') : $.root();

  content.find('script, style, ins, noscript, iframe').remove();

  content.find('img').each((_, el) => {
    const img = $(el);
    const src = img.attr('src');
    if (!src?.trim()) {
      img.remove();
      return;
    }
    if (src.startsWith('data:')) return;
    try {
      img.attr(
        'src',
        new URL(src.startsWith('//') ? `https:${src}` : src, baseUrl).href,
      );
    } catch {
      // Leave unparsable sources untouched instead of dropping the image.
    }
  });

  content.find('*').each((_, el) => {
    for (const name of Object.keys(el.attribs || {})) {
      if (/^on/i.test(name)) $(el).removeAttr(name);
    }
  });

  return content.html()?.trim() ?? '';
};

class NovelGratisPlugin implements Plugin.PluginBase {
  id = 'novelgratis';
  name = 'NovelGratis';
  icon = 'src/id/novelgratis/icon.png';
  site = `${SITE}/`;
  version = '1.0.0';

  filters = {
    sort: {
      label: 'Sort',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Latest', value: '' },
        { label: 'Rating', value: 'rating' },
        { label: 'Most chapters', value: 'chapters' },
        { label: 'Title A-Z', value: 'title' },
      ],
    },
    status: {
      label: 'Status',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'OnGoing' },
        { label: 'Completed', value: 'Completed' },
      ],
    },
    genre: {
      label: 'Genre',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Cooking', value: 'cooking' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fanfiction', value: 'fanfiction' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Isekai', value: 'isekai' },
        { label: 'Josei', value: 'josei' },
        { label: 'Magic', value: 'magic' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Music', value: 'musik' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'One shot', value: 'one-shot' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Reverse Harem', value: 'reverse-harem' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
      ],
    },
  } satisfies Filters;

  private async fetchHtml(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    // The site intermittently answers 503 "Sedang Sibuk" under load.
    for (let attempt = 1; ; attempt++) {
      const response = await fetchApi(url);
      const html = await response.text();
      if (response.status === 503 && attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 1200));
        continue;
      }
      assertNoChallenge(html, url, response.url);
      checkResponse(response, options);
      return html;
    }
  }

  private parseNovelCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('.novel-grid a[href^="/daftar-pustaka/"]').each((_, el) => {
      const card = $(el);
      const slug = (card.attr('href') || '').replace(/^\/daftar-pustaka\//, '');
      if (!slug || slug.includes('/') || seen.has(slug)) return;
      seen.add(slug);

      const cover = card.find('img').first().attr('src');
      novels.push({
        name: collapse(card.find('.novel-title').first().text()) || slug,
        cover: cover?.startsWith('/') ? `${SITE}${cover}` : cover,
        path: `daftar-pustaka/${slug}`,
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
    const sort = showLatestNovels ? '' : filters?.sort?.value || '';
    const status = filters?.status?.value || '';

    const params = new URLSearchParams();
    if (sort) params.set('sort', sort);
    if (status) params.set('status', status);
    if (page > 1) params.set('page', String(page));

    const base = genre ? `/genre/${genre}` : '/daftar-pustaka';
    const query = params.toString();
    const html = await this.fetchHtml(
      `${SITE}${base}${query ? `?${query}` : ''}`,
    );
    return this.parseNovelCards(parseHTML(html));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = novelPath.replace(/^\/+/, '');
    const slug = path.split('/').pop() || path;
    const html = await this.fetchHtml(`${SITE}/${path}`, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = parseHTML(html);

    const statusText = collapse(
      $('.novel-status-text').first().text(),
    ).toLowerCase();
    const status = statusText.includes('tamat')
      ? NovelStatus.Completed
      : statusText.includes('ongoing')
        ? NovelStatus.Ongoing
        : statusText.includes('hiatus')
          ? NovelStatus.OnHiatus
          : NovelStatus.Unknown;

    const rating = parseFloat($('.rating-score').first().text().trim());
    const total = toCount($('.chapter-list-head strong').first().text());
    const release = /Rilis\s+(\d{4})/.exec(
      collapse($('.detail-meta-row').first().text()),
    )?.[1];

    return {
      path,
      name: collapse($('.novel-detail-info h1').first().text()),
      cover:
        $('.novel-detail-cover img').first().attr('src') ||
        $('meta[property="og:image"]').attr('content') ||
        undefined,
      author:
        collapse(
          $('.novel-detail-info')
            .find('strong:contains("Author")')
            .next()
            .text(),
        ) || undefined,
      summary: collapse($('.synopsis').first().text()) || undefined,
      genres:
        $('.detail-genre-row a')
          .map((_, el) => collapse($(el).text()))
          .get()
          .filter(Boolean)
          .join(', ') || undefined,
      status,
      rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
      info: [
        { label: 'Chapters', value: total ? String(total) : '' },
        { label: 'Released', value: release || '' },
      ].filter(item => item.value),
      chapters: await this.fetchChapters(slug, total, $),
    };
  }

  private async fetchChapters(
    slug: string,
    total: number,
    firstPage?: CheerioAPI,
  ): Promise<Plugin.ChapterItem[]> {
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    const pages = Math.min(60, Math.max(1, Math.ceil(total / PER_PAGE)));

    for (let cp = 1; cp <= pages; cp++) {
      const source = cp === 1 && firstPage;
      const $ = source
        ? source
        : parseHTML(
            await this.fetchHtml(
              `${SITE}/daftar-pustaka/${slug}?cp=${cp}#chapters`,
            ),
          );

      const found: Plugin.ChapterItem[] = [];
      $('.chapter-item').each((_, el) => {
        const item = $(el);
        const href = item.attr('href') || '';
        const path = href.replace(/^\/+/, '');
        if (!/^[^/]+\/chapter-\d+$/.test(path) || seen.has(path)) return;
        seen.add(path);

        const number = parseInt(path.split('chapter-').pop() || '', 10);
        found.push({
          name:
            collapse(item.find('.chapter-item-title').first().text()) ||
            `Chapter ${number}`,
          path,
          chapterNumber: Number.isFinite(number) ? number : undefined,
          releaseTime: toDate(item.find('.ch-meta').first().text()),
        });
      });

      if (!found.length) break;
      chapters.push(...found);
    }

    return chapters.sort(
      (a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0),
    );
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = chapterPath.replace(/^\/+/, '');
    const url = `${SITE}/${path}`;
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const $ = parseHTML(html);
    const article = $('article.reader-fallback').first();

    if (!article.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    // Placeholder pages exist for chapters that have no text yet.
    if (/Konten chapter ini belum tersedia/i.test(article.text())) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    const chapterText = cleanChapterHtml(article.html() ?? '', url);
    if (!chapterText) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return chapterText;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    // The search page ignores pagination and returns every match at once.
    const url = `${SITE}/search?q=${encodeURIComponent(searchTerm)}`;
    const html = await this.fetchHtml(url, { search: true });
    const result = this.parseNovelCards(parseHTML(html));
    return pageNo > 1 ? [] : result;
  }

  resolveUrl = (path: string): string => {
    if (path.startsWith('http')) return path;
    return `${SITE}/${path.replace(/^\/+/, '')}`;
  };
}

export default new NovelGratisPlugin();
