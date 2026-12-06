import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  type PluginErrorCode,
} from '@libs/pluginError';

/**
 * MeioNovel replaced its Madara (WordPress) site with its own Laravel app, so
 * it no longer fits the madara multisrc template. Novel and chapter URLs kept
 * their old shape (`novel/<slug>/`, `novel/<slug>/<chapter-slug>/`), so paths
 * saved by the madara version still resolve.
 *
 * - Listing and search: `/jelajahi?q=…&page=…`.
 * - Novel page: details are in the HTML; the chapter list is loaded by the
 *   page's own script from `POST /baca/daftar` with a short-lived token the
 *   page embeds.
 * - Chapter page: the text is not in the HTML. The page's script fetches it
 *   from `POST /baca/isi` with a short-lived, session-bound token and gets
 *   `{ k, p: [[offset, base64], …] }`: each part is XORed with the key `k`
 *   (offset into the key = the part's byte offset). The plugin makes the same
 *   two requests the page makes and decodes the parts the same way.
 * - A chapter page without a content token, or a refused content request, is
 *   reported as "not available here, may be locked (coins/Premium)". This was
 *   built from the free-chapter page structure; no real locked chapter was
 *   available to check it against.
 * - The chapter list contains hidden `.trap-link` rows (honeypot links to
 *   `baca/arsip/…`); they are skipped and must never be requested.
 * - The site blocks visitors it thinks are automated (403 with
 *   `kode: "diblokir"`); that is reported to the reader instead of an empty
 *   chapter.
 */
class MeioNovel implements Plugin.PagePlugin {
  id = 'meionovel';
  name = 'MeioNovel';
  version = '3.0.0';
  icon = 'src/id/meionovel/icon.png';
  site = 'https://meionovels.com/';

  private url(path: string): string {
    if (/^https?:\/\//.test(path)) return path;
    return this.site + path.replace(/^\/+/, '');
  }

  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const match = href.match(/^https?:\/\/(?:www\.)?meionovels\.com\/(.*)$/);
    const path = match ? match[1] : href.replace(/^\/+/, '');
    return path.split('#')[0] || undefined;
  }

  /** Parses a JSON body, throwing if it is the site's own block response. */
  private parseBody(
    text: string,
    url: string,
  ): Record<string, unknown> | undefined {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (data?.kode === 'diblokir') {
      throw createPluginError(PluginError.RateLimited, {
        status: 403,
        url,
        message:
          'MeioNovel has temporarily blocked access' +
          (typeof data.pesan === 'string' ? ': "' + data.pesan + '"' : '.') +
          ' Wait a while, then open the site in WebView and try again.',
      });
    }
    return data;
  }

  private lockedError(url: string) {
    return createPluginError(PluginError.AuthRequired, {
      url,
      message:
        'Chapter not available here - it may be locked on MeioNovel (coins or Premium). Open it in WebView.',
    });
  }

  private async fetchHtml(
    url: string,
    notFoundCode: PluginErrorCode,
  ): Promise<string> {
    const res = await fetchApi(url);
    const html = await res.text();
    // The Cloudflare check answers 403: report it as "open in WebView".
    assertNoChallenge(html, url, res.url);
    this.parseBody(html, url);
    checkResponse(res, { notFoundCode });
    return html;
  }

  /** POST to one of the site's `/baca/*` endpoints the way its own script does. */
  private async postJson(
    endpoint: string,
    csrf: string,
    referer: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const res = await fetchApi(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-CSRF-TOKEN': csrf,
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': referer,
        'Origin': this.site.replace(/\/+$/, ''),
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = this.parseBody(text, endpoint);
    if (!parsed) assertNoChallenge(text, endpoint, res.url);
    const data = parsed || {};
    if (res.status === 419) {
      throw createPluginError(PluginError.InvalidResponse, {
        status: 419,
        url: endpoint,
        message:
          'MeioNovel session expired. Open the site in WebView, then try again.',
      });
    }
    if (!res.ok) {
      throw createPluginError(
        res.status === 429 ? PluginError.RateLimited : PluginError.NetworkError,
        {
          status: res.status,
          url: endpoint,
          message: typeof data.pesan === 'string' ? data.pesan : undefined,
        },
      );
    }
    return data;
  }

  /**
   * The novel page loads its chapter list with `POST /baca/daftar`, using a
   * token embedded in `chapterList(JSON.parse('…'))`. Long lists are split
   * into pages of 100 (`?page=N`); like the site, each page is one page load
   * plus one list request.
   */
  private async fetchChapterList(
    html: string,
    pageUrl: string,
    novelPath: string,
    page: string,
  ): Promise<{ chapters: Plugin.ChapterItem[]; totalPages: number }> {
    const configMatch = html.match(/chapterList\(JSON\.parse\('([^']+)'\)\)/);
    const csrf = html.match(/<meta name="csrf-token" content="([^"]+)"/);
    if (!configMatch || !csrf) {
      throw createPluginError(PluginError.InvalidResponse, { url: pageUrl });
    }
    const config = JSON.parse(
      // A JS string literal holding JSON: `\u0022` is `"`, `\\\/` is `/`.
      configMatch[1].replace(/\\u0022/g, '"').replace(/\\+\//g, '/'),
    ) as { url?: string; novel?: number; token?: string };
    if (!config.url || !config.token) {
      throw createPluginError(PluginError.InvalidResponse, { url: pageUrl });
    }

    const data = await this.postJson(config.url, csrf[1], pageUrl, {
      novel: config.novel,
      token: config.token,
      params: page === '1' ? {} : { page },
    });
    if (typeof data.html !== 'string') {
      throw createPluginError(PluginError.InvalidResponse, { url: config.url });
    }

    const $ = parseHTML(data.html);
    const chapters: Plugin.ChapterItem[] = [];
    $('[data-chapter-scroll]').each((_, group) => {
      // Light novels group chapters under a "Volume N" heading.
      const volume = $(group).prev('h3').find('span').first().text().trim();
      // `.trap-link` rows are hidden honeypot links; never follow them.
      $(group)
        .find('a[id^="ch-"]')
        .not('.trap-link')
        .each((_, el) => {
          const path = this.toPath($(el).attr('href'));
          if (!path || path === novelPath || path.indexOf(novelPath) !== 0) {
            return;
          }
          const label = $(el).children('span').first().text().trim();
          const title = $(el).children('span').eq(1).text().trim();
          const number = label.match(/(\d+(?:\.\d+)?)/);
          chapters.push({
            name:
              (volume ? volume + ' ' : '') +
              (label || 'Chapter') +
              (title ? ' - ' + title : ''),
            path,
            releaseTime: $(el).find('time').attr('datetime') || undefined,
            chapterNumber:
              !volume && number ? parseFloat(number[1]) : undefined,
            page,
          });
        });
    });

    let totalPages = 1;
    $('nav a[href*="page="]').each((_, el) => {
      const match = ($(el).attr('href') || '').match(/[?&]page=(\d+)/);
      if (match && Number(match[1]) > totalPages) {
        totalPages = Number(match[1]);
      }
    });
    return { chapters, totalPages };
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const path = this.novelPathOf(novelPath);
    const url = this.url(path) + (page === '1' ? '' : '?page=' + page);
    const html = await this.fetchHtml(url, PluginError.NovelNotFound);
    const list = await this.fetchChapterList(html, url, path, page);
    return { chapters: list.chapters };
  }

  /** Paths saved by the madara version look like `novel/<slug>/`. */
  private novelPathOf(novelPath: string): string {
    return novelPath.replace(/^\/+/, '').replace(/\/*$/, '/');
  }

  private readConfig(html: string, key: string): string | undefined {
    const match = html.match(new RegExp(key + ":\\s*'([^']*)'"));
    return match ? match[1].replace(/\\\//g, '/') : undefined;
  }

  private parseCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('main article').each((_, el) => {
      const link = $(el).find('h3 a').first();
      const path = this.toPath(link.attr('href'));
      if (!path || !/^novel\/[^/]+\/$/.test(path)) return;
      novels.push({
        name: link.text().trim(),
        path,
        cover: $(el).find('img').first().attr('src'),
      });
    });
    return novels;
  }

  private async browse(params: string[]): Promise<Plugin.NovelItem[]> {
    const html = await this.fetchHtml(
      this.site + 'jelajahi?' + params.join('&'),
      PluginError.NotFound,
    );
    return this.parseCards(parseHTML(html));
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params = [
      'sort=' + (showLatestNovels ? 'terbaru' : filters.sort.value),
      'page=' + pageNo,
    ];
    if (filters.type.value) params.push('type=' + filters.type.value);
    if (filters.status.value) params.push('status=' + filters.status.value);
    if (filters.jalur.value) params.push('jalur=' + filters.jalur.value);
    if (filters.genres.value.length) {
      for (const genre of filters.genres.value) {
        params.push('genre%5B%5D=' + genre);
      }
      params.push('op=' + filters.genreMode.value);
    }
    return this.browse(params);
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const path = this.novelPathOf(novelPath);
    const url = this.url(path);
    const html = await this.fetchHtml(url, PluginError.NovelNotFound);
    const $ = parseHTML(html);

    const title = $('main h1').first();
    const details = title.parent();
    const novel: Plugin.SourceNovel & { totalPages: number } = {
      path,
      totalPages: 1,
      name: title.text().trim() || 'Untitled',
      cover: $('main img[alt^="Cover"]').first().attr('src'),
      author: details
        .find('a[href*="/novel-author/"]')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(', '),
      artist: details
        .find('a[href*="/novel-artist/"]')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(', '),
      genres: details
        .find('a[href*="/novel-genre/"]')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(','),
      summary: details
        .find('p.m-0.mb-3')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean)
        .join('\n\n'),
    };

    // The badge above the title reads "<type> · <status>".
    const badge = details.find('span').first().text();
    const status = badge.split('·').pop()?.trim().toLowerCase();
    if (status === 'berjalan') novel.status = NovelStatus.Ongoing;
    else if (status === 'tamat') novel.status = NovelStatus.Completed;
    else if (status === 'hiatus') novel.status = NovelStatus.OnHiatus;
    else if (status === 'dihentikan') novel.status = NovelStatus.Cancelled;

    const rating = parseFloat(
      $('[data-rating-average]').first().text().replace(',', '.'),
    );
    if (rating > 0) {
      novel.rating = rating;
      const count = parseInt(
        $('[data-rating-total]').first().text().replace(/\D/g, ''),
        10,
      );
      if (count) novel.ratingCount = count;
    }

    const list = await this.fetchChapterList(html, url, path, '1');
    novel.chapters = list.chapters;
    novel.totalPages = list.totalPages;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.url(chapterPath);
    const html = await this.fetchHtml(url, PluginError.ChapterNotFound);

    const token = this.readConfig(html, 'contentToken');
    const contentUrl = this.readConfig(html, 'contentUrl');
    const chapterId = html.match(/chapterId:\s*(\d+)/);
    const csrf = html.match(/<meta name="csrf-token" content="([^"]+)"/);
    // A free chapter's page always embeds a content token. Without one the
    // text is not offered to an anonymous reader (most likely a coin/Premium
    // chapter), so say so instead of returning an empty chapter.
    if (!token) {
      throw this.lockedError(url);
    }
    if (!contentUrl || !chapterId || !csrf) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }

    let data: Record<string, unknown>;
    try {
      data = await this.postJson(contentUrl, csrf[1], url, {
        chapter: Number(chapterId[1]),
        token,
      });
    } catch (error) {
      const { code, status } = error as { code?: string; status?: number };
      if (
        code === PluginError.NetworkError &&
        (status === 401 || status === 402 || status === 403)
      ) {
        throw this.lockedError(url);
      }
      throw error;
    }
    if (typeof data.k !== 'string' || !Array.isArray(data.p)) {
      throw createPluginError(PluginError.InvalidResponse, {
        url: contentUrl,
      });
    }
    const content = decodeContent(data.k, data.p as [number, string][]);
    if (!content.trim()) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return content;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.browse([
      'q=' + encodeURIComponent(searchTerm.trim()),
      'page=' + pageNo,
    ]);
  }

  resolveUrl = (path: string) => this.url(path);

  filters = {
    sort: {
      label: 'Urutkan',
      value: 'populer',
      options: [
        { label: 'Terbaru', value: 'terbaru' },
        { label: 'Paling Populer', value: 'populer' },
        { label: 'Rating Tertinggi', value: 'rating' },
        { label: 'Paling Banyak Dibaca', value: 'dibaca' },
        { label: 'A–Z', value: 'az' },
      ],
      type: FilterTypes.Picker,
    },
    type: {
      label: 'Tipe',
      value: '',
      options: [
        { label: 'Semua', value: '' },
        { label: 'Light Novel Jepang', value: 'light_novel_jepang' },
        { label: 'Web Novel China', value: 'web_novel_china' },
        { label: 'Web Novel Korea', value: 'web_novel_korea' },
        { label: 'Web Novel Jepang', value: 'web_novel_jepang' },
        { label: 'Web Novel Original', value: 'web_novel_original' },
      ],
      type: FilterTypes.Picker,
    },
    status: {
      label: 'Status',
      value: '',
      options: [
        { label: 'Semua', value: '' },
        { label: 'Berjalan', value: 'ongoing' },
        { label: 'Tamat', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
        { label: 'Dihentikan', value: 'dropped' },
      ],
      type: FilterTypes.Picker,
    },
    jalur: {
      label: 'Jalur',
      value: '',
      options: [
        { label: 'Semua', value: '' },
        { label: 'HTL', value: 'htl' },
      ],
      type: FilterTypes.Picker,
    },
    genres: {
      label: 'Genre',
      value: [],
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Cooking', value: 'cooking' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fanfiction', value: 'fanfiction' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Isekai', value: 'isekai' },
        { label: 'Josei', value: 'josei' },
        { label: 'Magic', value: 'magic' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Musik', value: 'musik' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'One shot', value: 'one-shot' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Reverse Harem', value: 'reverse-harem' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shoujo', value: 'shoujo' },
        { label: 'Shoujo Ai', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Smut', value: 'smut' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Virtual Reality', value: 'virtual-reality' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yuri', value: 'yuri' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
    genreMode: {
      label: 'Bila memilih lebih dari satu genre',
      value: 'dan',
      options: [
        { label: 'Punya semua genre terpilih', value: 'dan' },
        { label: 'Punya salah satu', value: 'atau' },
      ],
      type: FilterTypes.Picker,
    },
  } satisfies Filters;
}

const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Hermes has no atob/TextDecoder, so base64 and UTF-8 are decoded by hand.
function base64ToBytes(input: string): number[] {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = ((buffer << 6) | BASE64.indexOf(char)) & 0xffffff;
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

/** Same decoding as the site's reader script (`wa()` in its app bundle). */
function decodeContent(key: string, parts: [number, string][]): string {
  const keyBytes = base64ToBytes(key);
  // Join the decrypted bytes of every part first and decode UTF-8 once, so a
  // character split across two parts is still decoded correctly.
  const bytes: number[] = [];
  for (const [offset, chunk] of parts.slice().sort((a, b) => a[0] - b[0])) {
    const partBytes = base64ToBytes(chunk);
    for (let i = 0; i < partBytes.length; i++) {
      bytes.push(partBytes[i] ^ keyBytes[(i + offset) % keyBytes.length]);
    }
  }
  return utf8Decode(bytes);
}

export default new MeioNovel();
