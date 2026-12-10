import { fetchApi } from '@libs/fetch';
import { sanitizeHtml } from '@libs/sanitize';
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
};

type ApiStory = {
  id: number;
  title: string;
  description?: string;
  cover?: string;
  completed?: boolean;
  mature?: boolean;
  tags?: string[];
  categories?: number[];
  user?: { name?: string };
  parts?: ApiPart[];
  numParts?: number;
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

class WattpadPlugin implements Plugin.PluginBase {
  id = 'wattpad';
  name = 'Wattpad';
  icon = 'src/id/wattpad/icon.png?v=4';
  site = `${SITE}/`;
  version = '1.0.2';

  private async fetchJson<T>(url: string): Promise<T> {
    const res = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    assertNoChallenge(text, url, res.url);
    checkResponse(res);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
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
    // ponytail: `filter=new` combined with `category` returns nothing from the
    // API, so a category listing stays on "hot". Split it when Wattpad fixes it.
    return this.fetchCards(
      pageNo,
      showLatestNovels && !category
        ? { filter: 'new' }
        : { filter: 'hot', ...(category ? { category } : {}) },
    );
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

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const id = this.storyId(novelPath);
    if (!id) {
      throw createPluginError(PluginError.NovelNotFound, { url: novelPath });
    }

    const url = `${API}/stories/${id}`;
    const res = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    // Wattpad answers 400 (not 404) for story ids that no longer exist.
    if (res.status === 400 || res.status === 404) {
      throw createPluginError(PluginError.NovelNotFound, {
        status: res.status,
        url: `${SITE}/story/${id}`,
      });
    }
    assertNoChallenge(text, url, res.url);
    checkResponse(res);
    let story: ApiStory;
    try {
      story = JSON.parse(text) as ApiStory;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }

    const chapters: Plugin.ChapterItem[] = (story.parts || [])
      .filter(part => part.id && !(part as { draft?: boolean }).draft)
      .map((part, index) => ({
        name: part.title?.trim() || `Bagian ${index + 1}`,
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
    const res = await fetchApi(url);
    const body = await res.text();
    assertNoChallenge(body, url, res.url);

    // Wattpad returns HTML for valid chapters, JSON/error for missing/private ones.
    // Check body content first to correctly identify missing chapters regardless of HTTP status.
    const trimmed = body.trim();
    if (!trimmed.startsWith('<')) {
      // JSON error response or empty - treat as not found
      throw createPluginError(PluginError.ChapterNotFound, {
        status: res.status,
        url,
      });
    }

    // Valid HTML response - verify HTTP status
    checkResponse(res, { notFoundCode: PluginError.ChapterNotFound });

    const text = sanitizeHtml(body, { baseUrl: `${SITE}/${partId}` });
    if (!text) {
      throw createPluginError(PluginError.EmptyContent, { url: chapterPath });
    }
    return text;
  }

  resolveUrl = (path: string): string => {
    if (/^(?:https?:)?\/\//i.test(path)) {
      return path.replace(/^\/\//, 'https://');
    }
    return /^\d+$/.test(path)
      ? `${SITE}/${path}`
      : `${SITE}/${path.replace(/^\/+/, '')}`;
  };

  filters = {
    category: {
      label: 'Kategori',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'Semua', value: '' },
        ...CATEGORIES.map(([value, label]) => ({
          label,
          value: String(value),
        })),
      ],
    },
  } satisfies Filters;
}

export default new WattpadPlugin();
