import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';

/**
 * wuxia.click is a Next.js site: every page carries its data as JSON in
 * `script#__NEXT_DATA__`, and the chapter list comes from its tRPC endpoint
 * (`chapter.list`, at most 200 per call, paged by cursor).
 * Paths: `novel/<slug>` and `chapter/<slug>-<number>`.
 */
type ApiNovel = {
  id: number;
  slug: string;
  title: string;
  description?: string | null;
  status?: string | null;
  coverKey?: string | null;
  coverOriginal?: string | null;
  author?: { name?: string | null } | null;
  genres?: { name?: string | null }[] | null;
  tags?: { name?: string | null }[] | null;
};
type Listing = { items: ApiNovel[] };
type ChapterPage = {
  items: { number: number; title?: string | null }[];
  nextCursor?: number | null;
};

const CDN = 'https://cdn.wuxiaworld.eu/';
const CHAPTER_PAGE_SIZE = 200;
const GENRES: [string, string][] = [
  ['Action', 'action'],
  ['Adult', 'adult'],
  ['Adventure', 'adventure'],
  ['Comedy', 'comedy'],
  ['Drama', 'drama'],
  ['Ecchi', 'ecchi'],
  ['Fantasy', 'fantasy'],
  ['Gender Bender', 'gender-bender'],
  ['Harem', 'harem'],
  ['Historical', 'historical'],
  ['Horror', 'horror'],
  ['Josei', 'josei'],
  ['Martial Arts', 'martial-arts'],
  ['Mature', 'mature'],
  ['Mecha', 'mecha'],
  ['MTL', 'mtl'],
  ['Mystery', 'mystery'],
  ['Psychological', 'psychological'],
  ['Romance', 'romance'],
  ['School Life', 'school-life'],
  ['Sci-fi', 'sci-fi'],
  ['Seinen', 'seinen'],
  ['Shoujo', 'shoujo'],
  ['Shoujo Ai', 'shoujo-ai'],
  ['Shounen', 'shounen'],
  ['Shounen Ai', 'shounen-ai'],
  ['Slice of Life', 'slice-of-life'],
  ['Smut', 'smut'],
  ['Sports', 'sports'],
  ['Supernatural', 'supernatural'],
  ['Tragedy', 'tragedy'],
  ['Wuxia', 'wuxia'],
  ['Xianxia', 'xianxia'],
  ['Xuanhuan', 'xuanhuan'],
  ['Yaoi', 'yaoi'],
  ['Yuri', 'yuri'],
];

class WuxiaClickPlugin implements Plugin.PluginBase {
  id = 'wuxiaclick';
  name = 'WuxiaClick';
  icon = 'src/en/wuxiaclick/icon.png';
  site = 'https://wuxia.click/';
  version = '1.0.0';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'popular',
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Latest update', value: 'latest' },
        { label: 'Newest', value: 'new' },
        { label: 'Most viewed', value: 'views' },
        { label: 'Rating', value: 'rating' },
        { label: 'Chapters', value: 'chapters' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ONGOING' },
        { label: 'Completed', value: 'COMPLETED' },
      ],
    },
    genres: {
      type: FilterTypes.ExcludableCheckboxGroup,
      label: 'Genres',
      value: { include: [], exclude: [] },
      options: GENRES.map(([label, value]) => ({ label, value })),
    },
  } satisfies Filters;

  /** Fetches a page and returns its `pageProps`. */
  private async pageProps<T>(url: string): Promise<T> {
    const response = await fetchApi(url);
    checkResponse(response);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    const match = html.match(
      /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
    );
    try {
      const props = match && JSON.parse(match[1])?.props?.pageProps;
      if (props) return props as T;
    } catch {
      // Reported below as an invalid response.
    }
    throw createPluginError(PluginError.InvalidResponse, { url });
  }

  private cover(novel: ApiNovel): string | undefined {
    if (novel.coverKey) return `${CDN}${novel.coverKey}-480.webp`;
    if (novel.coverOriginal) return new URL(novel.coverOriginal, CDN).href;
    return undefined;
  }

  private toItems(listing: Listing | undefined, url: string) {
    if (!Array.isArray(listing?.items)) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    return listing.items.map(novel => ({
      name: novel.title,
      path: 'novel/' + novel.slug,
      cover: this.cover(novel),
    }));
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams({
      sort: showLatestNovels ? 'latest' : filters?.sort?.value || 'popular',
      page: String(pageNo),
    });
    if (filters?.status?.value) params.set('status', filters.status.value);
    for (const genre of filters?.genres?.value?.include || []) {
      params.append('genre', genre);
    }
    for (const genre of filters?.genres?.value?.exclude || []) {
      params.append('xgenre', genre);
    }
    const url = `${this.site}browse?${params}`;
    const props = await this.pageProps<{ listing?: Listing }>(url);
    return this.toItems(props.listing, url);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}search/${encodeURIComponent(searchTerm.trim())}?page=${pageNo}`;
    const props = await this.pageProps<{ result?: Listing }>(url);
    return this.toItems(props.result, url);
  }

  private async chapterList(novel: ApiNovel): Promise<Plugin.ChapterItem[]> {
    const chapters: Plugin.ChapterItem[] = [];
    let cursor: number | null | undefined;
    // Bounded: a novel of 100,000 chapters still fits.
    for (let i = 0; i < 500; i++) {
      const input: Record<string, number> = {
        novelId: novel.id,
        limit: CHAPTER_PAGE_SIZE,
      };
      if (cursor !== undefined && cursor !== null) input.cursor = cursor;
      const url =
        `${this.site}api/trpc/chapter.list?batch=1&input=` +
        encodeURIComponent(JSON.stringify({ 0: { json: input } }));
      const response = await fetchApi(url, {
        headers: { Accept: 'application/json' },
      });
      checkResponse(response);
      let page: ChapterPage | undefined;
      try {
        page = (await response.json())?.[0]?.result?.data?.json;
      } catch {
        page = undefined;
      }
      if (!page || !Array.isArray(page.items)) {
        throw createPluginError(PluginError.InvalidResponse, { url });
      }
      for (const chapter of page.items) {
        chapters.push({
          name: chapter.title || `Chapter ${chapter.number}`,
          path: `chapter/${novel.slug}-${chapter.number}`,
          chapterNumber: chapter.number,
        });
      }
      if (
        page.nextCursor === undefined ||
        page.nextCursor === null ||
        page.nextCursor === cursor ||
        !page.items.length
      ) {
        break;
      }
      cursor = page.nextCursor;
    }
    return chapters;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const slug =
      novelPath
        .replace(/^\/+|\/+$/g, '')
        .split('/')
        .pop() || '';
    const url = `${this.site}novel/${encodeURIComponent(slug)}`;
    const { novel } = await this.pageProps<{ novel?: ApiNovel }>(url);
    if (!novel?.id || !novel.title) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    const status = (novel.status || '').toUpperCase();
    const genres = [...(novel.genres || []), ...(novel.tags || [])]
      .map(genre => genre.name?.trim())
      .filter(Boolean);
    return {
      path: 'novel/' + novel.slug,
      name: novel.title,
      cover: this.cover(novel),
      author: novel.author?.name || undefined,
      summary: novel.description?.trim() || undefined,
      genres: genres.join(', ') || undefined,
      status:
        status === 'ONGOING'
          ? NovelStatus.Ongoing
          : status === 'COMPLETED'
            ? NovelStatus.Completed
            : status === 'HIATUS'
              ? NovelStatus.OnHiatus
              : NovelStatus.Unknown,
      chapters: await this.chapterList(novel),
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.site + chapterPath.replace(/^\/+/, '');
    const props = await this.pageProps<{
      data?: { chapter?: { paragraphs?: unknown } };
    }>(url);
    const paragraphs = props.data?.chapter?.paragraphs;
    const text = Array.isArray(paragraphs)
      ? paragraphs.filter(
          (p): p is string => typeof p === 'string' && !!p.trim(),
        )
      : [];
    if (!text.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return text.map(p => `<p>${escapeHtml(p)}</p>`).join('\n');
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export default new WuxiaClickPlugin();
