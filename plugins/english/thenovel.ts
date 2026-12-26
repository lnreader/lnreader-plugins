import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  httpError,
  PluginError,
} from '@libs/pluginError';
import { load as parseHTML } from 'cheerio';
import { Plugin } from '@/types/plugin';

/**
 * thenovel.net is a Next.js App Router site. Pages carry their data in the
 * `self.__next_f.push` (React Server Components) stream, so that is what gets
 * parsed. The novel page only holds the newest ~50 chapters; longer lists come
 * from the same JSON endpoint the site's own chapter list uses, one page at a
 * time because the site rate limits long runs of requests. Chapter pages
 * sit behind a Cloudflare check that readers pass in WebView.
 */
const BROWSE_PAGE_SIZE = 28;
const CHAPTER_PAGE_SIZE = 200;
const WEBVIEW_HINT =
  'Cloudflare check required: open in WebView, complete the check, then retry.';

type SiteNovelItem = { title?: string; href?: string; poster?: string };

type SiteRelease = { publishedAt?: string };

type SiteChapter = {
  chapterNumber: number;
  canonicalTitle?: string;
  releases?: SiteRelease[];
};

type SiteNovel = {
  id?: string;
  title?: string;
  cover?: string;
  author?: string;
  status?: string;
  genres?: string[];
  synopsis?: string;
  chapterCount: number;
  groupedChapters: SiteChapter[];
};

/** The decoded text of every `self.__next_f.push([1, "..."])` call. */
const readFlightData = (html: string): string => {
  const push = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let data = '';
  let match: RegExpExecArray | null;
  while ((match = push.exec(html))) data += JSON.parse(match[1]);
  return data;
};

/** Parses the JSON value that follows `"key":`, if the stream has that key. */
const readValue = <T>(data: string, key: string): T | undefined => {
  const marker = `"${key}":`;
  const found = data.indexOf(marker);
  if (found === -1) return undefined;
  const start = found + marker.length;
  let depth = 0;
  let inString = false;
  for (let i = start; i < data.length; i++) {
    const char = data[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      depth++;
    } else if (depth > 0 && (char === '}' || char === ']')) {
      depth--;
    } else if (depth === 0 && (char === ',' || char === '}' || char === ']')) {
      return JSON.parse(data.slice(start, i)) as T;
    }
    if (depth === 0 && !inString && /["}\]]/.test(char)) {
      return JSON.parse(data.slice(start, i + 1)) as T;
    }
  }
  return undefined;
};

/**
 * Rows are `<id>:<value>` and end at a newline, except long strings, sent as
 * `<id>:T<hex byte length>,<text>` with nothing after the text.
 */
const readTextRow = (data: string, id: string): string => {
  let row = 0;
  while (row < data.length) {
    const colon = data.indexOf(':', row);
    if (colon === -1) break;
    const header = /^T([0-9a-f]+),/.exec(data.slice(colon + 1, colon + 20));
    if (!header) {
      const newline = data.indexOf('\n', colon);
      if (newline === -1) break;
      row = newline + 1;
      continue;
    }
    const start = colon + 1 + header[0].length;
    let bytes = parseInt(header[1], 16);
    let end = start;
    while (bytes > 0 && end < data.length) {
      const code = data.charCodeAt(end);
      const isPair = code >= 0xd800 && code <= 0xdbff;
      bytes -= isPair ? 4 : code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
      end += isPair ? 2 : 1;
    }
    if (data.slice(row, colon) === id) return data.slice(start, end);
    row = end;
  }
  return '';
};

/** A long string is referenced as `$<id>`; a literal leading `$` is `$$`. */
const readString = (data: string, value: string): string => {
  if (value.startsWith('$$')) return value.slice(1);
  const reference = value.match(/^\$([0-9a-f]+)$/);
  return reference ? readTextRow(data, reference[1]) : value;
};

const collapse = (text?: string): string =>
  (text || '').replace(/\s+/g, ' ').trim();

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
const AGO_UNITS: Record<string, number> = {
  s: 1000,
  m: 60000,
  h: 3600000,
  d: 86400000,
  w: 604800000,
  mo: 2592000000,
  y: 31536000000,
};

/** The site writes dates as `Nov 19, 2026` or, when recent, `27d ago`. */
const releaseTime = (text?: string): string | undefined => {
  const ago = text?.match(/^(\d+)\s*(mo|s|m|h|d|w|y)\w* ago$/);
  if (ago) {
    return new Date(Date.now() - +ago[1] * AGO_UNITS[ago[2]]).toISOString();
  }
  const date = text?.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
  if (!date) return undefined;
  const month = MONTHS.indexOf(date[1]) / 3;
  return new Date(Date.UTC(+date[3], month, +date[2])).toISOString();
};

const cleanChapter = (content: string): string => {
  const html = /<(p|div|br)\b/i.test(content)
    ? content
    : content
        .split(/\n+/)
        .map(
          line => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
        )
        .join('');
  const $ = parseHTML(html, null, false);
  $(
    'script, style, iframe, noscript, ins, button, form, object, embed, svg, math, link, meta, base, template, [data-ad-slot]',
  ).remove();
  $('a').each((_, link) => {
    $(link).replaceWith($(link).contents());
  });
  // The text is shown as HTML, so no attribute that could run script survives.
  $('*').each((_, element) => {
    const node = $(element);
    Object.keys(node.attr() || {}).forEach(name => {
      const isImageAttribute =
        node.is('img') &&
        (name === 'alt' ||
          (name === 'src' &&
            /^(https?:\/\/|\/|data:image\/)/i.test(node.attr(name)!)));
      if (!isImageAttribute) node.removeAttr(name);
    });
  });
  const readable = $.root().text().trim() || $('img').length;
  return readable ? $.html().trim() : '';
};

class TheNovelPlugin implements Plugin.PagePlugin {
  id = 'thenovel';
  name = 'TheNovel';
  icon = 'src/en/thenovel/icon.png';
  site = 'https://thenovel.net/';
  version = '1.0.0';

  private async fetchText(path: string): Promise<string> {
    const url = this.site + path;
    const response = await fetchApi(url);
    if (response.status === 403 || response.status === 503) {
      throw httpError(response.status, WEBVIEW_HINT, url);
    }
    checkResponse(response);
    const body = await response.text();
    assertNoChallenge(body, url, response.url, WEBVIEW_HINT);
    return body;
  }

  private unexpected(path: string) {
    return createPluginError(PluginError.InvalidResponse, {
      message: 'TheNovel returned an unexpected page. Open it in WebView.',
      url: this.site + path,
    });
  }

  private cover(path?: string): string | undefined {
    if (!path || /^\/?(none|null)\b/.test(path)) return undefined;
    return /^https?:/.test(path) ? path : this.site + path.replace(/^\/+/, '');
  }

  private async browse(
    params: string[],
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) params.push(`page=${pageNo}`);
    const path = params.length ? `browse?${params.join('&')}` : 'browse';
    const data = readFlightData(await this.fetchText(path));
    const items = readValue<SiteNovelItem[]>(data, 'initialMovies');
    const total = readValue<number>(data, 'initialTotal');
    if (!items || total === undefined) throw this.unexpected(path);
    // A page past the end repeats the last one, which would never stop.
    if (pageNo > Math.ceil(total / BROWSE_PAGE_SIZE)) return [];
    return items
      .filter(item => item.href && item.title)
      .map(item => ({
        name: collapse(item.title),
        path: item.href!.replace(/^\/+/, ''),
        cover: this.cover(item.poster),
      }));
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params: string[] = [];
    const sort = showLatestNovels ? 'latest' : filters?.sort?.value;
    if (sort && sort !== 'popularity') params.push(`sort=${sort}`);
    Object.entries(filters || {}).forEach(([key, filter]) => {
      if (key !== 'sort' && filter.value) {
        params.push(`${key}=${encodeURIComponent(String(filter.value))}`);
      }
    });
    return this.browse(params, pageNo);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.browse([`q=${encodeURIComponent(searchTerm.trim())}`], pageNo);
  }

  private async readNovel(novelPath: string) {
    const data = readFlightData(await this.fetchText(novelPath));
    const site = readValue<SiteNovel>(data, 'novel');
    if (
      !site?.id ||
      !site.title ||
      typeof site.chapterCount !== 'number' ||
      !Array.isArray(site.groupedChapters)
    ) {
      throw this.unexpected(novelPath);
    }
    return { data, site };
  }

  /** One page of the chapter list, oldest first. */
  private async chapterList(
    novelPath: string,
    novel: SiteNovel,
    page: number,
  ): Promise<{ chapters: Plugin.ChapterItem[]; totalPages: number }> {
    let list = novel.groupedChapters;
    let totalPages = 1;
    if (list.length < novel.chapterCount) {
      const path = `api/novel/${novel.id}/chapters?page=${page}&limit=${CHAPTER_PAGE_SIZE}&sort=asc`;
      const body = await this.fetchText(path);
      let json: { chapters?: SiteChapter[]; totalPages?: number };
      try {
        json = JSON.parse(body);
      } catch {
        throw this.unexpected(path);
      }
      if (!json.chapters?.length || !json.totalPages) {
        throw this.unexpected(path);
      }
      list = json.chapters;
      totalPages = json.totalPages;
    }

    const byNumber: Record<number, SiteChapter> = {};
    list.forEach(chapter => {
      byNumber[chapter.chapterNumber] = chapter;
    });
    const chapters = Object.keys(byNumber)
      .map(Number)
      .sort((a, b) => a - b)
      .map(number => ({
        name: collapse(byNumber[number].canonicalTitle) || `Chapter ${number}`,
        path: `${novelPath}/chapter/${number}`,
        chapterNumber: number,
        releaseTime: releaseTime(byNumber[number].releases?.[0]?.publishedAt),
      }));
    return { chapters, totalPages };
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const { data, site } = await this.readNovel(novelPath);
    const { chapters, totalPages } = await this.chapterList(novelPath, site, 1);
    return {
      path: novelPath,
      name: collapse(site.title),
      cover: this.cover(site.cover),
      author: site.author || undefined,
      genres: site.genres?.join(', '),
      summary: readString(data, site.synopsis || ''),
      status:
        {
          ongoing: NovelStatus.Ongoing,
          completed: NovelStatus.Completed,
          hiatus: NovelStatus.OnHiatus,
        }[site.status || ''] || NovelStatus.Unknown,
      chapters,
      totalPages,
    };
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const { site } = await this.readNovel(novelPath);
    const { chapters } = await this.chapterList(novelPath, site, +page);
    return { chapters };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const data = readFlightData(await this.fetchText(chapterPath));
    const chapter = readValue<{ content?: string } | null>(
      data,
      'initialChapterData',
    );
    if (chapter === undefined) throw this.unexpected(chapterPath);
    const content = cleanChapter(readString(data, chapter?.content || ''));
    if (!content) {
      throw createPluginError(PluginError.EmptyContent, {
        message: 'TheNovel has no text for this chapter. Check it in WebView.',
        url: this.site + chapterPath,
      });
    }
    return content;
  }

  resolveUrl = (path: string) => this.site + path;

  filters = {
    sort: {
      label: 'Sort by',
      value: 'popularity',
      options: [
        { label: 'Most Popular', value: 'popularity' },
        { label: 'Highest Rated', value: 'rating' },
        { label: 'Latest Updates', value: 'latest' },
        { label: 'Most Chapters', value: 'chapters' },
        { label: 'Title (A-Z)', value: 'az' },
        { label: 'Release Year', value: 'year' },
      ],
      type: FilterTypes.Picker,
    },
    type: {
      label: 'Format',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Web Novels', value: 'web_novel' },
        { label: 'Light Novels', value: 'light_novel' },
        { label: 'Indie Originals', value: 'original' },
      ],
      type: FilterTypes.Picker,
    },
    genre: {
      label: 'Genre',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Anti-hero Lead', value: 'anti-hero-lead' },
        { label: 'Anti-villain Lead', value: 'anti-villain-lead' },
        { label: 'Apocalypse', value: 'apocalypse' },
        { label: 'Artificial Intelligence', value: 'artificial-intelligence' },
        { label: 'Attractive Lead', value: 'attractive-lead' },
        { label: "Boys' Love (BL)", value: 'boys-love' },
        { label: 'Chivalry', value: 'chivalry' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Competing Love Interest', value: 'competing-love-interest' },
        { label: 'Contemporary', value: 'urban' },
        { label: 'Cozy', value: 'cozy' },
        { label: 'Crafting', value: 'crafting' },
        { label: 'Cultivation', value: 'cultivation' },
        { label: 'Cyberpunk', value: 'cyberpunk' },
        { label: 'Deck Building', value: 'deck-building' },
        { label: 'Drama', value: 'drama' },
        { label: 'Dungeon Core', value: 'dungeon-core' },
        { label: 'Dungeon Crawler', value: 'dungeon-crawler' },
        { label: 'Dystopia', value: 'dystopia' },
        { label: 'Eastern', value: 'eastern' },
        { label: 'Fan-Fiction', value: 'fan-fiction' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Female Lead', value: 'female-lead' },
        { label: 'First Contact', value: 'first-contact' },
        { label: 'Game', value: 'game' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Genetically Engineered', value: 'genetically-engineered' },
        { label: 'Girls Love', value: 'girls-love' },
        { label: 'Grimdark', value: 'grimdark' },
        { label: 'Hard Sci-fi', value: 'hard-sci-fi' },
        { label: 'Harem', value: 'harem' },
        { label: 'High Fantasy', value: 'high-fantasy' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Isekai / Portal Fantasy', value: 'isekai' },
        { label: 'Josei', value: 'josei' },
        { label: 'Kingdom Building', value: 'kingdom-building' },
        { label: 'Lesbian Romance', value: 'lesbian-romance' },
        { label: 'Litrpg', value: 'litrpg' },
        { label: 'Local Protagonist', value: 'local-protagonist' },
        { label: 'Low Fantasy', value: 'low-fantasy' },
        { label: 'Magic', value: 'magic' },
        { label: 'Magical Girl', value: 'magical-girl' },
        { label: 'Magitech', value: 'magitech' },
        { label: 'Male Gay Romance', value: 'male-gay-romance' },
        { label: 'Male Lead', value: 'male-lead' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Military', value: 'military' },
        { label: 'Modern Knowledge', value: 'modern-knowledge' },
        { label: 'Monster Evolution', value: 'monster-evolution' },
        {
          label: 'Multiple Lead Characters',
          value: 'multiple-lead-characters',
        },
        { label: 'Multiple Lovers', value: 'multiple-lovers' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Mythos', value: 'mythos' },
        { label: 'Non-human Lead', value: 'non-human-lead' },
        { label: 'Non-humanoid Lead', value: 'non-humanoid-lead' },
        { label: 'Otome', value: 'otome' },
        { label: 'Post Apocalyptic', value: 'post-apocalyptic' },
        { label: 'Progression', value: 'progression' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Reader Interactive', value: 'reader-interactive' },
        { label: 'Reincarnation', value: 'reincarnation' },
        { label: 'Romance', value: 'romance' },
        { label: 'Romance Subplot', value: 'romance-subplot' },
        { label: 'Ruling Class', value: 'ruling-class' },
        { label: 'Satire', value: 'satire' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Science Fiction', value: 'sci-fi' },
        { label: 'Secret Identity', value: 'secret-identity' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Short Story', value: 'short-story' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shoujo Ai (GL Light)', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Shounen Ai (BL Light)', value: 'shounen-ai' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Soft Sci-fi', value: 'soft-sci-fi' },
        { label: 'Space Opera', value: 'space-opera' },
        { label: 'Sports', value: 'sports' },
        { label: 'Steampunk', value: 'steampunk' },
        { label: 'Strategy', value: 'strategy' },
        { label: 'Strong Lead', value: 'strong-lead' },
        { label: 'Super Heroes', value: 'super-heroes' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Survival', value: 'survival' },
        { label: 'System', value: 'system' },
        { label: 'System Invasion', value: 'system-invasion' },
        {
          label: 'Technologically Engineered',
          value: 'technologically-engineered',
        },
        { label: 'Thriller', value: 'thriller' },
        { label: 'Time Loop', value: 'time-loop' },
        { label: 'Time Travel', value: 'time-travel' },
        { label: 'Tower', value: 'tower' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Urban Fantasy', value: 'urban-fantasy' },
        { label: 'Video Games', value: 'video-games' },
        { label: 'Villainous Lead', value: 'villainous-lead' },
        { label: 'Virtual Reality', value: 'virtual-reality' },
        { label: 'War And Military', value: 'war-and-military' },
        { label: 'Wuxia (Martial Heroes)', value: 'wuxia' },
        { label: 'Xianxia (Cultivation)', value: 'xianxia' },
        { label: 'Xuanhuan (Eastern Fantasy)', value: 'xuanhuan' },
      ],
      type: FilterTypes.Picker,
    },
    country: {
      label: 'Origin',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Chinese', value: 'cn' },
        { label: 'Korean', value: 'kr' },
        { label: 'Japanese', value: 'jp' },
        { label: 'English', value: 'en' },
        { label: 'Other', value: 'other' },
      ],
      type: FilterTypes.Picker,
    },
    status: {
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
      ],
      type: FilterTypes.Picker,
    },
    orientation: {
      label: 'Lead',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: "Boys' Love (BL)", value: 'bl' },
        { label: "Girls' Love (GL)", value: 'gl' },
        { label: 'Male Lead', value: 'male_lead' },
        { label: 'Female Lead', value: 'female_lead' },
      ],
      type: FilterTypes.Picker,
    },
    translation: {
      label: 'Translation',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Human Translated', value: 'translated' },
        { label: 'Machine / AI (MTL)', value: 'mtl' },
      ],
      type: FilterTypes.Picker,
    },
    rating: {
      label: 'Content rating',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Safe (All Ages)', value: 'safe' },
        { label: 'Mature (18+)', value: 'explicit' },
      ],
      type: FilterTypes.Picker,
    },
    year: {
      label: 'Year',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: '2026', value: '2026' },
        { label: '2025', value: '2025' },
        { label: '2024', value: '2024' },
        { label: '2023', value: '2023' },
        { label: '2022', value: '2022' },
        { label: '2021', value: '2021' },
        { label: '2020', value: '2020' },
        { label: '2019', value: '2019' },
        { label: '2018', value: '2018' },
        { label: '2017', value: '2017' },
        { label: '2016', value: '2016' },
        { label: '2015', value: '2015' },
        { label: '2010', value: '2010' },
      ],
      type: FilterTypes.Picker,
    },
  } satisfies Filters;
}

export default new TheNovelPlugin();
