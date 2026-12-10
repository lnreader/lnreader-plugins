import { load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
} from '@libs/pluginError';

const SITE = 'https://www.wattpad.com';
const API = `${SITE}/api/v3`;
const LANGUAGE = 20; // Bahasa Indonesia
const PAGE_SIZE = 50;
/** Wattpad's endpoint silently stops paginating past ~1500 stories. */
const MAX_OFFSET = 1500;

type ApiPart = {
  id: number;
  title?: string;
  createDate?: string;
  modifyDate?: string;
  draft?: boolean;
};

type ApiStory = {
  id: number;
  title: string;
  description?: string;
  cover?: string;
  completed?: boolean;
  tags?: string[];
  user?: { name?: string };
  parts?: ApiPart[];
};

type ApiList = { stories?: ApiStory[] };

const CATEGORIES: [number, string][] = [
  [4, 'Romance'],
  [14, 'Action'],
  [11, 'Adventure'],
  [3, 'Fantasy'],
  [5, 'Science Fiction'],
  [8, 'Mystery / Thriller'],
  [9, 'Horror'],
  [12, 'Paranormal'],
  [22, 'Werewolf'],
  [18, 'Vampire'],
  [23, 'Historical Fiction'],
  [1, 'Teen Fiction'],
  [24, 'ChickLit'],
  [7, 'Humor'],
  [2, 'Poetry'],
  [17, 'Short Story'],
  [21, 'General Fiction'],
  [13, 'Spiritual'],
  [16, 'Non-Fiction'],
  [10, 'Classics'],
  [6, 'Fanfiction'],
  [19, 'Random'],
];

/** Chapter bodies arrive as a bare HTML fragment; keep the markup, drop wrappers. */
const cleanChapterHtml = (html: string, baseUrl: string): string => {
  const $ = parseHTML(html);
  const content = $('body').length ? $('body') : $.root();

  content.find('script, style, ins, noscript, iframe').remove();

  content.find('img').each((_, el) => {
    const img = $(el);
    const src = img.attr('src') || '';
    // Wattpad leaves image placeholders with an empty src.
    if (!src.trim()) {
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

class WattpadPlugin implements Plugin.PluginBase {
  id = 'wattpad';
  name = 'Wattpad';
  icon = 'src/id/wattpad/icon.png';
  site = `${SITE}/`;
  version = '1.0.1';

  filters = {
    category: {
      label: 'Category',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        ...CATEGORIES.map(([value, label]) => ({
          label,
          value: String(value),
        })),
      ],
    },
  } satisfies Filters;

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    checkResponse(response);
    return this.readJson<T>(await response.text(), url, response);
  }

  /** A challenge page answers HTML even to `Accept: application/json`. */
  private readJson<T>(text: string, url: string, response: Response): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      assertNoChallenge(text, url, response.url);
      throw createPluginError(PluginError.InvalidResponse, {
        status: response.status,
        url,
      });
    }
  }

  private toCards(payload: ApiList): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<number>();

    for (const story of payload.stories || []) {
      if (!story?.id || !story.title || seen.has(story.id)) continue;
      seen.add(story.id);
      novels.push({
        name: story.title.trim(),
        path: `story/${story.id}`,
        cover: story.cover,
      });
    }

    return novels;
  }

  /** Lists are offset-paginated; page numbers map to non-overlapping windows. */
  private async fetchCards(
    pageNo: number,
    extra: Record<string, string>,
  ): Promise<Plugin.NovelItem[]> {
    const offset = (Math.max(1, pageNo) - 1) * PAGE_SIZE;
    if (offset >= MAX_OFFSET) return [];

    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
      language: String(LANGUAGE),
      fields: 'stories(id,title,cover)',
      ...extra,
    });
    return this.toCards(
      await this.fetchJson<ApiList>(`${API}/stories?${params}`),
    );
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const category = filters?.category?.value;
    // The API answers with an empty list for `filter=new` plus `category`, so
    // category listings always stay on "hot".
    return this.fetchCards(
      pageNo,
      showLatestNovels && !category
        ? { filter: 'new' }
        : { filter: 'hot', ...(category ? { category } : {}) },
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const id = this.storyId(novelPath);
    if (!id) {
      throw createPluginError(PluginError.NovelNotFound, { url: novelPath });
    }

    const url = `${API}/stories/${id}`;
    const response = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    // Wattpad answers 400 (not 404) for story ids that no longer exist.
    if (response.status === 400 || response.status === 404) {
      throw createPluginError(PluginError.NovelNotFound, {
        status: response.status,
        url: `${SITE}/story/${id}`,
      });
    }
    checkResponse(response);
    const story = this.readJson<ApiStory>(await response.text(), url, response);

    const chapters: Plugin.ChapterItem[] = (story.parts || [])
      .filter(part => part.id && !part.draft)
      .map((part, index) => ({
        name: part.title?.trim() || `Part ${index + 1}`,
        path: String(part.id),
        chapterNumber: index + 1,
        releaseTime: (part.createDate || part.modifyDate)?.slice(0, 10),
      }));

    return {
      path: `story/${id}`,
      name: story.title.trim(),
      cover: story.cover,
      author: story.user?.name,
      summary: story.description?.trim() || undefined,
      genres: (story.tags || []).slice(0, 10).join(', ') || undefined,
      status: story.completed ? NovelStatus.Completed : NovelStatus.Ongoing,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const partId = chapterPath.match(/(\d+)/)?.[1];
    if (!partId) {
      throw createPluginError(PluginError.ChapterNotFound, {
        url: chapterPath,
      });
    }

    const url = `${SITE}/apiv2/storytext?id=${partId}`;
    const response = await fetchApi(url);
    const body = await response.text();
    // A challenge page is HTML too - never render it as a chapter.
    assertNoChallenge(body, url, response.url);
    // Wattpad answers 400 (not 404) for ids that no longer exist.
    if (response.status === 400 || response.status === 404) {
      throw createPluginError(PluginError.ChapterNotFound, {
        status: response.status,
        url: `${SITE}/${partId}`,
      });
    }
    // 429/503/401 must keep their own error codes instead of "not found".
    checkResponse(response);
    if (!body.trim().startsWith('<')) {
      throw createPluginError(PluginError.InvalidResponse, {
        status: response.status,
        url,
      });
    }

    const text = cleanChapterHtml(body, `${SITE}/${partId}`);
    if (!text) {
      throw createPluginError(PluginError.EmptyContent, { url: chapterPath });
    }
    return text;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const term = searchTerm.trim();
    if (!term) return [];
    return this.fetchCards(pageNo, { query: term });
  }

  private storyId(path: string): number | undefined {
    const match = path.match(/story\/(\d+)/) || path.match(/\/(\d{4,})/);
    return match ? Number(match[1]) : undefined;
  }

  /** Absolute URLs (EPUB cover) pass through; everything else resolves here. */
  resolveUrl = (path: string): string => {
    if (/^(?:https?:)?\/\//i.test(path)) {
      return path.replace(/^\/\//, 'https://');
    }
    return /^\d+$/.test(path)
      ? `${SITE}/${path}`
      : `${SITE}/${path.replace(/^\/+/, '')}`;
  };
}

export default new WattpadPlugin();
