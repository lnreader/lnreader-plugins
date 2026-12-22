import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  CheckResponseOptions,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { load as parseHTML } from 'cheerio';

/**
 * novellunar.com is a Next.js app behind a Cloudflare check (pass it once in
 * WebView). Lists (`/ranking`, `/latest`, `/new`, `/completed`, and
 * `/<genre>-online-novel`) support `?page=<n>` pagination. Search uses
 * `/api/novels/search?q=<term>`. Novel metadata comes from the novel page's
 * server-component stream (`"novel":{...}`, with `<meta>` fallbacks) and
 * chapters load in parallel from `/api/novels/chapters`. Chapter text comes
 * from the chapter page's server-component stream (`"content"` inline, or a
 * `$<id>` reference to a text row).
 */
const SITE = 'https://novellunar.com/';
const IMG = 'https://img.novellunar.com/';
const CHAPTER_PAGE_LIMIT = 10000;
const MAX_CHAPTER_PAGES = 20;

type SearchNovel = {
  slug?: string;
  title?: string;
  coverImage?: string;
};

type SearchResponse = {
  data?: SearchNovel[];
};

type ListedChapter = {
  chapterNumber?: number;
  number?: number;
  title?: string;
  createdAt?: string;
};

type ChaptersResponse = {
  data?: ListedChapter[];
  pagination?: {
    page?: number;
    limit?: number;
    total?: number;
  };
};

type NovelMeta = {
  title?: string;
  coverImage?: string;
  author?: string;
  description?: string;
  genres?: string[];
  category?: string;
  tags?: string[];
  status?: string;
};

const clean = (s: unknown): string =>
  typeof s === 'string' || typeof s === 'number'
    ? String(s).replace(/\s+/g, ' ').trim()
    : '';

const stripSlashes = (p: string): string => p.replace(/^\/+|\/+$/g, '');

const toSiteUrl = (path: string): string => {
  const trimmed = clean(path);
  if (/^https?:/i.test(trimmed)) return trimmed;
  if (/^\/\//.test(trimmed)) return 'https:' + trimmed;
  return SITE + stripSlashes(trimmed);
};

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const slugOf = (path: string): string => {
  const m = path.match(/novel\/([^/]+)/);
  return m ? m[1] : stripSlashes(path);
};

const normalizeSummary = (raw: string): string =>
  raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const mapStatus = (raw: unknown): string | undefined => {
  const status = clean(raw).toLowerCase();
  if (!status) return undefined;
  if (status === 'ongoing') return NovelStatus.Ongoing;
  if (status === 'completed') return NovelStatus.Completed;
  if (status === 'hiatus' || status === 'on hiatus') {
    return NovelStatus.OnHiatus;
  }
  if (status === 'cancelled' || status === 'canceled' || status === 'dropped') {
    return NovelStatus.Cancelled;
  }
  return NovelStatus.Unknown;
};

/** The page's server-component stream, as one string. */
function rscStream(html: string): string {
  const re = /__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      out += JSON.parse('"' + m[1] + '"') as string;
    } catch {
      out += m[1];
    }
  }
  return out;
}

/** A matching JSON object after `"key":{` in the stream, or null. */
function jsonObject(
  stream: string,
  key: string,
  predicate?: (obj: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  const marker = '"' + key + '":{';
  let pos = 0;
  let fallback: Record<string, unknown> | null = null;
  while (pos < stream.length) {
    const start = stream.indexOf(marker, pos);
    if (start === -1) break;
    pos = start + marker.length;
    let j = start + marker.length - 1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (; j < stream.length; j++) {
      const c = stream[j];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === '\\') {
        escaped = true;
        continue;
      }
      if (c === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        j++;
        break;
      }
    }
    if (depth !== 0) continue;
    try {
      const value = JSON.parse(stream.substring(start + marker.length - 1, j));
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const obj = value as Record<string, unknown>;
        if (!predicate || predicate(obj)) return obj;
        if (!fallback) fallback = obj;
      }
    } catch {
      // ignore non-JSON candidate and continue scanning
    }
  }
  return fallback;
}

/** A text row `<id>:T<UTF-8 byte length in hex>,<text>` of the stream. */
function textRow(stream: string, id: string): string | null {
  const m = new RegExp('(?:^|[\\n}\\]"])' + id + ':T([0-9a-fA-F]+),').exec(
    stream,
  );
  if (!m) return null;
  const need = parseInt(m[1], 16);
  const start = m.index + m[0].length;
  let bytes = 0;
  let i = start;
  for (; i < stream.length && bytes < need; i++) {
    const c = stream.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return stream.substring(start, i);
}

function resolveRscString(stream: string, value: unknown): string {
  if (typeof value !== 'string') return '';
  if (value === '$undefined' || /^\$[A-Z]/.test(value)) return '';
  if (/^\$(\w+)$/.test(value)) {
    return textRow(stream, value.slice(1)) || '';
  }
  return value;
}

function chapterText(stream: string): string {
  const ref = stream.match(/"content":"\$(\w+)"/);
  if (ref) {
    const text = textRow(stream, ref[1]);
    if (text) return text;
  }
  const m = stream.match(/"content":"((?:[^"\\]|\\.)*)","contentLength"/);
  if (m) {
    try {
      return JSON.parse('"' + m[1] + '"') as string;
    } catch {
      return '';
    }
  }
  return '';
}

class NovellunarPlugin implements Plugin.PluginBase {
  id = 'novellunar';
  name = 'Novellunar';
  icon = 'src/en/novellunar/icon.png';
  site = SITE;
  version = '1.1.1';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'ranking',
      options: [
        { label: 'Ranking', value: 'ranking' },
        { label: 'Latest', value: 'latest' },
        { label: 'New', value: 'new' },
        { label: 'Completed', value: 'completed' },
      ],
    },
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre (ignores Sort)',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Action', value: 'action-online-novel' },
        { label: 'Adult', value: 'adult-online-novel' },
        { label: 'Adventure', value: 'adventure-online-novel' },
        { label: 'Anime & Comics', value: 'anime-and-comics-online-novel' },
        { label: 'Baby', value: 'baby-online-novel' },
        { label: 'Badboy', value: 'badboy-online-novel' },
        { label: 'Betrayal', value: 'betrayal-online-novel' },
        { label: 'Bully Love', value: 'bully-love-online-novel' },
        { label: 'Chinese', value: 'chinese-online-novel' },
        { label: 'Comedy', value: 'comedy-online-novel' },
        { label: 'Drama', value: 'drama-online-novel' },
        { label: 'Eastern', value: 'eastern-online-novel' },
        { label: 'Ecchi', value: 'ecchi-online-novel' },
        { label: 'Fan Fiction', value: 'fan-fiction-online-novel' },
        { label: 'Fantasy', value: 'fantasy-online-novel' },
        { label: 'Game', value: 'game-online-novel' },
        { label: 'Gender Bender', value: 'gender-bender-online-novel' },
        { label: 'Harem', value: 'harem-online-novel' },
        { label: 'Historical', value: 'historical-online-novel' },
        { label: 'Horror', value: 'horror-online-novel' },
        { label: 'Isekai', value: 'isekai-online-novel' },
        { label: 'Josei', value: 'josei-online-novel' },
        { label: 'Kidnapping', value: 'kidnapping-online-novel' },
        { label: 'LitRPG', value: 'litrpg-online-novel' },
        { label: 'Love Triangle', value: 'love-triangle-online-novel' },
        { label: 'Magic', value: 'magic-online-novel' },
        { label: 'Magical Realism', value: 'magical-realism-online-novel' },
        { label: 'Martial Arts', value: 'martial-arts-online-novel' },
        { label: 'Mature', value: 'mature-online-novel' },
        { label: 'Mecha', value: 'mecha-online-novel' },
        { label: 'Military', value: 'military-online-novel' },
        { label: 'Modern Life', value: 'modern-life-online-novel' },
        { label: 'Mystery', value: 'mystery-online-novel' },
        { label: 'Other', value: 'other-online-novel' },
        { label: 'Possessive', value: 'possessive-online-novel' },
        { label: 'Psychological', value: 'psychological-online-novel' },
        { label: 'Reincarnation', value: 'reincarnation-online-novel' },
        { label: 'Rejected', value: 'rejected-online-novel' },
        { label: 'Romance', value: 'romance-online-novel' },
        { label: 'School Life', value: 'school-life-online-novel' },
        { label: 'Sci-Fi', value: 'sci-fi-online-novel' },
        { label: 'Seinen', value: 'seinen-online-novel' },
        { label: 'Shoujo', value: 'shoujo-online-novel' },
        { label: 'Shoujo Ai', value: 'shoujo-ai-online-novel' },
        { label: 'Shounen', value: 'shounen-online-novel' },
        { label: 'Shounen Ai', value: 'shounen-ai-online-novel' },
        { label: 'Slice of Life', value: 'slice-of-life-online-novel' },
        { label: 'Smut', value: 'smut-online-novel' },
        { label: 'Sports', value: 'sports-online-novel' },
        { label: 'Supernatural', value: 'supernatural-online-novel' },
        { label: 'System', value: 'system-online-novel' },
        { label: 'Teen', value: 'teen-online-novel' },
        { label: 'Thriller', value: 'thriller-online-novel' },
        { label: 'Tragedy', value: 'tragedy-online-novel' },
        { label: 'Transmigration', value: 'transmigration-online-novel' },
        { label: 'Urban', value: 'urban-online-novel' },
        { label: 'Vampire', value: 'vampire-online-novel' },
        { label: 'Video Games', value: 'video-games-online-novel' },
        { label: 'War', value: 'war-online-novel' },
        { label: 'Werewolf', value: 'werewolf-online-novel' },
        { label: 'Wuxia', value: 'wuxia-online-novel' },
        { label: 'Xianxia', value: 'xianxia-online-novel' },
        { label: 'Xuanhuan', value: 'xuanhuan-online-novel' },
        { label: 'Yaoi', value: 'yaoi-online-novel' },
        { label: 'Yuri', value: 'yuri-online-novel' },
      ],
    },
  } satisfies Filters;

  private async fetchText(
    url: string,
    options?: CheckResponseOptions,
  ): Promise<{ text: string; status: number }> {
    // /api/novels/search returns HTTP 401 without a same-origin Referer.
    const r = await fetchApi(url, { headers: { Referer: SITE } });
    checkResponse(r, options);
    const text = await r.text();
    assertNoChallenge(text, url, r.url);
    return { text, status: r.status };
  }

  private async fetchHtml(
    url: string,
    options?: CheckResponseOptions,
  ): Promise<string> {
    return (await this.fetchText(url, options)).text;
  }

  private async fetchJson<T>(
    url: string,
    options?: CheckResponseOptions,
  ): Promise<T> {
    const { text, status } = await this.fetchText(url, options);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, {
        status,
        message: 'Invalid JSON response from Novellunar.',
        url,
      });
    }
  }

  private toPath(href: string | undefined): string | null {
    if (!href) return null;
    const url = toSiteUrl(href);
    if (!url.startsWith(SITE)) return null;
    return stripSlashes(url.slice(SITE.length).replace(/#.*$/, ''));
  }

  private toCover(src: string | undefined, slug: string): string {
    const cleaned = clean(src);
    if (cleaned && !/^data:/i.test(cleaned)) {
      return toSiteUrl(cleaned);
    }
    return IMG + slug + '.webp';
  }

  private cards(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const links = $('main').length
      ? $('main a[href^="/novel/"]')
      : $('a[href^="/novel/"]');
    const novels: Plugin.NovelItem[] = [];
    const seen: Record<string, boolean> = {};
    links.each((_, el) => {
      const a = $(el);
      const path = this.toPath(a.attr('href'));
      if (!path || seen[path] || path.split('/').length !== 2) return;
      const img = a.find('img').first();
      const name = clean(
        img.attr('alt') || a.attr('title') || a.text(),
      ).replace(/\s+Novel$/i, '');
      if (!name) return;
      seen[path] = true;
      const src = img.attr('src') || img.attr('data-src');
      novels.push({
        name,
        path,
        cover: this.toCover(src, slugOf(path)),
      });
    });
    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const segment = showLatestNovels
      ? 'latest'
      : filters?.genre?.value || filters?.sort?.value || 'ranking';
    const url = SITE + segment + (pageNo > 1 ? '?page=' + pageNo : '');
    return this.cards(await this.fetchHtml(url));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const term = clean(searchTerm);
    if (!term) return [];
    const url = SITE + 'api/novels/search?q=' + encodeURIComponent(term);
    const payload = await this.fetchJson<SearchResponse>(url);
    if (!Array.isArray(payload.data)) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: "Novellunar's search API returned an unexpected payload.",
        url,
      });
    }
    const found: Plugin.NovelItem[] = [];
    const seen: Record<string, boolean> = {};
    for (const n of payload.data) {
      if (!n) continue;
      const slug = stripSlashes(clean(n.slug));
      const name = clean(n.title);
      if (!slug || !name) continue;
      const path = 'novel/' + slug;
      if (seen[path]) continue;
      seen[path] = true;
      found.push({
        name,
        path,
        cover: this.toCover(n.coverImage, slug),
      });
    }
    return found;
  }

  private async fetchChapters(slug: string): Promise<Plugin.ChapterItem[]> {
    const byNumber: Record<number, Plugin.ChapterItem> = {};
    for (let page = 1; page <= MAX_CHAPTER_PAGES; page++) {
      const url =
        SITE +
        'api/novels/chapters?novelSlug=' +
        encodeURIComponent(slug) +
        '&page=' +
        page +
        '&limit=' +
        CHAPTER_PAGE_LIMIT +
        '&sort=asc';
      const payload = await this.fetchJson<ChaptersResponse>(url, {
        notFoundCode: PluginError.NovelNotFound,
      });
      if (!payload || !Array.isArray(payload.data)) {
        throw createPluginError(PluginError.InvalidResponse, {
          message: "Novellunar's chapters API returned an unexpected payload.",
          url,
        });
      }
      const prevCount = Object.keys(byNumber).length;
      for (const c of payload.data) {
        if (!c) continue;
        const n = c.chapterNumber ?? c.number;
        if (n === undefined || n === null) continue;
        byNumber[n] = {
          name: clean(c.title) || 'Chapter ' + n,
          path: 'novel/' + slug + '/chapter/' + n,
          chapterNumber: n,
          releaseTime: c.createdAt ? c.createdAt.slice(0, 10) : undefined,
        };
      }
      const nextCount = Object.keys(byNumber).length;
      const reportedLimit = payload.pagination?.limit;
      const pageSize =
        typeof reportedLimit === 'number' && reportedLimit > 0
          ? Math.min(CHAPTER_PAGE_LIMIT, reportedLimit)
          : CHAPTER_PAGE_LIMIT;
      if (
        payload.data.length === 0 ||
        nextCount === prevCount ||
        payload.data.length < pageSize
      ) {
        break;
      }
    }
    return Object.keys(byNumber)
      .map(k => byNumber[Number(k)])
      .sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const cleanPath = stripSlashes(novelPath);
    const slug = slugOf(cleanPath);
    const novelUrl = toSiteUrl(cleanPath);
    const [html, chapters] = await Promise.all([
      this.fetchHtml(novelUrl, { notFoundCode: PluginError.NovelNotFound }),
      this.fetchChapters(slug),
    ]);
    const $ = parseHTML(html);
    const stream = rscStream(html);
    const meta = jsonObject(
      stream,
      'novel',
      obj =>
        Boolean(clean(resolveRscString(stream, obj.title))) &&
        ['description', 'author', 'status', 'genres', 'category'].some(k =>
          Boolean(obj[k]),
        ),
    ) as NovelMeta | null;

    const metaTitle = clean(resolveRscString(stream, meta?.title));
    const name =
      metaTitle ||
      clean(
        $('meta[property="og:title"]').attr('content') ||
          $('h1').first().text(),
      ).replace(/\s+Novel$/i, '');
    if (!name) {
      throw createPluginError(PluginError.NovelNotFound, { url: novelUrl });
    }

    const metaCover = clean(resolveRscString(stream, meta?.coverImage));
    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name,
      cover: this.toCover(
        metaCover && !/^data:/i.test(metaCover)
          ? metaCover
          : $('meta[property="og:image"]').attr('content'),
        slug,
      ),
      chapters,
    };

    const author = clean(resolveRscString(stream, meta?.author));
    if (author) novel.author = author;

    const status = mapStatus(resolveRscString(stream, meta?.status));
    if (status) novel.status = status;

    const category = resolveRscString(stream, meta?.category);
    const rawGenres =
      Array.isArray(meta?.genres) && meta.genres.length > 0
        ? meta.genres
        : [
            ...(category ? [category] : []),
            ...(Array.isArray(meta?.tags) ? meta.tags : []),
          ];
    const genreSeen: Record<string, boolean> = {};
    const genres: string[] = [];
    for (const g of rawGenres) {
      const label = clean(resolveRscString(stream, g));
      const key = label.toLowerCase();
      if (!label || genreSeen[key]) continue;
      genreSeen[key] = true;
      genres.push(label);
    }
    if (genres.length > 0) novel.genres = genres.join(', ');

    const metaSummary = normalizeSummary(
      resolveRscString(stream, meta?.description),
    );
    const summary =
      metaSummary ||
      clean($('meta[name="description"]').attr('content')).replace(
        /^Read\s+'.*?'\s+Novel Online for Free[,.]?\s*/i,
        '',
      );
    if (summary) novel.summary = summary;

    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const cleanPath = stripSlashes(chapterPath);
    const url = toSiteUrl(cleanPath);
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const text = chapterText(rscStream(html)).replace(/\r\n?/g, '\n');
    let paragraphs = text.split(/\n{2,}/);
    if (paragraphs.length < 2) paragraphs = text.split(/\n/);
    const htmlContent = paragraphs
      .map(clean)
      .filter(p => p.length)
      .map(p => '<p>' + escapeHtml(p) + '</p>')
      .join('\n');
    if (!htmlContent) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return htmlContent;
  }

  resolveUrl = (path: string): string => toSiteUrl(path);
}

export default new NovellunarPlugin();
