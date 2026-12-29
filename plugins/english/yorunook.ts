import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { load as loadCheerio } from 'cheerio';
import { NovelStatus } from '@libs/novelStatus';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
} from '@libs/pluginError';

type CatalogItem = {
  slug: string;
  title: string;
  shortTitle?: string;
  coverImage?: string;
  author?: string;
  status?: string;
  genres?: string[];
  aliases?: string[];
  chapterCount?: number;
  advanceCount?: number;
  updatedAt?: number;
};

type CatalogResponse = {
  series?: CatalogItem[];
};

type CatalogChapter = {
  slug: string;
  chapter: number;
  title?: string;
  publishedAt?: string;
};

type NovelDetailResponse = {
  slug?: string;
  title?: string;
  shortTitle?: string;
  author?: string;
  status?: string;
  genres?: string[];
  coverImage?: string;
  synopsis?: string[];
  note?: string;
  chapters?: CatalogChapter[];
};

const REQUEST_HEADERS = {
  'X-Reader-App': 'LNReader',
};

const GENRE_OPTIONS = [
  { label: 'All', value: '' },
  { label: 'Action', value: 'Action' },
  { label: 'Adventure', value: 'Adventure' },
  { label: 'Comedy', value: 'Comedy' },
  { label: 'Cooking', value: 'Cooking' },
  { label: 'Dark Fantasy', value: 'Dark Fantasy' },
  { label: 'Drama', value: 'Drama' },
  { label: 'Dungeon', value: 'Dungeon' },
  { label: 'Fantasy', value: 'Fantasy' },
  { label: 'Game Elements', value: 'Game Elements' },
  { label: 'Harem', value: 'Harem' },
  { label: 'Historical', value: 'Historical' },
  { label: 'Isekai', value: 'Isekai' },
  { label: 'Kingdom Building', value: 'Kingdom Building' },
  { label: 'LitRPG', value: 'LitRPG' },
  { label: 'Magic', value: 'Magic' },
  { label: 'Martial Arts', value: 'Martial Arts' },
  { label: 'Military', value: 'Military' },
  { label: 'Necromancy', value: 'Necromancy' },
  { label: 'Otome Game', value: 'Otome Game' },
  { label: 'Reincarnation', value: 'Reincarnation' },
  { label: 'Romance', value: 'Romance' },
  { label: 'School Life', value: 'School Life' },
  { label: 'Sci-Fi', value: 'Sci-Fi' },
  { label: 'Slice of Life', value: 'Slice of Life' },
  { label: 'Slow Life', value: 'Slow Life' },
  { label: 'Strategy', value: 'Strategy' },
  { label: 'Time Loop', value: 'Time Loop' },
];

const STATUS_OPTIONS = [
  { label: 'All', value: '' },
  { label: 'Ongoing', value: 'Ongoing' },
  { label: 'Completed', value: 'Completed' },
  { label: 'Hiatus', value: 'Hiatus' },
];

class YoruNookPlugin implements Plugin.PluginBase {
  id = 'yorunook';
  name = 'YoruNook';
  icon = 'src/en/yorunook/icon.png';
  site = 'https://yorunook.com';
  version = '1.0.0';
  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
      options: GENRE_OPTIONS,
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: STATUS_OPTIONS,
    },
  } satisfies Filters;

  private normalizePath(rawPath: string): string {
    return rawPath
      .replace(/^https?:\/\/[^/]+/i, '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
  }

  private extractSlug(novelPath: string): string {
    const clean = this.normalizePath(novelPath);
    return clean.replace(/^novel\//, '').split('/')[0] || '';
  }

  private resolveCover(coverImage?: string): string | undefined {
    if (!coverImage) return undefined;
    if (/^https?:\/\//i.test(coverImage)) return coverImage;
    return `${this.site}/${coverImage.replace(/^\/+/, '')}`;
  }

  private mapStatus(raw?: string): string {
    if (raw === 'Completed') return NovelStatus.Completed;
    if (raw === 'Hiatus') return NovelStatus.OnHiatus;
    if (raw === 'Ongoing') return NovelStatus.Ongoing;
    return NovelStatus.Unknown;
  }

  private async fetchCatalog(): Promise<CatalogItem[]> {
    const url = `${this.site}/api/catalog`;
    const response = checkResponse(
      await fetchApi(url, { headers: REQUEST_HEADERS }),
    );
    let data: CatalogResponse;
    try {
      data = (await response.json()) as CatalogResponse;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    if (!data || !Array.isArray(data.series)) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    return data.series;
  }

  private toNovelItem(item: CatalogItem): Plugin.NovelItem {
    return {
      name: item.title,
      path: `novel/${item.slug}`,
      cover: this.resolveCover(item.coverImage),
    };
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];

    let series = await this.fetchCatalog();

    const genreFilter = filters?.genre?.value;
    if (genreFilter) {
      series = series.filter(
        item =>
          Array.isArray(item.genres) && item.genres.indexOf(genreFilter) !== -1,
      );
    }

    const statusFilter = filters?.status?.value;
    if (statusFilter) {
      series = series.filter(item => item.status === statusFilter);
    }

    const sorted = series.slice().sort((a, b) => {
      if (showLatestNovels) {
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      }
      const chDiff = (b.chapterCount || 0) - (a.chapterCount || 0);
      return chDiff !== 0 ? chDiff : (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    return sorted.map(item => this.toNovelItem(item));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const slug = this.extractSlug(novelPath);
    if (!slug) {
      throw createPluginError(PluginError.NovelNotFound, {
        url: this.resolveUrl(novelPath),
      });
    }

    const url = `${this.site}/api/catalog/${encodeURIComponent(slug)}`;
    const response = checkResponse(
      await fetchApi(url, { headers: REQUEST_HEADERS }),
      { notFoundCode: PluginError.NovelNotFound },
    );

    let data: NovelDetailResponse;
    try {
      data = (await response.json()) as NovelDetailResponse;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }

    if (
      !data ||
      typeof data.title !== 'string' ||
      !Array.isArray(data.chapters)
    ) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }

    const summaryParts: string[] = [];
    if (Array.isArray(data.synopsis)) {
      for (const paragraph of data.synopsis) {
        if (typeof paragraph === 'string' && paragraph.trim()) {
          summaryParts.push(paragraph.trim());
        }
      }
    }
    if (typeof data.note === 'string' && data.note.trim()) {
      summaryParts.push(data.note.trim());
    }

    const chapters: Plugin.ChapterItem[] = data.chapters.map(ch => ({
      name: ch.title
        ? `Chapter ${ch.chapter}: ${ch.title}`
        : `Chapter ${ch.chapter}`,
      path: `novel/${slug}/${ch.slug}`,
      releaseTime: ch.publishedAt || undefined,
      chapterNumber: ch.chapter,
    }));

    return {
      path: `novel/${slug}`,
      name: data.title,
      cover: this.resolveCover(data.coverImage),
      author: data.author || undefined,
      genres:
        Array.isArray(data.genres) && data.genres.length > 0
          ? data.genres.join(', ')
          : undefined,
      status: this.mapStatus(data.status),
      summary: summaryParts.join('\n\n') || undefined,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.resolveUrl(chapterPath);
    const response = checkResponse(
      await fetchApi(url, { headers: REQUEST_HEADERS }),
      { notFoundCode: PluginError.ChapterNotFound },
    );
    const body = await response.text();
    assertNoChallenge(body, url, response.url);

    const $ = loadCheerio(body);
    const content = $(
      'article[data-yn-chapter], article.chapter-prose',
    ).first();
    if (!content.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    content.find('script, style, noscript, iframe, form').remove();
    const hasImages = content.find('img').length > 0;
    const plainText = content.text().replace(/\s+/g, ' ').trim();
    if (!hasImages && plainText.length < 50) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    return (content.html() || '').trim();
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const terms = searchTerm.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];

    const series = await this.fetchCatalog();
    const matched = series.filter(item => {
      const haystack = [
        item.title,
        item.shortTitle || '',
        item.slug,
        ...(Array.isArray(item.aliases) ? item.aliases : []),
      ]
        .join(' ')
        .toLowerCase();
      return terms.every(term => haystack.indexOf(term) !== -1);
    });

    return matched.map(item => this.toNovelItem(item));
  }

  resolveUrl = (path: string): string => {
    const clean = this.normalizePath(path);
    return `${this.site}/${clean}`;
  };
}

export default new YoruNookPlugin();
