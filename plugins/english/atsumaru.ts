import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { storage } from '@libs/storage';

// Atsumaru — https://atsu.moe
// A manga/novel platform; this plugin covers its novel catalog
// (2,669 titles). The catalog/search runs on a public Typesense
// collection; series details, chapter lists and chapter text come
// from the site's JSON API:
//   GET /collections/manga/documents/search?...&filter_by=medium:=Novel
//   GET /api/manga/page?id=<id>              details + scanlation groups
//   GET /api/manga/allChapters?mangaId=<id>  chapters across all groups
//   GET /api/read/novelChapter?mangaId=<id>&chapterId=<id>  text
//   GET /api/explore/availableFilters        every genre and tag, with ids
// A novel can be carried by several scanlation groups; parseNovel
// reads one group's set (the largest, so the book is most complete).

const SITE = 'https://atsu.moe';
const CDN = 'https://cdn.atsu.moe/static/';
const QUERY_BY = 'title,englishTitle,otherNames,authors,acronyms';
const FILTER = 'medium:=Novel && hidden:!=true';
const PER_PAGE = 24;

/**
 * Upper bound on a response this plugin will parse. The chapter-list
 * payload is the big one (a 6,400-chapter novel across two groups is
 * ~1.2 MB); anything far above legitimate responses is a broken or
 * hostile payload, and parsing it would bill the reader's phone.
 */
const MAX_RESPONSE_CHARS = 8000000;

/**
 * Error with the HTTP status attached. Tooling (e.g. the repo's live
 * check) reads `error.status` to tell a site block or outage (403/503)
 * apart from a plugin bug, so always throw fetch failures this way.
 */
function httpError(message: string, status: number): Error {
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  return err;
}

async function fetchJson(url: string, what: string): Promise<unknown> {
  const res = await fetchApi(url);
  if (!res.ok) {
    throw httpError(`${what}: HTTP ${res.status}`, res.status);
  }
  const text = await res.text();
  if (text.length > MAX_RESPONSE_CHARS) {
    throw new Error(`${what}: response too large (${text.length} chars)`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${what}: response was not valid JSON`);
  }
  if (!data || typeof data !== 'object') {
    throw new Error(`${what}: response had an unexpected shape`);
  }
  return data;
}

function searchUrl(
  query: string,
  sortBy: string,
  pageNo: number,
  filterBy = FILTER,
): string {
  return (
    `${SITE}/collections/manga/documents/search` +
    `?q=${encodeURIComponent(query)}` +
    `&query_by=${encodeURIComponent(QUERY_BY)}` +
    `&page=${pageNo}&per_page=${PER_PAGE}` +
    `&filter_by=${encodeURIComponent(filterBy)}` +
    `&sort_by=${encodeURIComponent(sortBy)}`
  );
}

// Some apps list filters by key, so the letters keep them in a useful order.
const FILTERS = {
  a_sort: {
    label: 'Sort by',
    type: FilterTypes.Picker,
    value: 'views:desc',
    options: [
      { label: 'Most popular', value: 'views:desc' },
      { label: 'Highest rated', value: 'mbRating:desc' },
      { label: 'Recently added', value: 'dateAdded:desc' },
      { label: 'Newest release', value: 'released:desc' },
      { label: 'Oldest release', value: 'released:asc' },
      { label: 'Most chapters', value: 'chapterCount:desc' },
      { label: 'Fewest chapters', value: 'chapterCount:asc' },
      { label: 'Title A–Z', value: 'title:asc' },
      { label: 'Title Z–A', value: 'title:desc' },
    ],
  },
  b_status: {
    label: 'Status',
    type: FilterTypes.CheckboxGroup,
    value: [],
    options: [
      { label: 'Ongoing', value: 'Ongoing' },
      { label: 'Completed', value: 'Completed' },
      { label: 'Hiatus', value: 'Hiatus' },
      { label: 'Canceled', value: 'Canceled' },
    ],
  },
  c_genres: {
    label: 'Genres',
    type: FilterTypes.ExcludableCheckboxGroup,
    value: { include: [], exclude: [] },
    options: [
      { label: 'Action', value: '39' },
      { label: 'Adult', value: '46' },
      { label: 'Adventure', value: '37' },
      { label: 'Boys Love', value: '180' },
      { label: 'Comedy', value: '6' },
      { label: 'Drama', value: '31' },
      { label: 'Fantasy', value: '36' },
      { label: 'Girls Love', value: '4' },
      { label: 'Hentai', value: '10' },
      { label: 'Historical', value: '45' },
      { label: 'Horror', value: '44' },
      { label: 'Martial Arts', value: '29' },
      { label: 'Mystery', value: '32' },
      { label: 'Psychological', value: '18' },
      { label: 'Romance', value: '9' },
      { label: 'Sci-Fi', value: '1' },
      { label: 'Slice of Life', value: '7' },
      { label: 'Smut', value: '41' },
      { label: 'Supernatural', value: '22' },
      { label: 'Thriller', value: '19' },
      { label: 'Tragedy', value: '5' },
    ],
  },
  d_tags: {
    label: 'Tags',
    type: FilterTypes.MultiText,
    value: [],
    autocomplete: true,
  },
  e_excludeTags: {
    label: 'Exclude tags',
    type: FilterTypes.MultiText,
    value: [],
    autocomplete: true,
  },
  f_author: {
    label: 'Author',
    type: FilterTypes.TextInput,
    value: '',
    autocomplete: true,
  },
  g_type: {
    label: 'Type',
    type: FilterTypes.CheckboxGroup,
    value: [],
    options: [
      { label: 'Manga', value: 'Manga' },
      { label: 'Manhwa', value: 'Manhwa' },
      { label: 'Manhua', value: 'Manhua' },
      { label: 'OEL', value: 'OEL' },
      { label: 'Other', value: 'Other' },
    ],
  },
  h_official: {
    label: 'Official translations only',
    type: FilterTypes.Switch,
    value: false,
  },
  i_adult: {
    label: 'Adult books',
    type: FilterTypes.Picker,
    value: '',
    options: [
      { label: 'Show', value: '' },
      { label: 'Hide', value: 'hide' },
      { label: 'Only adult', value: 'only' },
    ],
  },
  j_minChapters: {
    label: 'Minimum chapters',
    type: FilterTypes.TextInput,
    value: '',
  },
  k_maxChapters: {
    label: 'Maximum chapters',
    type: FilterTypes.TextInput,
    value: '',
  },
  l_yearFrom: {
    label: 'Released from (year)',
    type: FilterTypes.TextInput,
    value: '',
  },
  m_yearTo: {
    label: 'Released until (year)',
    type: FilterTypes.TextInput,
    value: '',
  },
} satisfies Filters;

type FilterValues = Plugin.PopularNovelsOptions<typeof FILTERS>['filters'];

/**
 * Tags the site leaves out of its own filter menu (sexual content about
 * minors). They can be excluded here, but not searched for.
 */
const EXCLUDE_ONLY_TAGS = new Set(
  (
    '28 35 1682 2692 2708 2890 3086 3255 3400 3992 4006 5178 5534 6205 ' +
    '6608 6711'
  ).split(' '),
);

type Tag = { id: string; name: string; count: number };
let tagList: Promise<Tag[]> | undefined;

/** GET /api/explore/availableFilters — about 6,000 tags, loaded once. */
function loadTags(): Promise<Tag[]> {
  if (!tagList) {
    tagList = fetchJson(
      `${SITE}/api/explore/availableFilters`,
      'Failed to load tags',
    ).then(data => {
      const tags = (
        data as {
          tags?: {
            id?: string;
            name?: string;
            safeCount?: number;
            adultCount?: number;
          }[];
        }
      ).tags;
      if (!Array.isArray(tags)) {
        throw new Error('Tag list response had an unexpected shape');
      }
      const out: Tag[] = [];
      for (const t of tags) {
        if (!t || typeof t.id !== 'string' || typeof t.name !== 'string') {
          continue;
        }
        out.push({
          id: t.id,
          name: t.name,
          count: (t.safeCount || 0) + (t.adultCount || 0),
        });
      }
      return out;
    });
    // A failed load must not stick: the next attempt tries again.
    tagList.catch(() => {
      tagList = undefined;
    });
  }
  return tagList;
}

/** The ids for tag names, whatever their capitals. */
async function tagIds(names: string[], excluding: boolean): Promise<string[]> {
  const wanted = names.map(n => n.trim()).filter(Boolean);
  if (!wanted.length) return [];
  const tags = await loadTags();
  return wanted.map(name => {
    const tag = tags.find(t => t.name.toLowerCase() === name.toLowerCase());
    if (!tag || (!excluding && EXCLUDE_ONLY_TAGS.has(tag.id))) {
      throw new Error(`Atsumaru has no tag called “${name}”`);
    }
    return tag.id;
  });
}

/** A value for filter_by. Backticks keep its commas and symbols literal. */
function quoted(value: string): string {
  return '`' + value.replace(/`/g, '') + '`';
}

function wholeNumber(text: string, what: string): number | undefined {
  const trimmed = (text || '').trim();
  if (!trimmed) return undefined;
  if (!/^\d{1,6}$/.test(trimmed)) {
    throw new Error(`${what} has to be a whole number`);
  }
  return Number(trimmed);
}

/** The Typesense filter_by for what was chosen. */
async function filterQuery(filters: FilterValues): Promise<string> {
  const parts = [FILTER];
  const anyOf = (field: string, values: string[]) => {
    if (values.length) {
      parts.push(`${field}:=[${values.map(quoted).join(',')}]`);
    }
  };
  const range = (field: string, min?: number, max?: number) => {
    if (min !== undefined) parts.push(`${field}:>=${min}`);
    if (max !== undefined) parts.push(`${field}:<=${max}`);
  };

  anyOf('status', filters.b_status.value);
  anyOf('type', filters.g_type.value);
  // A book has to have every genre and tag that was asked for.
  for (const id of filters.c_genres.value.include || []) {
    parts.push(`genreIds:=${quoted(id)}`);
  }
  for (const id of filters.c_genres.value.exclude || []) {
    parts.push(`genreIds:!=${quoted(id)}`);
  }
  for (const id of await tagIds(filters.d_tags.value, false)) {
    parts.push(`tagIds:=${quoted(id)}`);
  }
  for (const id of await tagIds(filters.e_excludeTags.value, true)) {
    parts.push(`tagIds:!=${quoted(id)}`);
  }
  const author = filters.f_author.value.trim();
  if (author) parts.push(`authors:${quoted(author)}`);
  if (filters.h_official.value) parts.push('officialTranslation:=true');
  if (filters.i_adult.value === 'hide') parts.push('isAdult:!=true');
  if (filters.i_adult.value === 'only') parts.push('isAdult:=true');
  range(
    'chapterCount',
    wholeNumber(filters.j_minChapters.value, 'Minimum chapters'),
    wholeNumber(filters.k_maxChapters.value, 'Maximum chapters'),
  );
  range(
    'year',
    wholeNumber(filters.l_yearFrom.value, 'Released from'),
    wholeNumber(filters.m_yearTo.value, 'Released until'),
  );
  return parts.join(' && ');
}

type SearchHit = {
  document?: {
    id?: string;
    title?: string;
    englishTitle?: string;
    poster?: string;
    authors?: string[];
  };
};

type NovelCard = {
  name: string;
  /** The series id used by the /api endpoints (e.g. "8kL3"). */
  path: string;
  cover?: string;
};

/** One Typesense search response (catalog listing or search results). */
function parseNovelCards(data: unknown): NovelCard[] {
  const res = data as { hits?: SearchHit[] };
  if (!Array.isArray(res.hits)) {
    // An error payload or a changed shape must surface as a failure,
    // not as an empty catalog page.
    throw new Error('Novel list response had an unexpected shape');
  }
  const cards: NovelCard[] = [];
  for (const hit of res.hits) {
    const doc = (hit && hit.document) || {};
    if (typeof doc.id !== 'string' || !doc.id) continue;
    cards.push({
      name: String(doc.title || doc.englishTitle || doc.id),
      path: doc.id,
      cover:
        typeof doc.poster === 'string' && doc.poster
          ? 'https://cdn.atsu.moe' + doc.poster
          : undefined,
    });
  }
  return cards;
}

type NovelDetails = {
  name: string;
  cover?: string;
  summary?: string;
  /** Missing when the site doesn't know them. */
  author?: string;
  artist?: string;
  /** Genres, then tags. Tags marked as spoilers are left out. */
  genres: string[];
  /** As the site shows them, e.g. "2.2M". */
  views?: string;
  /** How long readers take for the whole book, e.g. "266 hours". */
  readTime?: string;
  /** Raw site status, e.g. "Ongoing" / "Completed". */
  statusRaw: string;
  /** Scanlation group ids, in the site's own preference order. */
  scanlatorIds: string[];
};

type PageResponse = {
  mangaPage?: {
    title?: string;
    englishTitle?: string;
    synopsis?: string;
    status?: string;
    authors?: { name?: string; type?: string }[];
    genres?: { name?: string }[];
    tags?: { name?: string; isSpoiler?: boolean }[];
    scanlators?: { id?: string }[];
    poster?: { image?: string };
    views?: string | number;
    /** In seconds. */
    readTime?: { average?: number };
  };
};

function duration(seconds: unknown): string | undefined {
  if (typeof seconds !== 'number' || !(seconds >= 60)) return undefined;
  const hours = seconds / 3600;
  const count = Math.round(hours < 1 ? seconds / 60 : hours);
  const unit = hours < 1 ? 'minute' : 'hour';
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** GET /api/manga/page — series details. */
function parseNovelDetails(data: unknown): NovelDetails {
  const page = (data as PageResponse).mangaPage;
  if (!page || typeof page !== 'object') {
    throw new Error('Novel response had an unexpected shape');
  }
  const genres: string[] = [];
  if (Array.isArray(page.genres)) {
    for (const g of page.genres) {
      if (g && typeof g.name === 'string' && g.name) genres.push(g.name);
    }
  }
  if (Array.isArray(page.tags)) {
    for (const t of page.tags) {
      if (!t || typeof t.name !== 'string' || !t.name || t.isSpoiler) continue;
      if (genres.indexOf(t.name) < 0) genres.push(t.name);
    }
  }
  const authors: string[] = [];
  const artists: string[] = [];
  if (Array.isArray(page.authors)) {
    for (const a of page.authors) {
      if (!a || typeof a.name !== 'string' || !a.name) continue;
      const list = a.type === 'Artist' ? artists : authors;
      if (list.indexOf(a.name) < 0) list.push(a.name);
    }
  }
  const scanlatorIds: string[] = [];
  if (Array.isArray(page.scanlators)) {
    for (const s of page.scanlators) {
      if (s && typeof s.id === 'string' && s.id) scanlatorIds.push(s.id);
    }
  }
  const poster = page.poster || {};
  return {
    name: String(page.title || page.englishTitle || ''),
    cover:
      typeof poster.image === 'string' && poster.image
        ? CDN + poster.image
        : undefined,
    summary:
      typeof page.synopsis === 'string' && page.synopsis
        ? page.synopsis
        : undefined,
    author: authors.length ? authors.join(', ') : undefined,
    artist: artists.length ? artists.join(', ') : undefined,
    genres,
    views: page.views ? String(page.views) : undefined,
    readTime: duration(page.readTime && page.readTime.average),
    statusRaw: typeof page.status === 'string' ? page.status : '',
    scanlatorIds,
  };
}

type ChapterEntry = {
  id: string;
  scanId: string;
  number: number;
  title: string;
  /** When the group uploaded it, as an ISO date. */
  uploaded?: string;
};

type ChaptersResponse = {
  chapters?: {
    id?: string;
    scanlationMangaId?: string;
    number?: number | string;
    title?: string;
    /** Milliseconds since 1970. */
    createdAt?: number;
  }[];
};

/** GET /api/manga/allChapters — raw entries across all groups. */
function parseAllChapters(data: unknown): ChapterEntry[] {
  const res = data as ChaptersResponse;
  if (!Array.isArray(res.chapters)) {
    throw new Error('Chapter list response had an unexpected shape');
  }
  const entries: ChapterEntry[] = [];
  for (const c of res.chapters) {
    if (!c || typeof c.id !== 'string' || !c.id) continue;
    const num =
      typeof c.number === 'number' ? c.number : parseFloat(String(c.number));
    if (!isFinite(num)) continue;
    entries.push({
      id: c.id,
      scanId:
        typeof c.scanlationMangaId === 'string' ? c.scanlationMangaId : '',
      number: num,
      title: String(c.title || 'Chapter ' + num),
      uploaded:
        typeof c.createdAt === 'number' && c.createdAt > 0
          ? new Date(c.createdAt).toISOString()
          : undefined,
    });
  }
  return entries;
}

/**
 * Reduce the all-groups chapter dump to ONE group's set: the group with
 * the most chapters (ties broken by the site's own group order), sorted
 * ascending by chapter number, duplicates by number dropped.
 */
function chooseChapterSet(
  entries: ChapterEntry[],
  preferredOrder: string[],
): ChapterEntry[] {
  const byGroup = new Map<string, ChapterEntry[]>();
  for (const e of entries) {
    const list = byGroup.get(e.scanId);
    if (list) list.push(e);
    else byGroup.set(e.scanId, [e]);
  }
  let best: ChapterEntry[] = [];
  let bestRank = Infinity;
  byGroup.forEach((list, scanId) => {
    const idx = preferredOrder.indexOf(scanId);
    const rank = idx < 0 ? preferredOrder.length : idx;
    if (
      list.length > best.length ||
      (list.length === best.length && rank < bestRank)
    ) {
      best = list;
      bestRank = rank;
    }
  });
  const sorted = best.slice().sort((a, b) => a.number - b.number);
  const seen = new Set<number>();
  const out: ChapterEntry[] = [];
  for (const e of sorted) {
    if (seen.has(e.number)) continue;
    seen.add(e.number);
    out.push(e);
  }
  return out;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Chapter body from GET /api/read/novelChapter: the text arrives as an
 * array of plain-text paragraphs, wrapped into <p> HTML (escaped — the
 * paragraphs are raw text, not HTML).
 */
function parseChapterBody(data: unknown): string {
  const res = data as { readNovelChapter?: { paragraphs?: string[] } };
  const rc = res.readNovelChapter;
  if (!rc || !Array.isArray(rc.paragraphs)) {
    throw new Error('Chapter response had an unexpected shape');
  }
  const parts: string[] = [];
  for (const p of rc.paragraphs) {
    if (typeof p !== 'string') continue;
    const trimmed = p.trim();
    if (trimmed) parts.push('<p>' + escapeHtml(trimmed) + '</p>');
  }
  return parts.join('\n');
}

class Atsumaru implements Plugin.PluginBase {
  id = 'atsumaru';
  name = 'Atsumaru';
  icon = 'src/en/atsumaru/icon.png';
  site = 'https://atsu.moe';
  version = '1.2.0';
  filters = FILTERS;
  pluginSettings = {
    showViews: {
      label: 'Show views',
      type: 'Switch',
      value: true,
    },
    showReadTime: {
      label: 'Show expected read time',
      type: 'Switch',
      value: true,
    },
  };

  /** Some apps change the setting itself, others only store what was chosen. */
  private isOn(key: 'showViews' | 'showReadTime'): boolean {
    const stored = storage.get(key);
    return typeof stored === 'boolean'
      ? stored
      : !!this.pluginSettings[key].value;
  }

  async popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof FILTERS>,
  ): Promise<Plugin.NovelItem[]> {
    const filters = options && options.filters;
    const sortBy =
      options && options.showLatestNovels
        ? 'dateAdded:desc'
        : (filters && filters.a_sort.value) || 'views:desc';
    const data = await fetchJson(
      searchUrl(
        '*',
        sortBy,
        pageNo,
        filters ? await filterQuery(filters) : FILTER,
      ),
      'Failed to load popular novels',
    );
    return parseNovelCards(data);
  }

  async getFilterSuggestions(
    filterKey: string,
    query: string,
  ): Promise<{ label: string; value: string }[]> {
    const typed = query.trim().toLowerCase();
    if (!typed) return [];
    let names: string[] = [];
    if (filterKey === 'f_author') {
      const data = (await fetchJson(
        `${SITE}/collections/manga/documents/search` +
          `?q=${encodeURIComponent(typed)}&query_by=authors&per_page=50` +
          `&filter_by=${encodeURIComponent(FILTER)}&include_fields=authors`,
        'Failed to load authors',
      )) as { hits?: SearchHit[] };
      for (const hit of data.hits || []) {
        for (const name of (hit.document && hit.document.authors) || []) {
          // A book lists its artists too; only offer names that match.
          if (name.toLowerCase().indexOf(typed) >= 0) names.push(name);
        }
      }
    } else if (filterKey === 'd_tags' || filterKey === 'e_excludeTags') {
      const starts = (t: Tag) =>
        t.name.toLowerCase().indexOf(typed) === 0 ? 0 : 1;
      names = (await loadTags())
        .filter(
          t =>
            t.name.toLowerCase().indexOf(typed) >= 0 &&
            (filterKey === 'e_excludeTags' || !EXCLUDE_ONLY_TAGS.has(t.id)),
        )
        .sort((a, b) => starts(a) - starts(b) || b.count - a.count)
        .map(t => t.name);
    }
    return Array.from(new Set(names))
      .slice(0, 20)
      .map(name => ({ label: name, value: name }));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const id = novelPath.replace(/^\/+|\/+$/g, '');
    const details = parseNovelDetails(
      await fetchJson(
        `${SITE}/api/manga/page?id=${encodeURIComponent(id)}`,
        'Failed to load novel',
      ),
    );
    if (!details.name) {
      throw new Error('Could not load the novel ' + novelPath);
    }
    const all = parseAllChapters(
      await fetchJson(
        `${SITE}/api/manga/allChapters?mangaId=${encodeURIComponent(id)}`,
        'Failed to load chapter list',
      ),
    );
    const set = chooseChapterSet(all, details.scanlatorIds);
    const chapters: Plugin.ChapterItem[] = set.map(e => ({
      name: e.title,
      path: `${id}/${e.id}`,
      chapterNumber: e.number,
      releaseTime: e.uploaded,
    }));
    const raw = details.statusRaw.toLowerCase();
    const status =
      details.statusRaw === 'Completed'
        ? NovelStatus.Completed
        : details.statusRaw === 'Ongoing'
          ? NovelStatus.Ongoing
          : raw.indexOf('hiatus') >= 0
            ? NovelStatus.OnHiatus
            : raw.indexOf('cancel') >= 0
              ? NovelStatus.Cancelled
              : NovelStatus.Unknown;
    const stats: string[] = [];
    if (details.views && this.isOn('showViews')) {
      stats.push(`Views: ${details.views}`);
    }
    if (details.readTime && this.isOn('showReadTime')) {
      stats.push(`Expected read time: ${details.readTime}`);
    }
    const summary = [details.summary, stats.join('\n')]
      .filter(Boolean)
      .join('\n\n');
    return {
      path: novelPath,
      name: details.name,
      cover: details.cover,
      summary: summary || undefined,
      author: details.author,
      artist: details.artist,
      genres: details.genres.length ? details.genres.join(', ') : undefined,
      status,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const parts = chapterPath.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2) {
      throw new Error('Unexpected chapter path: ' + chapterPath);
    }
    const url =
      `${SITE}/api/read/novelChapter?mangaId=${encodeURIComponent(parts[0])}` +
      `&chapterId=${encodeURIComponent(parts[1])}`;
    const content = parseChapterBody(
      await fetchJson(url, 'Failed to load chapter'),
    );
    if (!content) {
      throw new Error('Chapter content not found');
    }
    return content;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const data = await fetchJson(
      searchUrl(searchTerm, 'views:desc', pageNo),
      'Failed to search novels',
    );
    return parseNovelCards(data);
  }

  resolveUrl = (path: string) => {
    if (/^https?:\/\//i.test(path)) return path;
    if (path.indexOf('//') === 0) return 'https:' + path;
    // Books are at /novel/<book>, chapters at /novel/<book>/<chapter>.
    return `${this.site}/novel/${path}`;
  };
}

export default new Atsumaru();
