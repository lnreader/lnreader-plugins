import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
  PluginErrorCode,
} from '@libs/pluginError';
import { storage } from '@libs/storage';
import { Plugin } from '@/types/plugin';

/**
 * brightnovels.com is a Laravel + Inertia app: the initial HTML embeds page
 * data JSON in `#app[data-page]`, and once the Inertia asset version is known
 * subsequent requests fetch compact partial JSON via `X-Inertia` headers.
 * A novel's chapter list comes from `series/<slug>/chapters` (JSON), which
 * returns `chapters` and `unlockedChapterIds`. A chapter is locked while
 * `is_premium` is true (or `price > 0` when `is_premium` is absent) and its
 * `id` is not in `unlockedChapterIds`; `unlocked_at` is the scheduled
 * auto-unlock timestamp, not a user-unlock flag. Locked chapters are marked 🔒.
 */
const SITE = 'https://brightnovels.com/';

type SiteNovel = {
  slug: string;
  title: string;
  coverImage?: string;
  cover?: { path?: string };
  description?: string;
  story_state?: string;
  genres?: { name?: string }[];
  user?: { name?: string };
};
type SiteChapter = {
  id?: number;
  number: number;
  slug?: string | number;
  name?: string;
  title?: string;
  price?: number;
  is_premium?: boolean;
  unlocked_at?: string | null;
  index_at?: string;
  created_at?: string;
};
type InertiaPage = {
  component?: string;
  version?: string;
  props?: Record<string, unknown>;
};

const ENTITY_MAP: Record<string, string> = {
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  amp: '&',
  nbsp: ' ',
};

const decodeHtmlEntities = (text: string): string =>
  text.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(quot|apos|lt|gt|amp|nbsp));/g,
    (match, dec, hex, named) => {
      if (named) return ENTITY_MAP[named];
      const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      if (Number.isNaN(code)) return match;
      if (code <= 0xffff) return String.fromCharCode(code);
      const cp = code - 0x10000;
      return String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    },
  );

const extractDataPage = (html: string): InertiaPage | undefined => {
  const appIdx = html.search(/id=["']app["']/);
  let attrIdx =
    appIdx !== -1
      ? html.indexOf('data-page=', appIdx)
      : html.indexOf('data-page=');
  if (attrIdx === -1 && appIdx !== -1) attrIdx = html.indexOf('data-page=');
  if (attrIdx === -1) return undefined;
  const quote = html[attrIdx + 10];
  if (quote !== '"' && quote !== "'") return undefined;
  const start = attrIdx + 11;
  const end = html.indexOf(quote, start);
  if (end === -1) return undefined;
  try {
    const parsed = JSON.parse(decodeHtmlEntities(html.slice(start, end)));
    return parsed && typeof parsed === 'object'
      ? (parsed as InertiaPage)
      : undefined;
  } catch {
    return undefined;
  }
};

const htmlToText = (html: string): string =>
  decodeHtmlEntities(
    html
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/(?:<br\s*\/?>|<\/(?:p|div|li|h[1-6])>)/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const hasReadableContent = (html: string): boolean => {
  if (/<img\b/i.test(html)) return true;
  const text = decodeHtmlEntities(
    html
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]+>/g, ''),
  ).trim();
  return text.length > 0;
};

const mapStatus = (storyState?: string): string | undefined => {
  switch ((storyState || '').toLowerCase().trim()) {
    case 'ongoing':
      return NovelStatus.Ongoing;
    case 'completed':
      return NovelStatus.Completed;
    case 'hiatus':
      return NovelStatus.OnHiatus;
    case 'dropped':
    case 'cancelled':
    case 'canceled':
      return NovelStatus.Cancelled;
    default:
      return undefined;
  }
};

const settle = <T>(
  promise: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> =>
  promise.then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error }),
  );

const clean = (s: unknown): string =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const slugOf = (path: string): string => {
  const m = path.match(/series\/([^/]+)/);
  return m ? m[1] : path.replace(/^\/+|\/+$/g, '').split('/')[0];
};

const coverUrl = (n: SiteNovel): string | undefined => {
  if (n.coverImage) {
    return n.coverImage.startsWith('/')
      ? SITE + n.coverImage.replace(/^\/+/, '')
      : n.coverImage;
  }
  return n.cover?.path ? SITE + 'storage/' + n.cover.path : undefined;
};

const mapNovel = (n: SiteNovel): Plugin.NovelItem => ({
  name: clean(n.title),
  path: 'series/' + n.slug,
  cover: coverUrl(n),
});

/**
 * Tag names to the site's slugs: lowercase, "/" and apostrophes dropped,
 * other runs of non-alphanumerics to "-" (matches every tag on the site).
 */
const tagSlugs = (text: string): string[] =>
  text
    .split(',')
    .map(t =>
      t
        .toLowerCase()
        .replace(/['’/]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, ''),
    )
    .filter(Boolean);

class BrightNovelsPlugin implements Plugin.PluginBase {
  id = 'brightnovels';
  name = 'Bright Novels';
  icon = 'src/en/brightnovels/icon.png';
  site = SITE;
  version = '1.0.1';

  private inertiaVersion = '';

  pluginSettings = {
    hideLocked: {
      value: false,
      label: 'Hide locked chapters',
      type: 'Switch',
    },
  };

  // What the site's /series page accepts: sort trending|updated|title (with
  // order=asc|desc), nothing = newest; status; genres and tags as
  // comma-separated slugs (any of). The site has hundreds of tags, so they are
  // typed by name.
  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'trending',
      options: [
        { label: 'Trending', value: 'trending' },
        { label: 'Newest', value: '' },
        { label: 'Recently updated', value: 'updated' },
        { label: 'Title A-Z', value: 'title:asc' },
        { label: 'Title Z-A', value: 'title:desc' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
      ],
    },
    genres: {
      type: FilterTypes.CheckboxGroup,
      label: 'Genres (any of)',
      value: [],
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adult', value: 'adult' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fantasy', value: 'fantasy' },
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
        { label: 'Sci-fi', value: 'sci-fi' },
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
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yaoi', value: 'yaoi' },
        { label: 'Yuri', value: 'yuri' },
      ],
    },
    tags: {
      type: FilterTypes.TextInput,
      label: 'Tags (names, comma-separated, any of)',
      value: '',
    },
  } satisfies Filters;

  private async fetchJson<T>(url: string): Promise<T> {
    const r = await fetchApi(url, {
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    checkResponse(r);
    const text = await r.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
  }

  private captureVersion(page: InertiaPage): void {
    if (typeof page.version === 'string' && page.version) {
      this.inertiaVersion = page.version;
    }
  }

  /**
   * Fetch Inertia page props. Uses partial JSON (`X-Inertia`) once the asset
   * version is known, falling back to HTML `#app[data-page]` on cold start,
   * version mismatch (HTTP 409), or unexpected HTML responses (e.g. challenge).
   */
  private async pageProps(
    url: string,
    component: string,
    partialData: string[],
    notFoundCode?: PluginErrorCode,
  ): Promise<Record<string, unknown>> {
    const checkOpts = notFoundCode ? { notFoundCode } : undefined;

    if (this.inertiaVersion) {
      const r = await fetchApi(url, {
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-Inertia': 'true',
          'X-Inertia-Version': this.inertiaVersion,
          'X-Inertia-Partial-Component': component,
          'X-Inertia-Partial-Data': partialData.join(','),
        },
      });
      if (r.status === 409) {
        this.inertiaVersion = '';
      } else {
        checkResponse(r, checkOpts);
        const text = await r.text();
        try {
          const page = JSON.parse(text) as InertiaPage;
          if (page && page.props && typeof page.props === 'object') {
            this.captureVersion(page);
            return page.props;
          }
        } catch {
          assertNoChallenge(text, url, r.url);
          const page = extractDataPage(text);
          if (page && page.props && typeof page.props === 'object') {
            this.captureVersion(page);
            return page.props;
          }
        }
        throw createPluginError(PluginError.InvalidResponse, {
          message: 'Bright Novels: no page data (the layout may have changed).',
          url,
        });
      }
    }

    const r = await fetchApi(url);
    checkResponse(r, checkOpts);
    const text = await r.text();
    assertNoChallenge(text, url, r.url);
    const page = extractDataPage(text);
    if (page && page.props && typeof page.props === 'object') {
      this.captureVersion(page);
      return page.props;
    }
    throw createPluginError(PluginError.InvalidResponse, {
      message: 'Bright Novels: no page data (the layout may have changed).',
      url,
    });
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const sort = showLatestNovels ? 'updated' : (filters?.sort?.value ?? '');
    const query = ['page=' + pageNo];
    if (sort) {
      const [by, order] = sort.split(':');
      query.push('sort=' + by);
      if (order) query.push('order=' + order);
    }
    if (filters?.status?.value) {
      query.push('status=' + encodeURIComponent(filters.status.value));
    }
    const genres = filters?.genres?.value || [];
    if (genres.length) {
      query.push('genres=' + genres.map(encodeURIComponent).join(','));
    }
    const tags = tagSlugs(filters?.tags?.value || '');
    if (tags.length) {
      query.push('tags=' + tags.map(encodeURIComponent).join(','));
    }
    const url = SITE + 'series?' + query.join('&');
    const props = await this.pageProps(url, 'Series/Index', ['seriesList']);
    const list = (props.seriesList as { data?: SiteNovel[] } | undefined)?.data;
    if (!Array.isArray(list)) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Bright Novels returned no series list.',
        url,
      });
    }
    return list.map(mapNovel);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return []; // the site's search has one page
    const url = SITE + 'api/search?query=' + encodeURIComponent(searchTerm);
    const res = await this.fetchJson<{ data?: { series?: SiteNovel[] } }>(url);
    const series = res.data?.series;
    if (!Array.isArray(series)) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Bright Novels returned no search results list.',
        url,
      });
    }
    return series.map(mapNovel);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = 'series/' + slugOf(novelPath);
    const seriesUrl = SITE + path;
    const listUrl = seriesUrl + '/chapters';
    const [pageRes, listRes] = await Promise.all([
      settle(
        this.pageProps(
          seriesUrl,
          'Series/Show',
          ['series', 'unlockedChapterIds'],
          PluginError.NovelNotFound,
        ),
      ),
      settle(
        this.fetchJson<{
          chapters?: SiteChapter[];
          unlockedChapterIds?: (number | string)[];
        }>(listUrl),
      ),
    ]);
    if (!pageRes.ok) throw pageRes.error;
    const props = pageRes.value;
    const series = props.series as SiteNovel | undefined;
    if (!series || !series.title) {
      throw createPluginError(PluginError.NovelNotFound, { url: seriesUrl });
    }
    const list = listRes.ok ? listRes.value : undefined;
    let raw: SiteChapter[];
    if (list && Array.isArray(list.chapters)) raw = list.chapters;
    else if (Array.isArray(props.allChapters)) {
      raw = props.allChapters as SiteChapter[];
    } else if (!listRes.ok) {
      throw listRes.error;
    } else {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Bright Novels returned no chapter list.',
        url: listUrl,
      });
    }
    const unlockedIds =
      list && Array.isArray(list.unlockedChapterIds)
        ? list.unlockedChapterIds
        : Array.isArray(props.unlockedChapterIds)
          ? (props.unlockedChapterIds as (number | string)[])
          : [];
    const unlockedSet = new Set(unlockedIds.map(String));
    const hideLocked = Boolean(storage.get('hideLocked'));
    const chapters: Plugin.ChapterItem[] = [];
    for (const c of raw) {
      const isPremium =
        c.is_premium !== undefined ? Boolean(c.is_premium) : (c.price || 0) > 0;
      const locked =
        isPremium && (c.id === undefined || !unlockedSet.has(String(c.id)));
      if (locked && hideLocked) continue;
      chapters.push({
        name:
          (locked ? '🔒 ' : '') +
          (clean(c.name) || clean(c.title) || 'Chapter ' + c.number),
        path: path + '/' + (c.slug ?? c.number),
        chapterNumber: c.number,
        releaseTime:
          (c.index_at || c.created_at || '').slice(0, 10) || undefined,
      });
    }
    chapters.sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));

    const novel: Plugin.SourceNovel = {
      path,
      name: clean(series.title),
      chapters,
    };
    const cover = coverUrl(series);
    if (cover) novel.cover = cover;
    if (series.description) {
      const summary = htmlToText(series.description);
      if (summary) novel.summary = summary;
    }
    if (series.user?.name) novel.author = clean(series.user.name);
    const status = mapStatus(series.story_state);
    if (status) novel.status = status;
    if (Array.isArray(series.genres) && series.genres.length) {
      const genres = series.genres
        .map(g => clean(g?.name))
        .filter(Boolean)
        .join(', ');
      if (genres) novel.genres = genres;
    }
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = SITE + chapterPath.replace(/^\/+/, '');
    const props = await this.pageProps(
      url,
      'Chapter/Show',
      ['chapter', 'isUnlocked'],
      PluginError.ChapterNotFound,
    );
    if (!props.chapter || typeof props.chapter !== 'object') {
      throw createPluginError(PluginError.ChapterNotFound, { url });
    }
    const chapter = props.chapter as {
      content?: string;
      is_premium?: boolean;
    };
    if (
      props.isUnlocked === false ||
      (!chapter.content && chapter.is_premium)
    ) {
      throw createPluginError(PluginError.AuthRequired, {
        message:
          'This chapter is locked on Bright Novels. Unlock it on the site to read it.',
        url,
      });
    }
    if (!chapter.content || !hasReadableContent(chapter.content)) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return chapter.content;
  }

  resolveUrl = (path: string): string => SITE + path.replace(/^\/+/, '');
}

export default new BrightNovelsPlugin();
