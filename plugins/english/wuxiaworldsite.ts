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
import { load as parseHTML } from 'cheerio';

/**
 * wuxiaworld.site was rebuilt as a Next.js app; the Madara pages the old
 * generated plugin read are gone (HTTP 404). The new pages carry their data in
 * the React Server Components stream (`self.__next_f.push([1,"..."])` script
 * chunks), read here as JSON:
 *
 * - lists: `/novels-list?sortBy=&sortOrder=&status=&genre=&type=&origin=&search=&page=`
 *   -> `"novels":[{slug,title,coverImage}]`, 20 per page, `"totalPages"`;
 *   list filters take comma-separated values
 * - latest: `/latest-updates?page=` -> `"updates":[{novel:{slug,title,coverImage}}]`
 * - novel: `/novel/<slug>` -> h1 title, status badge, author and genre links,
 *   the synopsis as the first `"description"` in the stream
 * - chapters: `/novel/<slug>/chapters?page=` -> `"chapters":[{slug,chapterNumber,
 *   title,createdAt}]`, 50 per page, `"totalPages"`
 * - chapter: `/novel/<slug>/<chapter slug>` -> `div.content-rendered`
 *
 * Covers are on cdn.wuxiaworld.site (some 1.5 MB); the site's own image
 * resizer (`/_next/image`, w=384) serves the same picture at about 50 KB.
 * Paths: `novel/<slug>` and `novel/<slug>/<chapter slug>`; leading and
 * trailing slashes (the Madara paths of 2.x) are accepted.
 */
const SITE = 'https://wuxiaworld.site/';
const PARALLEL = 4;
/** Upper bound on chapter-list pages (the largest novel seen needs far fewer). */
const MAX_LIST_PAGES = 1000;

type ListedNovel = { slug?: string; title?: string; coverImage?: string };
type ListedChapter = {
  slug?: string;
  chapterNumber?: number;
  title?: string;
  createdAt?: string;
};

const clean = (s: unknown): string =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const trimPath = (p: string): string =>
  String(p || '')
    .replace(/^https?:\/\/(?:www\.)?wuxiaworld\.site\//i, '')
    .replace(/^\/+|\/+$/g, '');

const coverUrl = (url: string | undefined): string | undefined =>
  url
    ? SITE + '_next/image?url=' + encodeURIComponent(url) + '&w=384&q=75'
    : undefined;

/** The page's server-component stream, as one string. */
function flight(html: string): string {
  let out = '';
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out += JSON.parse(m[1]) as string;
  return out;
}

/**
 * The JSON value after the first `"key":` in the stream (an array, object,
 * string or number), or undefined.
 */
function valueOf(stream: string, key: string): unknown {
  const tag = '"' + key + '":';
  let i = stream.indexOf(tag);
  if (i < 0) return undefined;
  i += tag.length;
  const open = stream[i];
  if (open !== '[' && open !== '{') {
    const m = stream
      .slice(i)
      .match(/^("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|null)/);
    return m ? JSON.parse(m[1]) : undefined;
  }
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inString = false;
  for (let j = i; j < stream.length; j++) {
    const c = stream[j];
    if (inString) {
      if (c === '\\') j++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) {
      return JSON.parse(stream.slice(i, j + 1));
    }
  }
  return undefined;
}

/**
 * A string value of the stream. Strings starting with "$" are encoded: "$$..."
 * is a literal "$...", and "$<id>" a long string sent as its own text row
 * ("\n<id>:T<UTF-8 byte length in hex>,<text>"). Any other "$" reference is
 * not text: undefined.
 */
function streamText(stream: string, v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  if (v[0] !== '$') return v;
  if (v[1] === '$') return v.slice(1);
  const m = v.match(/^\$([0-9a-f]+)$/);
  if (!m) return undefined;
  const row = '\n' + m[1] + ':T';
  const i = stream.indexOf(row);
  if (i < 0) return undefined;
  const head = stream.slice(i + row.length).match(/^([0-9a-f]+),/);
  if (!head) return undefined;
  let bytes = parseInt(head[1], 16);
  const start = i + row.length + head[0].length;
  let k = start;
  while (bytes > 0 && k < stream.length) {
    const c = stream.charCodeAt(k);
    const surrogate = c >= 0xd800 && c < 0xdc00;
    bytes -= c < 0x80 ? 1 : c < 0x800 ? 2 : surrogate ? 4 : 3;
    k += surrogate ? 2 : 1;
  }
  return stream.slice(start, k);
}

const listed = (n: ListedNovel): Plugin.NovelItem => ({
  name: clean(n.title),
  path: 'novel/' + n.slug,
  cover: coverUrl(n.coverImage),
});

const layoutChanged = (what: string, url: string) =>
  createPluginError(PluginError.InvalidResponse, {
    message: `WuxiaWorld.Site's ${what}: its layout changed.`,
    url,
  });

const STATUS: Record<string, string> = {
  ONGOING: NovelStatus.Ongoing,
  COMPLETED: NovelStatus.Completed,
  HIATUS: NovelStatus.OnHiatus,
  CANCELLED: NovelStatus.Cancelled,
};

const options = (pairs: [string, string][]) =>
  pairs.map(([value, label]) => ({ label, value }));

class WuxiaWorldSitePlugin implements Plugin.PluginBase {
  id = 'wuxiaworld.site';
  name = 'WuxiaWorld.Site';
  icon = 'src/en/wuxiaworld.site/icon.png';
  site = SITE;
  version = '3.0.0';

  // The options the site's own novels-list page offers; every chosen value of
  // one group may match.
  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'rating-desc',
      options: options([
        ['rating-desc', 'Highest rated'],
        ['chapterCount-desc', 'Most chapters'],
        ['createdAt-desc', 'Newest first'],
        ['createdAt-asc', 'Oldest first'],
        ['title-asc', 'Title A-Z'],
        ['title-desc', 'Title Z-A'],
      ]),
    },
    status: {
      type: FilterTypes.CheckboxGroup,
      label: 'Status',
      value: [],
      options: options([
        ['ONGOING', 'Ongoing'],
        ['COMPLETED', 'Completed'],
        ['HIATUS', 'Hiatus'],
        ['CANCELLED', 'Cancelled'],
      ]),
    },
    type: {
      type: FilterTypes.CheckboxGroup,
      label: 'Type',
      value: [],
      options: options([
        ['WEB_NOVEL', 'Web novel'],
        ['LIGHT_NOVEL', 'Light novel'],
      ]),
    },
    origin: {
      type: FilterTypes.CheckboxGroup,
      label: 'Original language',
      value: [],
      options: options([
        ['CHINESE', 'Chinese'],
        ['KOREAN', 'Korean'],
        ['JAPANESE', 'Japanese'],
        ['ENGLISH', 'English'],
        ['OTHER', 'Other'],
      ]),
    },
    genre: {
      type: FilterTypes.CheckboxGroup,
      label: 'Genres',
      value: [],
      options: options([
        ['action', 'Action'],
        ['adult', 'Adult'],
        ['adventure', 'Adventure'],
        ['comedy', 'Comedy'],
        ['drama-genre', 'Drama'],
        ['ecchi', 'Ecchi'],
        ['fantasy', 'Fantasy'],
        ['gender-bender', 'Gender Bender'],
        ['harems-novel', 'Harem'],
        ['historical', 'Historical'],
        ['horror', 'Horror'],
        ['isekai', 'Isekai'],
        ['josei', 'Josei'],
        ['lgbt', 'LGBT+'],
        ['magical-realism', 'Magical Realism'],
        ['manhwa', 'Manhwa'],
        ['martial-arts-genre', 'Martial Arts'],
        ['mature', 'Mature'],
        ['mecha', 'Mecha'],
        ['mystery', 'Mystery'],
        ['psychological', 'Psychological'],
        ['reincarnation', 'Reincarnation'],
        ['romance', 'Romance'],
        ['school-life', 'School Life'],
        ['sci-fi', 'Sci-fi'],
        ['seinen', 'Seinen'],
        ['shoujo-genre', 'Shoujo'],
        ['shoujo-ai', 'Shoujo Ai'],
        ['shounen', 'Shounen'],
        ['shounen-ai', 'Shounen Ai'],
        ['slice-of-life', 'Slice of Life'],
        ['smut', 'Smut'],
        ['sports', 'Sports'],
        ['supernatural', 'Supernatural'],
        ['teen', 'Teen'],
        ['thriller', 'Thriller'],
        ['tragedy', 'Tragedy'],
        ['video-games', 'Video Games'],
        ['webcomics', 'Webcomics'],
        ['wuxia', 'Wuxia'],
        ['xianxia', 'Xianxia'],
        ['xuanhuan', 'Xuanhuan'],
        ['yaoi', 'Yaoi'],
        ['yuri', 'Yuri'],
      ]),
    },
  } satisfies Filters;

  private async fetchHtml(url: string, notFound?: string): Promise<string> {
    const r = await fetchApi(url, { headers: { Accept: 'text/html' } });
    if (r.status === 404 && notFound) {
      throw createPluginError(PluginError.NotFound, {
        status: 404,
        message: notFound,
        url,
      });
    }
    checkResponse(r);
    const html = await r.text();
    assertNoChallenge(html, url, r.url);
    return html;
  }

  private async novelsList(
    query: string[],
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) query.push('page=' + pageNo);
    const url =
      SITE + 'novels-list' + (query.length ? '?' + query.join('&') : '');
    const stream = flight(await this.fetchHtml(url));
    const novels = valueOf(stream, 'novels');
    if (!Array.isArray(novels)) {
      throw layoutChanged('novel list has no "novels" data', url);
    }
    const total = valueOf(stream, 'totalPages');
    if (typeof total === 'number' && pageNo > total) return [];
    return (novels as ListedNovel[]).filter(n => n && n.slug).map(listed);
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    if (showLatestNovels) {
      const url =
        SITE + 'latest-updates' + (pageNo > 1 ? '?page=' + pageNo : '');
      const stream = flight(await this.fetchHtml(url));
      const updates = valueOf(stream, 'updates');
      if (!Array.isArray(updates)) {
        throw layoutChanged('latest updates have no "updates" data', url);
      }
      const total = valueOf(stream, 'totalPages');
      if (typeof total === 'number' && pageNo > total) return [];
      const seen: Record<string, boolean> = {};
      return (updates as { novel?: ListedNovel }[])
        .map(u => u && u.novel)
        .filter((n): n is ListedNovel => {
          if (!n || !n.slug || seen[n.slug]) return false;
          seen[n.slug] = true;
          return true;
        })
        .map(listed);
    }
    const [sortBy, sortOrder] = String(
      filters?.sort?.value || 'rating-desc',
    ).split('-');
    const query = [
      'sortBy=' + encodeURIComponent(sortBy),
      'sortOrder=' + encodeURIComponent(sortOrder || 'desc'),
    ];
    for (const key of ['status', 'type', 'origin', 'genre'] as const) {
      const values = filters?.[key]?.value || [];
      if (values.length) {
        query.push(key + '=' + values.map(encodeURIComponent).join(','));
      }
    }
    return this.novelsList(query, pageNo);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.novelsList(
      ['search=' + encodeURIComponent(clean(searchTerm))],
      pageNo,
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = trimPath(novelPath);
    const slug = path.match(/^novel\/([^/?#]+)$/)?.[1];
    if (!slug) {
      throw createPluginError(PluginError.NovelNotFound, {
        message: 'Not a WuxiaWorld.Site novel path: ' + novelPath,
      });
    }
    const url = SITE + path;
    const html = await this.fetchHtml(url, PluginError.NovelNotFound);
    const $ = parseHTML(html);
    const stream = flight(html);
    const name = clean($('h1').first().text());
    if (!name) throw layoutChanged(`page for "${slug}" has no title`, url);

    const description = streamText(stream, valueOf(stream, 'description'));
    const badge = clean(
      $('h1')
        .first()
        .closest('div')
        .parent()
        .find('[data-slot="badge"]')
        .first()
        .text(),
    );
    const authors: string[] = [];
    const genres: string[] = [];
    $('a[href*="/novels-list?author="]').each((_, el) => {
      const t = clean($(el).text());
      if (t && authors.indexOf(t) < 0) authors.push(t);
    });
    $('a[href*="/novels-list?genre="]').each((_, el) => {
      const t = clean($(el).text());
      if (t && genres.indexOf(t) < 0) genres.push(t);
    });

    // Every page of the chapter list, a few at a time.
    const listUrl = (page: number) =>
      SITE + path + '/chapters' + (page > 1 ? '?page=' + page : '');
    const first = flight(await this.fetchHtml(listUrl(1)));
    // A missing or zero count means one page; a huge one is a broken answer.
    const pages = Number(valueOf(first, 'totalPages')) || 1;
    if (!Number.isInteger(pages) || pages < 1 || pages > MAX_LIST_PAGES) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: `WuxiaWorld.Site gave an unusable chapter page count (${pages}).`,
        url: listUrl(1),
      });
    }
    const lists: unknown[] = [valueOf(first, 'chapters')];
    const todo: number[] = [];
    for (let p = 2; p <= pages; p++) todo.push(p);
    while (todo.length) {
      const batch = todo.splice(0, PARALLEL);
      const got = await Promise.all(
        batch.map(async n =>
          valueOf(flight(await this.fetchHtml(listUrl(n))), 'chapters'),
        ),
      );
      lists.push(...got);
    }

    const chapters: Plugin.ChapterItem[] = [];
    const seen: Record<string, boolean> = {};
    lists.forEach((list, i) => {
      if (!Array.isArray(list)) {
        throw layoutChanged(
          `chapter list page ${i + 1} for "${name}" has no "chapters" data`,
          listUrl(i + 1),
        );
      }
      for (const c of list as ListedChapter[]) {
        if (!c || !c.slug || seen[c.slug]) continue;
        seen[c.slug] = true;
        if (typeof c.chapterNumber !== 'number') {
          throw layoutChanged(
            `chapter "${c.slug}" of "${name}" has no chapter number`,
            listUrl(i + 1),
          );
        }
        chapters.push({
          // A chapter without a title is shown by its number, as the site does.
          name: clean(c.title) || 'Chapter ' + c.chapterNumber,
          path: path + '/' + c.slug,
          releaseTime:
            typeof c.createdAt === 'string'
              ? c.createdAt.replace(/^\$D/, '')
              : undefined,
          chapterNumber: c.chapterNumber,
        });
      }
    });
    chapters.sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));

    const novel: Plugin.SourceNovel = {
      path,
      name,
      chapters,
    };
    const cover = coverUrl($('meta[property="og:image"]').attr('content'));
    if (cover) novel.cover = cover;
    if (description) novel.summary = description.trim();
    if (authors.length) novel.author = authors.join(', ');
    if (genres.length) novel.genres = genres.join(', ');
    if (badge) novel.status = STATUS[badge.toUpperCase()] || badge;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const path = trimPath(chapterPath);
    if (!/^novel\/[^/?#]+\/[^/?#]+$/.test(path)) {
      throw createPluginError(PluginError.ChapterNotFound, {
        message: 'Not a WuxiaWorld.Site chapter path: ' + chapterPath,
      });
    }
    const url = SITE + path;
    const $ = parseHTML(await this.fetchHtml(url, PluginError.ChapterNotFound));
    const content = $('div.content-rendered').first();
    if (!content.length) {
      throw layoutChanged(
        'chapter page has no text block (div.content-rendered)',
        url,
      );
    }
    content.find('script, style, noscript, ins, iframe, button, form').remove();
    if (clean(content.text()).length < 20) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return content.html() || '';
  }

  resolveUrl = (path: string): string => SITE + trimPath(path);
}

export default new WuxiaWorldSitePlugin();
