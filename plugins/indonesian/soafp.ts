import { load as parseHTML } from 'cheerio';
import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
  isChallengeHtml,
  type PluginErrorCode,
} from '@libs/pluginError';

const SITE = 'https://soafp.com';
const PER_PAGE = 30;
// ponytail: site serves a JS challenge to the default Android UA; desktop UA passes and works in-app too.
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
};

// Cloudflare treats the app's default WebView UA more harshly than a
// regular Chrome Android UA, so the hidden WebView presents the latter.
const WEBVIEW_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

type WpNovel = {
  id: number;
  slug: string;
  link: string;
  title: { rendered: string };
  excerpt?: { rendered: string };
  content?: { rendered: string };
  featured_img?: string;
  featured_media?: number;
  genres?: number[];
  tags?: number[];
  statuses?: number[];
  date?: string;
  class_list?: string[];
};

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

const toItems = (novels: WpNovel[]): Plugin.NovelItem[] =>
  novels.map(n => ({
    name: n.title.rendered,
    path: n.link.replace(SITE, ''),
    cover: n.featured_img || '',
  }));

const statusFromClassList = (classList?: string[]): string => {
  const joined = (classList || []).join(' ');
  if (/status-completed|completed/.test(joined)) return NovelStatus.Completed;
  if (/status-hiatus|hiatus/.test(joined)) return NovelStatus.OnHiatus;
  if (/status-dropped|dropped/.test(joined)) return NovelStatus.Cancelled;
  if (/status-ongoing|ongoing/.test(joined)) return NovelStatus.Ongoing;
  return NovelStatus.Unknown;
};

const toDate = (text: string): string | undefined => {
  const date = new Date(collapse(text));
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

class SoafpPlugin implements Plugin.PluginBase {
  id = 'soafp.com';
  name = 'Soafp Translation';
  // Query keeps the icon URL stable per artwork: the app caches bitmaps by URL.
  icon = 'src/id/soafp/icon.png?v=4';
  site = SITE;
  version = '1.0.3';

  filters = {
    sort: {
      label: 'Urutkan',
      value: 'date',
      type: FilterTypes.Picker,
      options: [
        { label: 'Terbaru', value: 'date' },
        { label: 'Judul A-Z', value: 'title' },
        { label: 'ID Terbesar', value: 'id' },
      ],
    },
  } satisfies Filters;

  private async fetchJson<T>(url: string): Promise<T> {
    return this.fetchWithRetry(
      url,
      async u => {
        const res = await fetchApi(u, { headers: HEADERS });
        const text = await res.text();
        assertNoChallenge(text);
        checkResponse(res);
        try {
          return JSON.parse(text) as T;
        } catch {
          throw createPluginError(PluginError.InvalidResponse, { url: u });
        }
      },
      false,
    ); // No WebView fallback for JSON endpoints
  }

  private async fetchHtml(url: string): Promise<string> {
    return this.fetchWithRetry(
      url,
      async u => {
        const res = await fetchApi(u, { headers: HEADERS });
        const text = await res.text();
        assertNoChallenge(text);
        checkResponse(res);
        return text;
      },
      true,
    ); // WebView fallback for HTML endpoints
  }

  /**
   * Fetch with retry on 429/5xx and optional WebView fallback for Cloudflare challenges.
   * @param allowWebview Whether to attempt WebView fallback on Cloudflare/Captcha (HTML endpoints only)
   */
  private async fetchWithRetry<T>(
    url: string,
    fetcher: (u: string) => Promise<T>,
    allowWebview = false,
    maxRetries = 3,
  ): Promise<T> {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fetcher(url);
      } catch (error) {
        const code = (error as { code?: PluginErrorCode }).code;
        const status = (error as { status?: number }).status;

        // Retry on rate limit (429) or server errors (5xx)
        if (
          (status === 429 || (status && status >= 500 && status < 600)) &&
          attempt < maxRetries
        ) {
          const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }

        // WebView fallback for Cloudflare/Captcha (HTML endpoints only)
        if (
          allowWebview &&
          (code === PluginError.Captcha || code === PluginError.Cloudflare) &&
          attempt === maxRetries
        ) {
          const html = await this.fetchViaWebview(url);
          if (html) {
            assertNoChallenge(html, url, url);
            return html as T;
          }
        }

        throw error;
      }
    }
    // Should not reach here
    throw createPluginError(PluginError.NetworkError, { url });
  }

  /**
   * The hidden WebView never completes an interactive challenge on its own;
   * once the user passes it once, the app shares those cookies with fetchApi.
   */
  private async fetchViaWebview(url: string): Promise<string | undefined> {
    try {
      const result = await fetchViaWebview(url, {
        waitForSelector:
          'body, .entry-title, .novel-chapter-list, .entry-content.chapter-content',
        timeoutMs: 45000,
        settleMs: 2500,
        userAgent: WEBVIEW_USER_AGENT,
      });
      if (result.html && !isChallengeHtml(result.html)) return result.html;
      return undefined;
    } catch {
      return undefined;
    }
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const sort = showLatestNovels ? 'date' : filters?.sort?.value || 'date';
    const orderby = sort === 'title' ? 'title' : sort === 'id' ? 'id' : 'date';
    const order = sort === 'title' ? 'asc' : 'desc';
    const url =
      `${SITE}/wp-json/wp/v2/novel?per_page=${PER_PAGE}&page=${pageNo}` +
      `&orderby=${orderby}&order=${order}` +
      `&_fields=id,slug,link,title,featured_img,genres,tags,statuses,date`;
    const novels = await this.fetchJson<WpNovel[]>(url);
    return toItems(novels);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const slug =
      novelPath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || '';
    const fields =
      '_fields=id,slug,link,title,content,excerpt,featured_img,featured_media,genres,tags,statuses,date';
    const novelList = await this.fetchJson<WpNovel[]>(
      `${SITE}/wp-json/wp/v2/novel?slug=${encodeURIComponent(slug)}&${fields}`,
    );
    const novel = novelList[0];
    if (!novel) {
      throw createPluginError(PluginError.NovelNotFound, { url: novelPath });
    }

    const genreIds = new Set(novel.genres || []);
    // ponytail: REST exposes genre/tag IDs only; names resolved in one batch.
    const [genreList, tagList] = await Promise.all([
      this.fetchJson<{ id: number; name: string }[]>(
        `${SITE}/wp-json/wp/v2/genres?per_page=100&include=${(novel.genres || []).join(',')}&_fields=id,name`,
      ).catch(() => [] as { id: number; name: string }[]),
      this.fetchJson<{ id: number; name: string }[]>(
        `${SITE}/wp-json/wp/v2/tags?per_page=100&include=${(novel.tags || []).join(',')}&_fields=id,name`,
      ).catch(() => [] as { id: number; name: string }[]),
    ]);
    const genres = genreList
      .filter(g => genreIds.has(g.id))
      .map(g => g.name)
      .join(', ');
    const tagIds = new Set(novel.tags || []);
    const tags = tagList
      .filter(t => tagIds.has(t.id))
      .map(t => t.name)
      .join(', ');

    const summary = collapse(
      parseHTML(novel.excerpt?.rendered || '')
        .root()
        .text(),
    );
    const fullText = collapse(
      parseHTML(novel.content?.rendered || '')
        .root()
        .text(),
    );

    // Chapter list is only rendered in the novel page HTML.
    const html = await this.fetchHtml(
      `${SITE}/novel/${encodeURIComponent(slug)}/`,
    );
    const $ = parseHTML(html);

    const title =
      $('h1.entry-title').first().text().trim() ||
      novel.title.rendered ||
      'Tanpa Judul';
    const cover =
      $('img.wp-post-image').first().attr('src') || novel.featured_img || '';
    const badge = $('.status-badge').first().text().trim();
    const status = /complete/i.test(badge)
      ? NovelStatus.Completed
      : /hiatus/i.test(badge)
        ? NovelStatus.OnHiatus
        : /drop/i.test(badge)
          ? NovelStatus.Cancelled
          : /ongoing/i.test(badge)
            ? NovelStatus.Ongoing
            : statusFromClassList(novel.class_list);

    const chapters: Plugin.ChapterItem[] = [];
    let chapterNumber = 1;
    $('.novel-chapter-list ul.chapter-list li a').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (!href) return;
      const name = collapse($(el).text());
      const dateText = collapse($(el).find('.release-date').text());
      chapters.push({
        name,
        path: href.replace(SITE, ''),
        chapterNumber: chapterNumber++,
        releaseTime: toDate(dateText),
      });
    });

    return {
      name: title,
      path: novelPath,
      cover,
      summary: summary || fullText,
      status,
      genres: genres || tags,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.resolveUrl(chapterPath);
    const body = await this.fetchHtml(url);
    const $ = parseHTML(body);
    const content = $('.entry-content.chapter-content').first();
    if (!content.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    const html = sanitizeContent($, content, {
      baseUrl: url,
      remove: '.code-block, .pw-incontent, .adsbygoogle',
    });
    if (!html) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    // ponytail: drop the translator credit line; add back when readers complain.
    return html.replace(/<p[^>]*>\s*Translator:\s*Soafp\s*<\/p>/i, '');
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const url =
      `${SITE}/wp-json/wp/v2/novel?search=${encodeURIComponent(searchTerm)}` +
      `&per_page=${PER_PAGE}&page=${pageNo}` +
      `&_fields=id,slug,link,title,featured_img`;
    const novels = await this.fetchJson<WpNovel[]>(url);
    return toItems(novels);
  }

  resolveUrl = (path: string): string => {
    if (path.startsWith('http')) return path;
    return `${SITE}${path.startsWith('/') ? '' : '/'}${path}`;
  };
}

export default new SoafpPlugin();
