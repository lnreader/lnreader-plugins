import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { load as parseHTML } from 'cheerio';

/**
 * scrollerspub.com is a single-page app over a JSON API (`/api/...`); its
 * pages hold no text. Paths: `novel/<slug>` and `read/<chapter id>`, the
 * site's own page URLs, so "Open in WebView" lands on the right page.
 */
type ApiNovel = {
  id: string;
  slug: string;
  title: string;
  authors?: string | null;
  status?: string | null;
  synopsis?: string | null;
  tags?: string[] | null;
  cover_url?: string | null;
  cover_file?: string | null;
  chapter_count?: number | null;
};
type ApiChapter = {
  id: string;
  title?: string | null;
  serial?: number | null;
  is_available?: boolean;
  created_at?: number | null;
};
type Page<T> = { total: number; items: T[] };

const PAGE_SIZE = 20;
const CHAPTER_PAGE_SIZE = 500;

const TAGS = [
  'Academy',
  'Action',
  'Adventure',
  'Comedy',
  'Cultivation',
  'Drama',
  'Eastern',
  'Fantasy',
  'Harem',
  'Historical',
  'Magic',
  'Martial Arts',
  'Monsters',
  'Mystery',
  'Psychological',
  'Reincarnation',
  'Revenge',
  'Romance',
  'Sci-Fi',
  'Slice Of Life',
  'Superpowers',
  'Supernatural',
  'Survival',
  'System',
  'Transmigration',
];

class ScrollersPubPlugin implements Plugin.PluginBase {
  id = 'scrollerspub';
  name = 'Scrollers Pub';
  icon = 'src/en/scrollerspub/icon.png';
  site = 'https://www.scrollerspub.com/';
  version = '1.0.0';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'views',
      options: [
        { label: 'Most viewed', value: 'views' },
        { label: 'Latest update', value: 'last_update_at' },
        { label: 'Newest', value: 'created_at' },
        { label: 'Rating', value: 'rating' },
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
    tag: {
      type: FilterTypes.Picker,
      label: 'Tag',
      value: '',
      options: [
        { label: 'All', value: '' },
        ...TAGS.map(label => ({
          label,
          value: label.toLowerCase().replace(/\s+/g, '-'),
        })),
      ],
    },
  } satisfies Filters;

  private async api<T>(path: string): Promise<T> {
    const url = this.site + 'api/' + path;
    const response = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    checkResponse(response);
    try {
      return (await response.json()) as T;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
  }

  private cover(novel: ApiNovel): string | undefined {
    if (novel.cover_url) return novel.cover_url;
    if (novel.cover_file) return this.site + 'static/' + novel.cover_file;
    return undefined;
  }

  private async list(params: URLSearchParams): Promise<Plugin.NovelItem[]> {
    const page = await this.api<Page<ApiNovel>>('novels?' + params);
    if (!Array.isArray(page.items)) {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.site + 'api/novels',
      });
    }
    return page.items.map(novel => ({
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
      offset: String((pageNo - 1) * PAGE_SIZE),
      limit: String(PAGE_SIZE),
      sort_by: showLatestNovels
        ? 'last_update_at'
        : filters?.sort?.value || 'views',
    });
    if (filters?.status?.value) params.set('status', filters.status.value);
    if (filters?.tag?.value) params.set('tag', filters.tag.value);
    return this.list(params);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.list(
      new URLSearchParams({
        search: searchTerm.trim(),
        offset: String((pageNo - 1) * PAGE_SIZE),
        limit: String(PAGE_SIZE),
        sort_by: 'views',
      }),
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const slug =
      novelPath
        .replace(/^\/+|\/+$/g, '')
        .split('/')
        .pop() || '';
    const novel = await this.api<ApiNovel>('novel/' + encodeURIComponent(slug));
    if (!novel?.id || !novel.title) {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.site + 'api/novel/' + slug,
      });
    }

    const chapters: Plugin.ChapterItem[] = [];
    for (let offset = 0; ; offset += CHAPTER_PAGE_SIZE) {
      const page = await this.api<Page<ApiChapter>>(
        `novel/${novel.id}/chapters?limit=${CHAPTER_PAGE_SIZE}&offset=${offset}`,
      );
      if (!Array.isArray(page.items)) {
        throw createPluginError(PluginError.InvalidResponse, {
          url: this.site + `api/novel/${novel.id}/chapters`,
        });
      }
      for (const chapter of page.items) {
        if (chapter.is_available === false) continue;
        chapters.push({
          name: chapter.title || `Chapter ${chapter.serial ?? ''}`.trim(),
          path: 'read/' + chapter.id,
          chapterNumber: chapter.serial ?? undefined,
          releaseTime: chapter.created_at
            ? new Date(chapter.created_at).toISOString()
            : undefined,
        });
      }
      if (
        page.items.length < CHAPTER_PAGE_SIZE ||
        offset + CHAPTER_PAGE_SIZE >= page.total
      ) {
        break;
      }
    }

    const status = (novel.status || '').toLowerCase();
    return {
      path: 'novel/' + novel.slug,
      name: novel.title,
      cover: this.cover(novel),
      author: novel.authors || undefined,
      genres: (novel.tags || []).join(', ') || undefined,
      status:
        status === 'ongoing'
          ? NovelStatus.Ongoing
          : status === 'completed'
            ? NovelStatus.Completed
            : status === 'hiatus'
              ? NovelStatus.OnHiatus
              : NovelStatus.Unknown,
      summary: novel.synopsis
        ? parseHTML(novel.synopsis).root().text().trim()
        : undefined,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const id = chapterPath.split('/').pop() || '';
    const data = await this.api<{ content?: string | null }>(
      `chapter/${encodeURIComponent(id)}/read?mark=false`,
    );
    const $ = parseHTML(data?.content || '');
    $('script, style, iframe, object, embed').remove();
    // The content is the author's own HTML: keep its markup, drop anything
    // that could run code where the chapter is shown.
    $('*').each((_, el) => {
      if (el.type !== 'tag') return;
      for (const name of Object.keys(el.attribs)) {
        // Browsers skip whitespace and control characters in a URL scheme.
        // split(''), not a spread: the ES5 build cannot spread a string.
        const value = el.attribs[name]
          .split('')
          .filter(c => c > ' ')
          .join('');
        if (/^on/i.test(name) || /^(javascript|vbscript):/i.test(value)) {
          $(el).removeAttr(name);
        }
      }
    });
    const html = $('body').html()?.trim();
    if (!html || (!$('body').text().trim() && !$('img').length)) {
      throw createPluginError(PluginError.EmptyContent, {
        url: this.site + chapterPath,
      });
    }
    return html;
  }
}

export default new ScrollersPubPlugin();
