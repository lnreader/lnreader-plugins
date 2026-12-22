import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { sanitizeContent, sanitizeHtml } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  isChallengeHtml,
  type PluginErrorCode,
} from '@libs/pluginError';

// `.tldariinggrissendiribrojangancopy` is the site's own obfuscated content wrapper class, not a typo — keep it in sync with the live markup.
const CHAPTER_CONTENT_SELECTORS = [
  '.tldariinggrissendiribrojangancopy .entry-content',
  '.entry-content',
];

// Hermes has no atob/TextDecoder, so base64 and UTF-8 are decoded by hand.
const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64ToBytes(input: string): number[] {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = ((buffer << 6) | BASE64_CHARS.indexOf(char)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}
function utf8Decode(bytes: number[]): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    let cp: number;
    if (b < 0x80) {
      cp = b;
    } else if (b >= 0xf0) {
      cp =
        ((b & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
    } else if (b >= 0xe0) {
      cp =
        ((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    } else {
      cp = ((b & 0x1f) << 6) | (bytes[i++] & 0x3f);
    }
    if (cp > 0xffff) {
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

// Promo paragraph the site injects into chapter bodies; rewordings only need updating here.
const PROMO_TEXT = 'Baca novel lain di sakuranovel';
// Trailing site watermark, e.g. "——–Sakuranovel.id——–".
const WATERMARK_RE = /^[\s\-–—]*sakuranovel\.id[\s\-–—]*$/i;

// Oxygen Builder layouts do not always render `.entry-content`, so fall back
// to the block holding the most paragraph text and the least link text. Ties
// go to the tighter container, so a wrapper never swallows the sidebar.
function pickProseBlock(
  loadedCheerio: CheerioAPI,
): ReturnType<CheerioAPI> | undefined {
  let best: ReturnType<CheerioAPI> | undefined;
  let bestScore = 0;
  loadedCheerio('article, main, section, div').each((_, el) => {
    const node = loadedCheerio(el);
    const para = node
      .find('p')
      .toArray()
      .reduce((n, p) => n + loadedCheerio(p).text().trim().length, 0);
    const link = node
      .find('a')
      .toArray()
      .reduce((n, a) => n + loadedCheerio(a).text().trim().length, 0);
    const text = node.text().replace(/\s+/g, ' ').trim().length;
    // Prose usually arrives as <p>; some layouts emit <br> instead.
    const prose =
      para >= 400 ? para : text >= 800 && link < text * 0.2 ? text : 0;
    if (!prose) return;
    const score =
      prose - link * 3 + node.find('img').length * 20 - (text - prose) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  });
  return best;
}

// Cloudflare treats the app's default `; wv)` WebView UA more harshly than a
// regular Chrome Android UA, so the hidden WebView presents the latter.
const WEBVIEW_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

class SakuraNovel implements Plugin.PluginBase {
  id = 'sakura.id';
  name = 'SakuraNovel';
  icon = 'src/id/sakuranovel/icon.png?v=4';
  site = 'https://sakuranovel.id/';
  version = '1.1.3';
  imageRequestInit: Plugin.ImageRequestInit = {
    headers: {
      Referer: this.site,
    },
  };

  private async resolveCoverAsDataUri(url: string): Promise<string> {
    if (!url || !url.startsWith('http') || url.startsWith('data:')) return url;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    try {
      const controller =
        typeof AbortController !== 'undefined' ? new AbortController() : null;
      timeout = controller ? setTimeout(() => controller.abort(), 4000) : null;
      const res = await fetchApi(url, {
        headers: { Referer: this.site },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) return url;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) return url;
      const blob = await res.blob();
      return await new Promise<string>(resolve => {
        const FileReaderClass =
          typeof FileReader !== 'undefined'
            ? FileReader
            : (globalThis as unknown as { FileReader?: typeof FileReader })
                .FileReader;
        if (!FileReaderClass) return resolve(url);
        const fr = new FileReaderClass();
        fr.onloadend = () => {
          resolve(typeof fr.result === 'string' ? fr.result : url);
        };
        fr.onerror = () => resolve(url);
        fr.readAsDataURL(blob);
      });
    } catch {
      return url;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async resolveNovelsCovers(
    novels: Plugin.NovelItem[],
  ): Promise<Plugin.NovelItem[]> {
    await Promise.all(
      novels.map(async novel => {
        if (novel.cover && novel.cover.startsWith('http')) {
          novel.cover = await this.resolveCoverAsDataUri(novel.cover);
        }
      }),
    );
    return novels;
  }

  private async fetchHtml(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    try {
      const result = await fetchApi(url);
      const body = await result.text();
      assertNoChallenge(body, url, result.url);
      checkResponse(result, options);
      return body;
    } catch (error) {
      const code = (error as { code?: PluginErrorCode }).code;
      if (code === PluginError.Captcha || code === PluginError.Cloudflare) {
        const html = await this.fetchViaWebview(url);
        if (html) {
          assertNoChallenge(html, url, url);
          return html;
        }
      }
      throw error;
    }
  }

  /**
   * ponytail: the WebView never completes an interactive challenge on its own;
   * once the user passed it once, the app shares those cookies with fetchApi.
   */
  private async fetchViaWebview(url: string): Promise<string | undefined> {
    try {
      const result = await fetchViaWebview(url, {
        // `article` also matches the theme sidebar, so it can resolve while
        // the challenge is still rendering; give the page time to settle.
        waitForSelector:
          '#chapter-content, #chapter-reader, article, .entry-content, .series-synops',
        timeoutMs: 45000,
        settleMs: 2500,
        userAgent: WEBVIEW_USER_AGENT,
      });
      // The hidden WebView reports ok=false when the selector never matches
      // (e.g. the layout changed), yet still returns the fully loaded HTML.
      // Keep it whenever it is not a challenge page.
      if (result.html && !isChallengeHtml(result.html)) return result.html;
      return undefined;
    } catch {
      return undefined;
    }
  }

  parseNovels(loadedCheerio: CheerioAPI) {
    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('.flexbox2-item').each((i, el) => {
      const novelName = loadedCheerio(el)
        .find('.flexbox2-title span')
        .first()
        .text();
      const novelCover = loadedCheerio(el).find('img').attr('src');
      const novelUrl = loadedCheerio(el)
        .find('.flexbox2-content > a')
        .attr('href');

      if (!novelUrl) return;

      novels.push({
        name: novelName,
        cover: novelCover,
        path: novelUrl.replace(this.site, ''),
      });
    });

    return novels;
  }

  async popularNovels(
    page: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const sort = showLatestNovels ? 'update' : filters?.sort?.value || 'rating';
    let link = `${this.site}advanced-search/page/${page}/?title&author&yearx`;
    link += `&status=${filters?.status?.value || ''}`;
    link += `&type=${filters?.type?.value || ''}`;
    link += `&order=${sort}`;

    if (filters?.lang?.value?.length)
      link += filters.lang.value.map(i => `&country[]=${i}`).join('');
    if (filters?.genre?.value?.length)
      link += filters.genre.value.map(i => `&genre[]=${i}`).join('');

    const body = await this.fetchHtml(link);

    const loadedCheerio = parseHTML(body);
    return await this.resolveNovelsCovers(this.parseNovels(loadedCheerio));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const body = await this.fetchHtml(this.site + novelPath, {
      notFoundCode: PluginError.NovelNotFound,
    });

    const loadedCheerio = parseHTML(body);
    loadedCheerio('.series-synops div').remove();

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: loadedCheerio('.series-title h2').text().trim() || 'Untitled',
      cover: loadedCheerio('.series-thumb img').attr('src'),
      author: loadedCheerio(".series-infolist > li b:contains('Author') +")
        .text()
        .trim(),
      status: loadedCheerio('.status').text().trim(),
      summary: loadedCheerio('.series-synops').text().trim(),
      chapters: [],
    };

    novel.genres = loadedCheerio('.series-genres')
      .children('a')
      .map((i, el) => loadedCheerio(el).text())
      .toArray()
      .join(',');

    const imageTitle = novel.cover
      ?.split('/')
      .pop()
      ?.split('-')
      .join(' ')
      .split('.')[0];
    const chapterTitle = novel.name
      .replace(/\(LN\)|\(WN\)/, '')
      .split(',')[0]
      .trim();
    const chapter: Plugin.ChapterItem[] = [];

    loadedCheerio('.series-flexright li').each((i, el) => {
      const chapterName = loadedCheerio(el)
        .find('a span')
        .first()
        .text()
        .replace(chapterTitle, '')
        .replace(imageTitle!, '')
        .replace(/Bahasa Indonesia/, '')
        .replace(/\s+/g, ' ')
        .trim();

      const releaseDate = loadedCheerio(el)
        .find('.date')
        .text()
        .trim()
        .split('/')
        .map(x => Number(x));

      const chapterUrl = loadedCheerio(el).find('a').attr('href');

      if (!chapterUrl) return;

      chapter.push({
        name: chapterName,
        releaseTime: new Date(
          releaseDate[2],
          releaseDate[1],
          releaseDate[0],
        ).toISOString(),
        path: chapterUrl.replace(this.site, ''),
      });
    });

    if (novel.cover && novel.cover.startsWith('http')) {
      novel.cover = await this.resolveCoverAsDataUri(novel.cover);
    }

    novel.chapters = chapter.reverse();

    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = /^https?:\/\//i.test(chapterPath)
      ? chapterPath
      : this.site + chapterPath.replace(/^\/+/, '');

    // Full chapter lives only on the page itself (REST content is empty;
    // excerpt is just the opening). Scraping goes through fetchHtml, which
    // falls back to WebView when Cloudflare blocks the request.
    const scrape = (html: string): string | undefined => {
      const loadedCheerio = parseHTML(html);
      loadedCheerio(
        'script, style, ins, noscript, nav, header, footer, aside, form',
      ).remove();
      // Live chapter pages embed the body as base64 in
      // `#chapter-content[data-content]`; the classic selectors below do not
      // match the current markup.
      const base64Content =
        loadedCheerio('#chapter-content').attr('data-content');
      if (base64Content) {
        const decoded = utf8Decode(base64ToBytes(base64Content));
        if (decoded.trim()) {
          const frag = parseHTML(decoded);
          const paragraphs = frag('p')
            .map((i, el) => {
              const para = frag(el);
              const text = para.text();
              if (text.includes(PROMO_TEXT) || WATERMARK_RE.test(text.trim()))
                return '';
              return para.toString();
            })
            .get()
            .join('');
          if (paragraphs.trim()) {
            return sanitizeHtml(paragraphs, { baseUrl: url });
          }
        }
      }
      for (const selector of CHAPTER_CONTENT_SELECTORS) {
        const content = loadedCheerio(selector).first();
        if (!content.length) continue;
        content.find(`p:contains('${PROMO_TEXT}')`).remove();
        const chapterText = sanitizeContent(loadedCheerio, content, {
          baseUrl: url,
        });
        if (chapterText) return chapterText;
      }
      const generic = pickProseBlock(loadedCheerio);
      if (generic) {
        generic.find(`p:contains('${PROMO_TEXT}')`).remove();
        const chapterText = sanitizeContent(loadedCheerio, generic, {
          baseUrl: url,
        });
        if (chapterText) return chapterText;
      }
      const paragraphs = loadedCheerio('p.ds-markdown-paragraph')
        .map((i, el) => {
          const para = loadedCheerio(el);
          if (para.text().includes(PROMO_TEXT)) return '';
          return para.toString();
        })
        .get()
        .join('');
      if (paragraphs.trim()) return sanitizeHtml(paragraphs, { baseUrl: url });
      const legacy = loadedCheerio('.entry-pagination')
        .first()
        .nextUntil('.entry-pagination')
        .filter((i, el) => {
          const sibling = loadedCheerio(el);
          return !!sibling.text().trim() || sibling.find('img').length > 0;
        })
        .first();
      legacy.find(`p:contains('${PROMO_TEXT}')`).remove();
      const legacyInner = legacy.find('div').first();
      const legacyInnerClass = legacyInner.attr('class');
      if (
        legacyInnerClass &&
        !legacyInner.text().trim() &&
        !legacyInner.find('img').length
      )
        legacy.find(`.${legacyInnerClass.split(' ')[0]}`).remove();
      return sanitizeContent(loadedCheerio, legacy, { baseUrl: url });
    };

    // fetchHtml already falls back to the hidden WebView on a challenge.
    // Never substitute the REST excerpt: it is only the chapter opening and
    // silently truncates the text. A clear Captcha error lets the app offer
    // "Open in WebView", after which the shared cookies let this path work.
    const body = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });

    const scraped = scrape(body);
    if (scraped) return scraped;

    throw createPluginError(PluginError.EmptyContent, { url });
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}page/${page}/?s=${encodeURIComponent(searchTerm.trim())}`;
    const body = await this.fetchHtml(url, { search: true });

    const loadedCheerio = parseHTML(body);
    return await this.resolveNovelsCovers(this.parseNovels(loadedCheerio));
  }

  filters = {
    status: {
      value: '',
      label: 'Status',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
      ],
      type: FilterTypes.Picker,
    },
    type: {
      value: '',
      label: 'Type',
      options: [
        { label: 'All', value: '' },
        { label: 'Web Novel', value: 'Web+Novel' },
        { label: 'Light Novel', value: 'Light+Novel' },
      ],
      type: FilterTypes.Picker,
    },
    sort: {
      value: 'rating',
      label: 'Order By',
      options: [
        { label: 'A-Z', value: 'title' },
        { label: 'Z-A', value: 'titlereverse' },
        { label: 'Latest Update', value: 'update' },
        { label: 'Latest Added', value: 'latest' },
        { label: 'Popular', value: 'popular' },
        { label: 'Rating', value: 'rating' },
      ],
      type: FilterTypes.Picker,
    },
    lang: {
      value: ['china', 'jepang', 'korea', 'unknown'],
      label: 'Country',
      options: [
        { label: 'China', value: 'china' },
        { label: 'Jepang', value: 'jepang' },
        { label: 'Korea', value: 'korea' },
        { label: 'Unknown', value: 'unknown' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
    genre: {
      value: [],
      label: 'Genres',
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adult', value: 'adult' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Horror', value: 'horror' },
        { label: 'Josei', value: 'josei' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Smut', value: 'smut' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
  } satisfies Filters;
}

export default new SakuraNovel();
