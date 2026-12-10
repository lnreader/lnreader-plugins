import { CheerioAPI, load as parseHTML } from 'cheerio';
import * as fetchLib from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';

const { fetchApi } = fetchLib;

const base64Chars =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeBase64Utf8 = (input: string): string => {
  const clean = input.replace(/=+$/, '');
  let bits = 0;
  let bitCount = 0;
  let escaped = '';
  for (let i = 0; i < clean.length; i++) {
    const index = base64Chars.indexOf(clean.charAt(i));
    if (index < 0) continue;
    bits = (bits << 6) | index;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      const byte = (bits >> bitCount) & 0xff;
      escaped += '%' + ('0' + byte.toString(16)).slice(-2);
    }
  }
  try {
    return decodeURIComponent(escaped);
  } catch {
    return '';
  }
};

class NovelRingan implements Plugin.PluginBase {
  id = 'novelringan.com';
  name = 'NovelRingan';
  icon = 'src/id/novelringan/icon.png?v=4';
  site = 'https://novelringan.com/';
  version = '1.1.9';
  coverUriPrefix = 'https://i0.wp.com/novelringan.com/wp-content/uploads/';

  private resolveCover(sxrx?: string): string | undefined {
    const clean = sxrx?.trim().replace(/^\/+/, '');
    if (!clean) return undefined;
    const origUrl = `${this.site}wp-content/uploads/${clean}`;
    // novelringan.com obfuscates `/flip-` covers by flipping vertically and shifting hue by -120deg.
    // Restore via wsrv.nl (`&flip&hue=120` for `/flip-`, `&flop` for `/flop-`).
    if (clean.includes('/flip-') || clean.startsWith('flip-')) {
      return `https://wsrv.nl/?url=${encodeURIComponent(origUrl)}&flip&hue=120`;
    }
    if (clean.includes('/flop-') || clean.startsWith('flop-')) {
      return `https://wsrv.nl/?url=${encodeURIComponent(origUrl)}&flop`;
    }
    return `${this.coverUriPrefix}${clean}`;
  }

  private async fetchHtml(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    let retried = false;

    for (;;) {
      try {
        const result = await fetchApi(url);
        const body = await result.text();
        assertNoChallenge(body, url, result.url);
        checkResponse(result, options);
        return body;
      } catch (error) {
        const code = (error as { code?: PluginErrorCode }).code;
        const status = (error as { status?: number }).status;

        // The site intermittently answers 429/5xx under load.
        const transient =
          code === PluginError.RateLimited ||
          (status !== undefined && status >= 500);
        if (!retried && transient) {
          retried = true;
          await new Promise(resolve => setTimeout(resolve, 1200));
          continue;
        }

        // Cloudflare keeps the page behind an interactive check; only the
        // app's WebView can pass it, and it shares the cookies afterwards.
        // A challenge page surfaces as Captcha, a hard 403 as Cloudflare.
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
  }

  /**
   * ponytail: the WebView never completes an interactive challenge on its own;
   * once the user passed it once, the app shares those cookies with fetchApi.
   */
  private async fetchViaWebview(url: string): Promise<string | undefined> {
    const viaWebview = (
      fetchLib as {
        fetchViaWebview?: (
          url: string,
          options?: {
            waitForSelector?: string;
            timeoutMs?: number;
            settleMs?: number;
            userAgent?: string;
          },
        ) => Promise<{ ok: boolean; html: string }>;
      }
    ).fetchViaWebview;
    if (typeof viaWebview !== 'function') return undefined;

    try {
      const result = await viaWebview(url, {
        waitForSelector: 'article',
        timeoutMs: 20000,
        settleMs: 1500,
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      });
      return result.ok && result.html ? result.html : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Paths stored by older plugin versions can be absolute or miss the
   * `series/` prefix; normalise both before requesting.
   */
  private normalizePath(path: string): string {
    return path.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, '');
  }

  parseNovels(loadedCheerio: CheerioAPI) {
    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('article.post').each((idx, ele) => {
      const novelName = loadedCheerio(ele).find('.entry-title').text()?.trim();
      const novelCover = this.resolveCover(
        loadedCheerio(ele).find('img').attr('data-sxrx'),
      );
      const novelUrl = loadedCheerio(ele).find('h2 > a').attr('href');

      if (!novelUrl) return;

      const novel = {
        name: novelName,
        cover: novelCover,
        path: novelUrl.replace(this.site, ''),
      };

      novels.push(novel);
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
    const sort = showLatestNovels ? 'update' : filters?.sort?.value || 'update';
    const hasCustomFilters =
      Boolean(filters?.status?.value) ||
      Boolean(filters?.type?.value?.length) ||
      Boolean(filters?.genre?.value?.length);

    let link: string;
    if (!hasCustomFilters && (sort === 'update' || sort === 'latest')) {
      const base =
        page <= 1 ? `${this.site}series/` : `${this.site}series/page/${page}/`;
      link = sort === 'update' ? `${base}?order=update` : base;
    } else {
      const base =
        page <= 1
          ? `${this.site}advanced-search/`
          : `${this.site}advanced-search/page/${page}/`;
      link = `${base}?title&status=${filters?.status?.value || ''}&order=${sort}`;
      if (filters?.type?.value?.length)
        link += filters.type.value.map((i: string) => `&type[]=${i}`).join('');
      if (filters?.genre?.value?.length)
        link += filters.genre.value
          .map((i: string) => `&genre[]=${i}`)
          .join('');
    }

    const body = await this.fetchHtml(link);
    const loadedCheerio = parseHTML(body);
    return this.parseNovels(loadedCheerio);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    let path = this.normalizePath(novelPath);
    const slug = path.replace(/\/+$/, '').split('/').pop();

    let body: string;
    try {
      body = await this.fetchHtml(this.site + path, {
        notFoundCode: PluginError.NovelNotFound,
      });
    } catch (error) {
      // Old saved entries may point at the bare slug instead of `series/<slug>/`.
      const fallback = slug ? `series/${slug}/` : '';
      if (
        (error as { code?: PluginErrorCode }).code !==
          PluginError.NovelNotFound ||
        !fallback ||
        fallback === path
      ) {
        throw error;
      }
      path = fallback;
      body = await this.fetchHtml(this.site + path, {
        notFoundCode: PluginError.NovelNotFound,
      });
    }

    const loadedCheerio = parseHTML(body);

    const styletag = Array.from(
      loadedCheerio('meta[name=msapplication-TileImage] + style')
        .html()
        ?.matchAll(/"(.*?)"/g) || [],
      m => m[1],
    );

    const novel: Plugin.SourceNovel = {
      path,
      name:
        (styletag[0] || loadedCheerio('.entry-title').text()).trim() ||
        'Untitled',
      author: styletag[1],
      summary: loadedCheerio('.maininfo > span > p').first().text().trim(),
      chapters: [],
    };

    novel.cover = this.resolveCover(
      loadedCheerio('img.ts-post-image').attr('data-sxrx'),
    );

    loadedCheerio('.maininfo li').each(function () {
      const detailName = loadedCheerio(this).find('b').text().trim();
      const detail = loadedCheerio(this).find('b').remove().end().text().trim();

      switch (detailName) {
        case 'Status:':
          novel.status = detail;
          break;
        case 'Genre:':
          novel.genres = detail;
          break;
      }
    });

    const chapter: Plugin.ChapterItem[] = [];

    loadedCheerio('.bxcl > ul > li').each((i, el) => {
      const chapterName = loadedCheerio(el).find('a').text().trim();
      const chapterUrl = loadedCheerio(el).find('a').attr('href');

      if (!chapterUrl) return;

      chapter.push({
        name: chapterName,
        path: chapterUrl.replace(this.site, ''),
      });
    });

    novel.chapters = chapter.reverse();

    return novel;
  }

  // NovelRingan never paginates its chapter list; LNReader still calls
  // parsePage for novels stored in the DB with zero chapters. Returning the
  // full list here lets the app open those (mostly chapter-less) novels
  // instead of failing with "Unable to load novel".
  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    if (page === '1') {
      return { chapters: (await this.parseNovel(novelPath)).chapters ?? [] };
    }
    return { chapters: [] };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.site + this.normalizePath(chapterPath);
    const body = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });

    const loadedCheerio = parseHTML(body);

    const content = loadedCheerio('#nr-nv-content').length
      ? loadedCheerio('#nr-nv-content')
      : loadedCheerio('.entry-content');

    content.find('div[style*="display:none"], .nrln, script, ins').remove();

    // The site hides some words in base64 `data-t` attributes and paints them
    // with CSS; put the decoded text back inline.
    content.find('.nr-shadow').each((i, el) => {
      const encoded = loadedCheerio(el).attr('data-t');
      loadedCheerio(el).replaceWith(encoded ? decodeBase64Utf8(encoded) : '');
    });

    const chapterText = sanitizeContent(loadedCheerio, content, {
      baseUrl: url,
      remove: '.nrln',
    });
    if (!chapterText) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    return chapterText;
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    const base = page <= 1 ? this.site : `${this.site}page/${page}/`;
    const url = `${base}?s=${encodeURIComponent(searchTerm)}`;

    const body = await this.fetchHtml(url, { search: true });

    const loadedCheerio = parseHTML(body);
    return this.parseNovels(loadedCheerio);
  }

  filters = {
    status: {
      value: '',
      label: 'Status',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'Ongoing' },
        { label: 'Completed', value: 'Completed' },
      ],
      type: FilterTypes.Picker,
    },
    sort: {
      value: 'update',
      label: 'Urutkan',
      options: [
        { label: 'A-Z', value: 'title' },
        { label: 'Z-A', value: 'titlereverse' },
        { label: 'Terbarui', value: 'update' },
        { label: 'Ditambahkan', value: 'latest' },
        { label: 'Terpopuler', value: 'popular' },
      ],
      type: FilterTypes.Picker,
    },
    type: {
      value: [],
      label: 'Tipe',
      options: [
        { label: 'Chinese Novel', value: 'chinese-novel' },
        { label: 'Chinese Web Novel', value: 'chinese-web-novel' },
        { label: 'Filipino Novel', value: 'filipino-novel' },
        { label: 'Indonesia Novel', value: 'indonesia-novel' },
        { label: 'Korean Novel', value: 'korean-novel' },
        { label: 'Light Novel', value: 'light-novel' },
        { label: 'Light Novel (CN)', value: 'light-novel-cn' },
        { label: 'Light Novel (JP)', value: 'light-novel-jp' },
        { label: 'Light Novel (KR)', value: 'light-novel-kr' },
        { label: 'Malaysian Novel', value: 'malaysian-novel' },
        { label: 'Published Novel (CN)', value: 'published-novel-cn' },
        { label: 'Published Novel (JP)', value: 'published-novel-jp' },
        { label: 'Published Novel (KR)', value: 'published-novel-kr' },
        { label: 'Published Novel (TH)', value: 'published-novel-th' },
        { label: 'Thai Novel', value: 'thai-novel' },
        { label: 'Vietnamese Novel', value: 'vietnamese-novel' },
        { label: 'Web Novel', value: 'web-novel' },
        { label: 'Webnovel', value: 'webnovel' },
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
        { label: 'Anime & comics', value: 'anime-comics' },
        { label: 'Celebrity', value: 'celebrity' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Eastern', value: 'eastern' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fan-fic', value: 'fan-fic' },
        { label: 'Fan-fiction', value: 'fan-fiction' },
        { label: 'Fanfiction', value: 'fanfiction' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Game', value: 'game' },
        { label: 'Games', value: 'games' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'H', value: 'h' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Isekai', value: 'isekai' },
        { label: 'Josei', value: 'josei' },
        { label: 'Lgbt+', value: 'lgbt' },
        { label: 'Life', value: 'life' },
        { label: 'LitRPG', value: 'litrpg' },
        { label: 'Magic', value: 'magic' },
        { label: 'Magical Realism', value: 'magical-realism' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Military', value: 'military' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Other', value: 'other' },
        { label: 'Psychologic', value: 'psychologic' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Recarnation', value: 'recarnation' },
        { label: 'Redsunworld', value: 'redsunworld' },
        { label: 'Reincarnation', value: 'reincarnation' },
        { label: 'Romance', value: 'romance' },
        { label: 'School', value: 'school' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shotacon', value: 'shotacon' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shoujo Ai', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Smut', value: 'smut' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'System', value: 'system' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Urban', value: 'urban' },
        { label: 'Urban Life', value: 'urban-life' },
        { label: 'Video Games', value: 'video-games' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yaoi', value: 'yaoi' },
        { label: 'Yuri', value: 'yuri' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
  } satisfies Filters;
}

export default new NovelRingan();
