import { Parser } from 'htmlparser2';
import { fetchApi, FetchInit } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters } from '@libs/filterInputs';
import { storage } from '@libs/storage';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  httpError,
  isPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';
import { load } from 'cheerio';

const NOT_FOUND_TITLE_REGEX =
  /^(?:error\s*)?404\b|\b404\s*(?:error|not found|page not found)\b|\bpage not found\b/i;
const RATE_LIMIT_REGEX =
  /\b(?:you are being rate limited|too many requests)\b/i;
const ALERT_RATE_LIMIT_REGEX =
  /rate.?limit|too (?:many|fast)|wait\s+\d+|(?:every|in)\s+\d+\s*(?:sec|second|s\b)/i;
const APP_STORE_URL_REGEX =
  /^https?:\/\/(?:play\.google\.com|apps\.apple\.com)\//i;
const TITLE_TAG_REGEX = /<title[^>]*>([^<]*)<\/title>/i;
const IMG_TAG_REGEX = /<img\b/i;
const SCRIPT_TAG_REGEX = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_TAG_REGEX = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const HTML_COMMENT_REGEX = /<!--[\s\S]*?-->/g;
const HTML_TAG_REGEX = /<[^>]*>/g;
const NBSP_ENTITY_REGEX = /&nbsp;/gi;
const DOUBLE_QUOTE_REGEX = /"/g;
const COLLAPSE_WS_REGEX = /\s+/g;
const WORD_START_REGEX = /\b\w/g;
const DIGITS_REGEX = /\d+/;
const TOTAL_CHAPTERS_REGEX = /totalChapters:\s*(\d+)/;
const SOURCE_ID_REGEX = /sourceid=(\d+)/;
const ALERT_CALL_REGEX = /alert\((.*?)\)/;
const QUOTED_STRING_REGEX = /^(['"])(.*)\1$/;

const NOVEL_STATUS_MAP: Record<string, string> = {
  ongoing: NovelStatus.Ongoing,
  hiatus: NovelStatus.OnHiatus,
  dropped: NovelStatus.Cancelled,
  cancelled: NovelStatus.Cancelled,
  completed: NovelStatus.Completed,
};

enum ParsingState {
  Idle,
  Info,
  Cover,
  Author,
  Genres,
  Status,
  Hidden,
  Summary,
  Stopped,
  Chapter,
  ChapterList,
  NovelName,
  NovelList,
}

const SPAN_TITLE_STATE: Record<string, ParsingState> = {
  Genre: ParsingState.Genres,
  Author: ParsingState.Author,
  Status: ParsingState.Status,
};

const pickCoverAttr = (attribs: Record<string, string>): string | undefined => {
  const a = attribs['data-src'];
  if (a && !a.startsWith('data:')) return a;
  const b = attribs['data-cfsrc'];
  if (b && !b.startsWith('data:')) return b;
  const c = attribs['data-original'];
  if (c && !c.startsWith('data:')) return c;
  const d = attribs.src;
  if (d && !d.startsWith('data:')) return d;
  return undefined;
};

const escapeMap: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '\xA0': '&nbsp;',
  '\u200C': '',
};
const escapeHtmlRegex = /[&<>"'\xA0\u200C]/g;
const escapeHtml = (text: string) =>
  text.replace(escapeHtmlRegex, char => escapeMap[char]);

type ChapterOptionJsonItem = {
  chapter_id?: string;
  chapter_name?: string;
  url?: string;
  premium?: boolean;
  platinum?: boolean;
};

type ChapterOptionJsonResponse = {
  success?: boolean;
  chapters?: ChapterOptionJsonItem[];
};

type ReadNovelFullOptions = {
  lang?: string;
  versionIncrements?: number;
  latestPage: string;
  searchPage: string;
  chapterListing?: string;
  chapterParam?: string;
  chapterFormat?: 'json';
  hasLocked?: boolean;
  stripClasses?: string[];
  pageParam?: string;
  novelListing?: string;
  typeParam?: string;
  genreParam?: string;
  genreKey?: string;
  langParam?: string;
  urlLangCode?: string;
  searchKey?: string;
  postSearch?: boolean;
  noAjax?: boolean;
  noPages?: string[];
  pageAsPath?: boolean;
  customJs?: string;
  chapterListPaginated?: boolean;
  imageReferer?: boolean;
  listClass?: string;
};

export type ReadNovelFullMetadata = {
  id: string;
  sourceSite: string;
  sourceName: string;
  options: ReadNovelFullOptions;
  filters?: Filters;
};

export class ReadNovelFullPlugin implements Plugin.PluginBase {
  id: string;
  name: string;
  icon: string;
  site: string;
  version: string;
  options: ReadNovelFullOptions;
  filters?: Filters | undefined;
  pluginSettings?: Record<
    string,
    {
      value: boolean;
      label: string;
      type: 'Switch';
    }
  >;
  imageRequestInit?: Plugin.ImageRequestInit;
  private lastPage: { no: number; paths: string[] } | null = null;

  constructor(metadata: ReadNovelFullMetadata) {
    this.id = metadata.id;
    this.name = metadata.sourceName;
    this.icon = `multisrc/readnovelfull/${metadata.id.toLowerCase()}/icon.png`;
    this.site = metadata.sourceSite;
    const versionIncrements = metadata.options?.versionIncrements || 0;
    this.version = `2.3.${5 + versionIncrements}`;
    this.options = metadata.options;
    this.filters = metadata.filters;
    if (this.options?.hasLocked) {
      this.pluginSettings = {
        hideLocked: {
          value: false,
          label: 'Hide locked chapters',
          type: 'Switch',
        },
      };
    }
    if (this.options?.imageReferer) {
      this.imageRequestInit = {
        headers: {
          'Referer': this.site,
        },
      };
    }
  }

  lastSearch: number | null = null;
  searchInterval = 3400;

  private resolvePath(href: string): string {
    if (href.startsWith('/')) return href.substring(1);
    if (href.startsWith('http')) {
      const schemeEnd = href.indexOf('://');
      if (schemeEnd !== -1) {
        const pathStart = href.indexOf('/', schemeEnd + 3);
        if (pathStart === -1) return '';
        let pathEnd = href.length;
        const queryIdx = href.indexOf('?', pathStart + 1);
        if (queryIdx !== -1 && queryIdx < pathEnd) pathEnd = queryIdx;
        const hashIdx = href.indexOf('#', pathStart + 1);
        if (hashIdx !== -1 && hashIdx < pathEnd) pathEnd = hashIdx;
        return href.slice(pathStart + 1, pathEnd);
      }
    }
    return href;
  }

  private resolveCover(cover?: string): string | undefined {
    if (!cover) return undefined;
    return cover.startsWith('http') ? cover : new URL(cover, this.site).href;
  }

  async sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private throwIfErrorPage(
    html: string,
    url: string,
    notFoundCode?: PluginErrorCode,
  ): void {
    if (notFoundCode) {
      const titleMatch = html.match(TITLE_TAG_REGEX);
      const title = titleMatch ? titleMatch[1].trim() : '';
      if (title && NOT_FOUND_TITLE_REGEX.test(title)) {
        throw createPluginError(notFoundCode, { status: 404, url });
      }
    }
    if (RATE_LIMIT_REGEX.test(html)) {
      throw createPluginError(PluginError.RateLimited, { status: 429, url });
    }
  }

  private hasReadableContent(html: string): boolean {
    if (IMG_TAG_REGEX.test(html)) return true;
    return (
      html
        .replace(SCRIPT_TAG_REGEX, '')
        .replace(STYLE_TAG_REGEX, '')
        .replace(HTML_COMMENT_REGEX, '')
        .replace(HTML_TAG_REGEX, '')
        .replace(NBSP_ENTITY_REGEX, ' ')
        .trim().length > 0
    );
  }

  private checkAppStoreRedirect(responseUrl?: string): void {
    if (responseUrl && APP_STORE_URL_REGEX.test(responseUrl)) {
      throw createPluginError(PluginError.InvalidResponse, {
        message:
          'Site redirected to an app store; content is unavailable on the web.',
        url: responseUrl,
      });
    }
  }

  private async fetchHtml(
    url: string,
    options?: {
      fetchInit?: FetchInit;
      notFoundCode?: PluginErrorCode;
      allowNotFound?: boolean;
    },
  ): Promise<{ html: string; url: string; notFound: boolean }> {
    const response = await fetchApi(url, options?.fetchInit);
    if (options?.allowNotFound && response.status === 404) {
      return { html: '', url: response.url || url, notFound: true };
    }
    checkResponse(response, { notFoundCode: options?.notFoundCode });
    const responseUrl = response.url || url;
    this.checkAppStoreRedirect(responseUrl);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return { html, url: responseUrl, notFound: false };
  }

  private shouldHideLocked(): boolean {
    if (!this.options.hasLocked) return false;
    const raw = storage.get('hideLocked');
    return raw === true || raw === 'true';
  }

  private parseChapterOptionJson(
    body: string,
    responseUrl: string,
    hideLocked: boolean,
  ): Plugin.ChapterItem[] {
    let json: unknown = null;
    try {
      json = JSON.parse(body);
    } catch {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Source returned an unexpected chapter list.',
        url: responseUrl,
      });
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Source returned an unexpected chapter list.',
        url: responseUrl,
      });
    }
    const payload = json as ChapterOptionJsonResponse;
    if (payload.success === false || !Array.isArray(payload.chapters)) {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Source returned an unexpected chapter list.',
        url: responseUrl,
      });
    }
    const chapters: Plugin.ChapterItem[] = [];
    for (const item of payload.chapters) {
      if (!item || typeof item !== 'object') continue;
      const rawName = item.chapter_name?.trim();
      const rawUrl = item.url?.trim();
      if (!rawName || !rawUrl) continue;
      const isLocked = Boolean(item.premium || item.platinum);
      if (isLocked && hideLocked) continue;
      chapters.push({
        name: isLocked ? `🔒 ${rawName}` : rawName,
        path: this.resolvePath(rawUrl),
        releaseTime: null,
      });
    }
    return chapters;
  }

  private parseAjaxJson(
    body: string,
    responseUrl: string,
  ): { html: string; totalPage?: unknown } {
    let json: unknown = null;
    try {
      json = JSON.parse(body);
    } catch {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Source returned an unexpected chapter list.',
        url: responseUrl,
      });
    }
    if (
      !json ||
      typeof json !== 'object' ||
      Array.isArray(json) ||
      typeof (json as { html?: unknown }).html !== 'string'
    ) {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'Source returned an unexpected chapter list.',
        url: responseUrl,
      });
    }
    return json as { html: string; totalPage?: unknown };
  }

  parseNovels(html: string) {
    const novels: Plugin.NovelItem[] = [];
    let tempNovel: Partial<Plugin.NovelItem> = {};
    let depth: number;

    const { listClass } = this.options;
    const isListStart = (cls?: string) => {
      if (!cls) return false;
      if (listClass) {
        return (
          cls === listClass ||
          cls.startsWith(listClass + ' ') ||
          cls.endsWith(' ' + listClass) ||
          cls.includes(' ' + listClass + ' ')
        );
      }
      return cls.includes('archive') || cls === 'col-content'; // legacy behaviour
    };

    const stateStack: ParsingState[] = [ParsingState.Idle];
    const currentState = () => stateStack[stateStack.length - 1];
    const pushState = (state: ParsingState) => stateStack.push(state);
    const popState = () =>
      stateStack.length > 1 ? stateStack.pop() : currentState();

    const parser = new Parser({
      onopentag: (name, attribs) => {
        const state = currentState();
        if (
          isListStart(attribs.class) &&
          (!listClass || state === ParsingState.Idle)
        ) {
          pushState(ParsingState.NovelList);
          depth = 0;
        }

        if (
          state !== ParsingState.NovelList &&
          state !== ParsingState.NovelName
        )
          return;

        switch (name) {
          case 'img':
            {
              const cover = pickCoverAttr(attribs);
              const resolvedCover = this.resolveCover(cover);
              if (resolvedCover) {
                tempNovel.cover = resolvedCover;
              }
            }
            break;
          case 'h3':
            if (state === ParsingState.NovelList) {
              pushState(ParsingState.NovelName);
            }
            break;
          case 'a':
            if (state === ParsingState.NovelName) {
              const href = attribs.href;
              if (href) {
                tempNovel.path = this.resolvePath(href);
                tempNovel.name = attribs.title;
              }
            }
            break;
          case 'div':
            depth++;
            break;
          default:
            return;
        }
      },

      onclosetag: name => {
        const state = currentState();
        if (name === 'a' && state === ParsingState.NovelName) {
          if (tempNovel.name && tempNovel.path) {
            novels.push(tempNovel as Plugin.NovelItem);
          }
          tempNovel = {};
          popState();
        }
        if (name === 'div' && state === ParsingState.NovelList) {
          depth--;
          if (depth < 0) popState();
        }
      },
    });

    parser.write(html);
    parser.end();

    return novels;
  }

  // ===========================================================================
  //                              HELPERS (chapter-list pagination)
  // ===========================================================================

  parseChapterListFragment(
    html: string,
    startIndex: number,
  ): Plugin.ChapterItem[] {
    const chapters: Plugin.ChapterItem[] = [];
    let tempChapter: Partial<Plugin.ChapterItem> = {};
    let i = startIndex;
    let inChapter = false;

    const parser = new Parser({
      onopentag: (name, attribs) => {
        if (name === 'a' && attribs.href) {
          i++;
          inChapter = true;
          tempChapter.name = attribs.title || `Chapter ${i}`;
          tempChapter.releaseTime = null;
          tempChapter.chapterNumber = i;
          tempChapter.path = attribs.href.startsWith('/')
            ? attribs.href.substring(1)
            : attribs.href;
        }
      },
      onclosetag: name => {
        if (name === 'a' && inChapter) {
          if (tempChapter.name && tempChapter.path) {
            chapters.push(tempChapter as Plugin.ChapterItem);
          }
          tempChapter = {};
          inChapter = false;
        }
      },
    });

    parser.write(html);
    parser.end();
    return chapters;
  }

  async fetchAllChaptersViaJsonAjax(
    novelPath: string,
  ): Promise<Plugin.ChapterItem[]> {
    const pageSize = 40;
    const rateLimitState = { backoffUntil: 0 };

    const first = await this.fetchChapterPageWithRetry(
      novelPath,
      1,
      pageSize,
      rateLimitState,
    );

    const allChapters: Plugin.ChapterItem[] = [...first.chapters];

    if (first.totalPages > 1) {
      for (let page = 2; page <= first.totalPages; page++) {
        const result = await this.fetchChapterPageWithRetry(
          novelPath,
          page,
          pageSize,
          rateLimitState,
        );
        allChapters.push(...result.chapters);
      }
    }

    return allChapters;
  }

  private async fetchChapterPageWithRetry(
    novelPath: string,
    page: number,
    pageSize: number,
    rateLimitState: { backoffUntil: number },
  ): Promise<{ totalPages: number; chapters: Plugin.ChapterItem[] }> {
    const url = `${this.site}${novelPath}?ajax=chapters&page=${page}&pageSize=${pageSize}`;
    const maxAttempts = 3;
    let lastError: Error | undefined;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // Wait out any rate-limit cooldown before sending.
      const waitMs = rateLimitState.backoffUntil - Date.now();
      if (waitMs > 0) {
        await this.sleep(waitMs);
      }

      try {
        const result = await fetchApi(url);
        const responseUrl = result.url || url;
        if (result.ok) {
          this.checkAppStoreRedirect(responseUrl);
          const body = await result.text();
          assertNoChallenge(body, url, result.url);
          const json = this.parseAjaxJson(body, responseUrl);
          const chapters = this.parseChapterListFragment(
            json.html,
            (page - 1) * pageSize,
          );
          const totalPages = Number(json.totalPage) || 1;
          if (page < totalPages) {
            await this.sleep(150); // pacing delay — confirmed safe (zero 429s) across multiple runs/novels
          }
          return {
            totalPages,
            chapters,
          };
        }

        if (
          result.status === 401 ||
          result.status === 403 ||
          result.status === 404
        ) {
          checkResponse(result, { notFoundCode: PluginError.NovelNotFound });
        }

        lastError = httpError(result.status, undefined, responseUrl);

        if (result.status === 429) {
          if (attempt < maxAttempts - 1) {
            const retryAfterHeader = result.headers?.get?.('Retry-After');
            const parsed = retryAfterHeader ? Number(retryAfterHeader) : NaN;
            const retryAfterMs =
              Number.isFinite(parsed) && parsed > 0
                ? parsed * 1000
                : 3000 * (attempt + 1); // fallback: 3s, 6s, 9s
            const cooldownUntil = Date.now() + retryAfterMs;
            // Only extend the cooldown, never shorten it
            if (cooldownUntil > rateLimitState.backoffUntil) {
              rateLimitState.backoffUntil = cooldownUntil;
            }
          }
        } else if (attempt < maxAttempts - 1) {
          await this.sleep(800 * (attempt + 1));
        }
      } catch (err) {
        if (isPluginError(err)) {
          throw err;
        }
        lastError = createPluginError(PluginError.NetworkError, {
          message: err instanceof Error ? err.message : undefined,
          url,
        });
        if (attempt < maxAttempts - 1) {
          await this.sleep(800 * (attempt + 1));
        }
      }
    }

    throw lastError ?? createPluginError(PluginError.NetworkError, { url });
  }
  // ============================================================================================

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const {
      pageParam = 'page',
      novelListing,
      typeParam = 'type',
      latestPage,
      genreParam = 'category_novel',
      genreKey = 'id',
      langParam,
      urlLangCode,
      noPages = [],
      pageAsPath = false,
    } = this.options;

    // Skip Pagination for FWN & LR
    if (
      pageNo !== 1 &&
      !showLatestNovels &&
      !filters.genres.value.length &&
      noPages.length > 0 &&
      noPages.includes(filters.type.value)
    ) {
      return [];
    }

    let url = '';

    if (novelListing) {
      // URL structure with parameters
      const params = new URLSearchParams();

      if (showLatestNovels) {
        params.append(typeParam, latestPage);
      } else if (filters.genres.value.length) {
        params.append(typeParam, genreParam);
        params.append(genreKey, filters.genres.value);
      } else {
        params.append(typeParam, filters.type.value);
      }

      // Add language parameter if specified
      if (langParam && urlLangCode) {
        params.append(langParam, urlLangCode);
      }

      params.append(pageParam, pageNo.toString());
      url = `${this.site}${novelListing}?${params.toString()}`;
    } else {
      // URL structure with path segments
      const basePage = showLatestNovels
        ? latestPage
        : filters.genres.value.length
          ? filters.genres.value
          : filters.type.value;

      if (pageAsPath) {
        if (pageNo > 1) {
          url = `${this.site}${basePage}/${pageNo.toString()}`;
        } else {
          url = `${this.site}${basePage}`;
        }
      } else {
        url = `${this.site}${basePage}?${pageParam}=${pageNo.toString()}`;
      }
    }

    const { html, url: responseUrl } = await this.fetchHtml(url);
    const novels = this.parseNovels(html);
    if (novels.length === 0) {
      this.throwIfErrorPage(html, responseUrl, PluginError.NotFound);
    }
    const paths = novels.map(n => n.path);

    // If the previous and current page share the same novel items then return []
    const prev = this.lastPage;
    if (
      prev &&
      pageNo > prev.no &&
      prev.paths.length === paths.length &&
      prev.paths.every((p, i) => p === paths[i])
    ) {
      return [];
    }

    this.lastPage = { no: pageNo, paths };
    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const url = this.site + novelPath;
    const { html: body, url: responseUrl } = await this.fetchHtml(url, {
      notFoundCode: PluginError.NovelNotFound,
    });

    const novel: Partial<Plugin.SourceNovel> = {
      path: novelPath,
      chapters: [],
    };
    const summaryParts: string[] = [];
    const statusParts: string[] = [];
    const authorParts: string[] = [];
    const genreArray: string[] = [];
    const infoParts: string[] = [];
    const chapters: Plugin.ChapterItem[] = [];
    let novelId: string | null = null;
    let totalChapter: number | null = null;
    let novelTitle: string | null = null;
    let tempChapter: Partial<Plugin.ChapterItem> = {};
    let i = 0;
    let depth: number;

    const stateStack: ParsingState[] = [ParsingState.Idle];
    const currentState = () => stateStack[stateStack.length - 1];
    const pushState = (state: ParsingState) => stateStack.push(state);
    const popState = () =>
      stateStack.length > 1 ? stateStack.pop() : currentState();

    const parser = new Parser({
      onopentag: (name, attribs) => {
        const state = currentState();
        switch (name) {
          case 'div':
            switch (attribs.class) {
              case 'books':
              case 'm-imgtxt':
                pushState(ParsingState.Cover);
                return;
              case 'inner':
              case 'desc-text':
              case 'desc-text desc-text-collapsed':
                if (state === ParsingState.Cover) popState();
                pushState(ParsingState.Summary);
                break;
              case 'info':
                pushState(ParsingState.Info);
                depth = 0;
                break;
            }
            if (!this.options.noAjax && attribs.id === 'rating') {
              novelId = attribs['data-novel-id'];
            }
            if (attribs.id === 'indexListPage') {
              novelId = attribs['data-novel-id'];
              totalChapter = Number(attribs['data-total-chapters']);
            }
            if (state === ParsingState.Info) depth++;
            break;
          case 'img':
            if (state === ParsingState.Cover) {
              const cover = pickCoverAttr(attribs);
              const name = attribs.title;
              const resolvedCover = this.resolveCover(cover);
              if (resolvedCover) {
                novel.cover = resolvedCover;
              }
              if (name) {
                novel.name = name;
              } else {
                popState();
              }
            }
            break;
          case 'h3':
            if (state === ParsingState.Cover) {
              pushState(ParsingState.NovelName);
            }
            break;
          case 'span':
            if (state === ParsingState.Cover && attribs.title) {
              const newState = SPAN_TITLE_STATE[attribs.title];
              if (newState) pushState(newState);
            }
            if (attribs.class?.includes('disqus')) {
              novelTitle = attribs['data-disqus-identifier'];
            }
            break;
          case 'br':
            if (state === ParsingState.Summary) {
              summaryParts.push('\n');
            }
            break;
          case 'ul':
            if (attribs.class?.includes('info-meta')) {
              pushState(ParsingState.Info);
            }
            if (this.options.noAjax && attribs.id === 'idData') {
              pushState(ParsingState.ChapterList);
            }
            break;
          case 'a':
            if (attribs.class?.includes('set-case')) {
              novelId = attribs['data-articleid'];
            }
            if (state === ParsingState.ChapterList) {
              i++;
              const href = attribs.href;
              pushState(ParsingState.Chapter);

              tempChapter.name = attribs.title || `Chapter ${i}`;
              tempChapter.releaseTime = null;
              tempChapter.chapterNumber = i;
              tempChapter.path =
                href?.substring(1) ||
                novelPath.replace('.html', `/chapter-${i}.html`);
            }
            break;
          case 'script':
            pushState(ParsingState.Hidden);
            break;
        }
      },

      ontext: data => {
        const state = currentState();
        if (state === ParsingState.Idle) return;

        const text = data.trim();
        if (!text) return;

        switch (state) {
          case ParsingState.NovelName:
            novel.name = (novel.name || '') + text;
            break;
          case ParsingState.Summary:
            summaryParts.push(data);
            break;
          case ParsingState.Info:
            infoParts.push(text);
            break;
          case ParsingState.Genres:
            genreArray.push(data);
            break;
          case ParsingState.Author:
            authorParts.push(data);
            break;
          case ParsingState.Status:
            statusParts.push(text);
            break;
          case ParsingState.Hidden: {
            if (text.includes('window.chapterPagination')) {
              const totalMatch = text.match(TOTAL_CHAPTERS_REGEX);
              if (totalMatch) totalChapter = Number(totalMatch[1]);
            } else if (text.includes('sourceid')) {
              const sourceMatch = text.match(SOURCE_ID_REGEX);
              if (sourceMatch) novelId = sourceMatch[1];
            }
            break;
          }
        }
      },

      onclosetag: name => {
        const state = currentState();
        switch (name) {
          case 'div':
            switch (state) {
              case ParsingState.Info:
                depth--;
                infoParts.push('\n');
                if (depth < 0) {
                  popState();
                }
                break;
              case ParsingState.Genres:
              case ParsingState.Author:
              case ParsingState.Status:
              case ParsingState.Summary:
                popState();
                break;
            }
            break;
          case 'h3':
            if (state === ParsingState.NovelName) {
              popState();
            }
            break;
          case 'a':
            if (state === ParsingState.Chapter) {
              if (tempChapter.name && tempChapter.path) {
                chapters.push(tempChapter as Plugin.ChapterItem);
              }
              tempChapter = {};
              popState();
            }
            break;
          case 'li':
            if (state === ParsingState.Info) {
              infoParts.push('\n');
            }
            break;
          case 'ul':
            switch (state) {
              case ParsingState.Info:
              case ParsingState.ChapterList:
                popState();
                break;
            }
            break;
          case 'script':
            if (state === ParsingState.Hidden) popState();
            break;
          default:
            return;
        }
      },

      onend: () => {
        if (infoParts.length) {
          // Split into lines by the '\n' tokens, keeping each line's
          // text nodes separate: joining them first would glue
          // multi-element values (e.g. genre chips) into one blob.
          const lines: string[][] = [];
          let currentLine: string[] = [];
          for (const part of infoParts) {
            if (part === '\n') {
              lines.push(currentLine);
              currentLine = [];
            } else {
              currentLine.push(part);
            }
          }
          if (currentLine.length) lines.push(currentLine);

          lines.forEach(tokens => {
            const line = tokens.join('').trim();
            if (!line.includes(':')) return;
            const colonIdx = line.indexOf(':');
            const detailName = line.slice(0, colonIdx).trim().toLowerCase();
            const rest = line.slice(colonIdx + 1);

            let detail: string;
            if (detailName === 'genre') {
              // Genre chips arrive as separate text nodes; keep them
              // as separate items instead of gluing them together.
              const labelIdx = tokens.findIndex(t => t.includes(':'));
              const labelToken = tokens[labelIdx] ?? '';
              const labelRest = labelToken
                .slice(labelToken.indexOf(':') + 1)
                .trim();
              const items = [
                ...(labelRest
                  ? labelRest
                      .split(',')
                      .map(g => g.trim())
                      .filter(Boolean)
                  : []),
                ...tokens
                  .slice(labelIdx + 1)
                  .map(t => t.trim())
                  .filter(Boolean),
              ];
              detail = items.join(', ');
            } else {
              detail = rest
                .split(',')
                .map(g => g.trim())
                .join(', ');
            }

            switch (detailName) {
              case 'author':
                novel.author = detail;
                break;
              case 'genre':
                novel.genres = detail;
                break;
              case 'status':
                novel.status =
                  NOVEL_STATUS_MAP[detail.toLowerCase()] ?? NovelStatus.Unknown;
                break;
              default:
                return;
            }
          });

          if (!novelId) {
            const idMatch = novelPath.match(DIGITS_REGEX);
            novelId = idMatch ? idMatch[0] : null;
          }
        } else {
          novel.genres = genreArray
            .map(g => g.trim())
            .filter(Boolean)
            .join(', ');
          novel.author = authorParts.join('').trim();
          novel.status = statusParts
            .join('')
            .toLowerCase()
            .replace(WORD_START_REGEX, char => char.toUpperCase());
        }
        novel.summary = summaryParts.join('\n\n').trim();
      },
    });

    parser.write(body);
    parser.end();

    if (!novel.name && chapters.length === 0) {
      this.throwIfErrorPage(body, responseUrl, PluginError.NovelNotFound);
      if (!novel.cover && !novel.summary) {
        throw createPluginError(PluginError.InvalidResponse, {
          url: responseUrl,
        });
      }
    }

    if (this.options.chapterListPaginated) {
      novel.chapters = await this.fetchAllChaptersViaJsonAjax(novelPath);
    } else if (this.options.noAjax && chapters.length > 0 && !totalChapter) {
      novel.chapters = chapters;
    } else if (novelId !== null) {
      const chapterListing =
        this.options.chapterListing || 'ajax/chapter-archive';
      const ajaxParam = this.options.chapterParam || 'novelId';
      const params = new URLSearchParams({ [ajaxParam]: novelId });
      if (this.options.chapterFormat) {
        params.set('format', this.options.chapterFormat);
      }

      let chaptersUrl: string;
      let fetchOptions: FetchInit | undefined;

      if (totalChapter) {
        chaptersUrl = `${this.site}${chapterListing}`;
        params.set('acode', novelTitle || novelPath.split('/').pop()!);
        params.set('cid', String(Math.floor(Math.random() * totalChapter)));
        fetchOptions = {
          method: 'POST',
          body: params.toString(),
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
          },
        };
      } else {
        chaptersUrl = `${this.site}${chapterListing}?${params.toString()}`;
        if (this.options.chapterFormat === 'json') {
          fetchOptions = {
            headers: {
              Accept: 'application/json',
            },
          };
        }
      }

      const { html: ajaxBody, url: ajaxResponseUrl } = await this.fetchHtml(
        chaptersUrl,
        { fetchInit: fetchOptions, notFoundCode: PluginError.NovelNotFound },
      );
      const trimmedAjax = ajaxBody.trim();
      const hideLocked = this.shouldHideLocked();

      if (
        this.options.chapterFormat === 'json' &&
        (trimmedAjax.startsWith('{') || trimmedAjax.startsWith('['))
      ) {
        novel.chapters = this.parseChapterOptionJson(
          trimmedAjax,
          ajaxResponseUrl,
          hideLocked,
        );
      } else {
        const ajaxHtml =
          trimmedAjax.startsWith('{') || trimmedAjax.startsWith('[')
            ? this.parseAjaxJson(trimmedAjax, ajaxResponseUrl).html
            : ajaxBody;
        const ajaxChapters: Plugin.ChapterItem[] = [];
        let tempAjaxChapter: Partial<Plugin.ChapterItem> = {};
        let isLockedChapter = false;
        let sawLockedChapter = false;

        const ajaxParser = new Parser({
          onopentag: (name, attribs) => {
            let chapterHref: string | undefined;
            let initialName: string | undefined;

            if (name === 'a' && attribs.href) {
              chapterHref = attribs.href;
              initialName = attribs.title || '';
              isLockedChapter = false;
              pushState(ParsingState.Chapter);
            } else if (name === 'option' && attribs.value) {
              chapterHref = attribs.value;
              initialName = '';
              isLockedChapter = false;
              pushState(ParsingState.Chapter);
            } else if (
              this.options.hasLocked &&
              currentState() === ParsingState.Chapter
            ) {
              const cls = attribs.class || '';
              if (
                cls.includes('chapter-tier-badge--premium') ||
                cls.includes('chapter-tier-badge--platinum') ||
                cls.includes('chapter-list-flag--premium')
              ) {
                isLockedChapter = true;
              }
            }

            if (chapterHref !== undefined) {
              tempAjaxChapter.path = this.resolvePath(chapterHref);
              tempAjaxChapter.name = initialName;
            }
          },

          ontext: data => {
            if (
              currentState() !== ParsingState.Chapter ||
              tempAjaxChapter.name
            ) {
              return;
            }
            const text = data.trim();
            if (text) {
              tempAjaxChapter.name = text;
            }
          },

          onclosetag: name => {
            if (
              (name === 'a' || name === 'option') &&
              currentState() === ParsingState.Chapter
            ) {
              if (tempAjaxChapter.name && tempAjaxChapter.path) {
                if (this.options.hasLocked && isLockedChapter) {
                  sawLockedChapter = true;
                }
                if (!(
                  this.options.hasLocked &&
                  isLockedChapter &&
                  hideLocked
                )) {
                  const trimmedName = tempAjaxChapter.name.trim();
                  tempAjaxChapter.name =
                    this.options.hasLocked && isLockedChapter
                      ? `🔒 ${trimmedName}`
                      : trimmedName;
                  tempAjaxChapter.releaseTime = null;
                  ajaxChapters.push(tempAjaxChapter as Plugin.ChapterItem);
                }
              }
              tempAjaxChapter = {};
              isLockedChapter = false;
              popState();
            }
          },
        });

        ajaxParser.write(ajaxHtml);
        ajaxParser.end();
        if (ajaxChapters.length === 0 && !sawLockedChapter) {
          this.throwIfErrorPage(
            ajaxHtml,
            ajaxResponseUrl,
            PluginError.NovelNotFound,
          );
          if (totalChapter && totalChapter > 0) {
            throw createPluginError(PluginError.InvalidResponse, {
              message: `Source reported ${totalChapter} chapters but returned none.`,
              url: ajaxResponseUrl,
            });
          }
        }
        novel.chapters = ajaxChapters;
      }
    }

    return novel as Plugin.SourceNovel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.site + chapterPath;
    const { html: rawHtml, url: responseUrl } = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    let html = rawHtml;
    if (this.options?.customJs) {
      try {
        const $ = load(html);
        // CustomJS HERE
        html = $.html();
      } catch (error) {
        console.error('Error executing customJs:', error);
        throw error;
      }
    }

    const stripClasses = this.options.stripClasses;
    let depth: number;
    let depthHide: number;
    const chapterHtml: string[] = [];
    let skipClosingTag = false;
    let currentTagToSkip = '';

    const stateStack: ParsingState[] = [ParsingState.Idle];
    const currentState = () => stateStack[stateStack.length - 1];
    const pushState = (state: ParsingState) => stateStack.push(state);
    const popState = () =>
      stateStack.length > 1 ? stateStack.pop() : currentState();

    const parser = new Parser({
      onopentag(name, attribs) {
        const state = currentState();
        switch (state) {
          case ParsingState.Idle: {
            const attrib = attribs.class?.trim();
            if (
              attrib === 'txt' ||
              attribs.id === 'chr-content' ||
              attribs.id === 'chapter-content'
            ) {
              pushState(ParsingState.Chapter);
              depth = 0;
            }
            break;
          }
          case ParsingState.Chapter: {
            const attrib = attribs.class?.trim();
            const shouldHide =
              name === 'sub' ||
              name === 'iframe' ||
              (name === 'div' &&
                Boolean(
                  attrib &&
                  (attrib.includes('unlock-buttons') || attrib.includes('ads')),
                )) ||
              Boolean(
                stripClasses &&
                attrib &&
                stripClasses.some(cls => attrib.includes(cls)),
              );
            if (shouldHide) {
              pushState(ParsingState.Hidden);
              depthHide = 0;
            } else if (name === 'div') {
              depth++;
            }
            break;
          }
          case ParsingState.Hidden:
            depthHide++;
            break;
          default:
            return;
        }

        if (currentState() === ParsingState.Chapter) {
          const attrKeys = Object.keys(attribs);

          if (attrKeys.length === 0) {
            chapterHtml.push(`<${name}>`);
          } else {
            let hasNonEmptyAttr = false;
            let attrString = '';
            for (const key of attrKeys) {
              const val = attribs[key];
              if (val.trim() !== '') {
                hasNonEmptyAttr = true;
              }
              attrString += ` ${key}="${val.replace(DOUBLE_QUOTE_REGEX, '&quot;')}"`;
            }

            if (!hasNonEmptyAttr) {
              // Handle tags with empty attributes as text content
              // eg: novel/rising-up-from-a-nobleman-to-intergalactic-warlord/chapter-184
              skipClosingTag = true;
              currentTagToSkip = name;
              const uppercaseName = name.replace(WORD_START_REGEX, char =>
                char.toUpperCase(),
              );
              chapterHtml.push(
                escapeHtml(`<${uppercaseName} ${attrKeys.join(' ')}>`),
              );
            } else {
              chapterHtml.push(`<${name}${attrString}>`);
            }
          }
        }
      },

      ontext(text) {
        if (currentState() === ParsingState.Chapter) {
          chapterHtml.push(escapeHtml(text).replace(COLLAPSE_WS_REGEX, ' '));
        }
      },

      onclosetag(name) {
        const state = currentState();

        if (state === ParsingState.Hidden) {
          depthHide--;
          if (depthHide < 0) {
            popState();
          }
          return;
        }

        if (state !== ParsingState.Chapter) {
          return;
        }

        if (!parser['isVoidElement'](name)) {
          if (skipClosingTag && name === currentTagToSkip) {
            skipClosingTag = false;
            currentTagToSkip = '';
          } else {
            chapterHtml.push(`</${name}>`);
          }
        }

        if (name === 'div') {
          depth--;
          if (depth < 0) {
            pushState(ParsingState.Stopped);
            parser.pause();
          }
        }
      },
    });

    parser.write(html);
    parser.end();

    const content = chapterHtml.join('');
    if (!this.hasReadableContent(content)) {
      this.throwIfErrorPage(html, responseUrl, PluginError.ChapterNotFound);
      throw createPluginError(PluginError.EmptyContent, {
        url: responseUrl,
      });
    }
    return content;
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    const now = Date.now();
    if (this.lastSearch) {
      const elapsed = now - this.lastSearch;
      if (elapsed < this.searchInterval) {
        await this.sleep(this.searchInterval - elapsed);
      }
    }

    const {
      pageParam = 'page',
      searchKey = 'keyword',
      postSearch,
      langParam,
      urlLangCode,
      searchPage,
    } = this.options;

    const params = new URLSearchParams({
      [searchKey]: searchTerm,
      ...(langParam && urlLangCode && { [langParam]: urlLangCode }),
      ...(!postSearch && { [pageParam]: page.toString() }),
    });

    const url = `${this.site}${searchPage}${!postSearch ? `?${params.toString()}` : ''}`;

    const fetchOptions: FetchInit | undefined = postSearch
      ? {
          method: 'POST',
          body: params.toString(),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
      : undefined;

    let html: string;
    let responseUrl: string;
    try {
      const res = await this.fetchHtml(url, {
        fetchInit: fetchOptions,
        allowNotFound: page > 1,
      });
      if (res.notFound) return [];
      html = res.html;
      responseUrl = res.url;
    } finally {
      this.lastSearch = Date.now();
    }

    // Check for alert error messages, ported over from cheerio
    const rawAlert = html.match(ALERT_CALL_REGEX)?.[1]?.trim() || '';
    const alertText = rawAlert.replace(QUOTED_STRING_REGEX, '$2').trim();
    if (alertText) {
      const isRateLimit = ALERT_RATE_LIMIT_REGEX.test(alertText);
      throw createPluginError(
        isRateLimit ? PluginError.RateLimited : PluginError.InvalidResponse,
        {
          status: isRateLimit ? 429 : undefined,
          message: alertText,
          url: responseUrl,
        },
      );
    }

    const novels = this.parseNovels(html);
    if (novels.length === 0) {
      this.throwIfErrorPage(
        html,
        responseUrl,
        page === 1 ? PluginError.NotFound : undefined,
      );
    }
    return novels;
  }
}
