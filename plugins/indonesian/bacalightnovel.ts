import { load } from 'cheerio';
import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  isChallengeHtml,
  type PluginErrorCode,
} from '@libs/pluginError';

// Cloudflare treats the app's default WebView UA more harshly than a
// regular Chrome Android UA, so the hidden WebView presents the latter.
const WEBVIEW_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

class BacaLightNovelPlugin implements Plugin.PluginBase {
  id = 'bacalightnovel';
  name = 'Baca Light Novel';
  icon = 'src/id/bacalightnovel/icon.png?v=4';
  site = 'https://bacalightnovel.co/';
  version = '1.1.19';
  imageRequestInit: Plugin.ImageRequestInit = {
    headers: {
      Referer: this.site,
    },
  };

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
   * The hidden WebView never completes an interactive challenge on its own;
   * once the user passes it once, the app shares those cookies with fetchApi.
   */
  private async fetchViaWebview(url: string): Promise<string | undefined> {
    try {
      const result = await fetchViaWebview(url, {
        waitForSelector:
          'article, .eplister, .spe, .serl, .sertostat, .ts-post-image',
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

  private toAbsoluteUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    return this.site + path.replace(/^\/+/, '');
  }

  private async safeFetch(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<string> {
    return this.fetchHtml(url, options);
  }

  private extractCover(
    image: ReturnType<ReturnType<typeof load>>,
  ): string | undefined {
    const candidates = [
      image.attr('data-lazy-src'),
      image.attr('data-src'),
      image.attr('data-cfsrc'),
      image.attr('data-srcset')?.split(' ')[0],
      image.attr('data-lazy-srcset')?.split(' ')[0],
      image.attr('srcset')?.split(' ')[0],
      image.attr('src'),
    ];
    for (const raw of candidates) {
      const candidate = raw?.trim();
      if (!candidate || candidate.startsWith('data:')) continue;
      if (candidate.startsWith('//')) return `https:${candidate}`;
      if (/^https?:\/\//i.test(candidate)) return candidate;
      try {
        return new URL(candidate, this.site).href;
      } catch {
        continue;
      }
    }
    return undefined;
  }

  private parseNovels(html: string): Plugin.NovelItem[] {
    const $ = load(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('article').each((_, el) => {
      const $el = $(el);
      const anchor = $el.find('a[title]').first().length
        ? $el.find('a[title]').first()
        : $el.find('a[href]').first();
      const novelUrl = anchor.attr('href')?.trim() || '';
      const novelName =
        anchor.attr('title')?.trim() ||
        $el.find('.tt, .ntitle, h2, h3').first().text().trim();

      if (!novelName || !novelUrl) return;

      let novelPath: string;
      if (novelUrl.includes(this.site)) {
        novelPath = novelUrl.replace(this.site, '');
      } else {
        const novelParts = novelUrl.split('/');
        novelParts.shift();
        novelParts.shift();
        novelParts.shift();
        novelPath = novelParts.join('/');
      }

      if (!novelPath || seen.has(novelPath)) return;
      seen.add(novelPath);

      novels.push({
        name: novelName,
        cover: this.extractCover($el.find('img').first()),
        path: novelPath,
      });
    });

    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    let url = `${this.site}series/?page=${pageNo}`;
    const activeFilters = filters ?? this.filters;
    if (showLatestNovels) url += '&order=latest';

    for (const [key, filter] of Object.entries(activeFilters)) {
      if (Array.isArray(filter.value)) {
        for (const value of filter.value) {
          if (value) url += `&${key}=${encodeURIComponent(value)}`;
        }
      } else if (filter.value) {
        url += `&${key}=${encodeURIComponent(String(filter.value))}`;
      }
    }

    const html = await this.safeFetch(url);
    return await this.resolveNovelsCovers(this.parseNovels(html));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const html = await this.safeFetch(this.toAbsoluteUrl(novelPath), {
      notFoundCode: PluginError.NovelNotFound,
    });

    const $ = load(html);
    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: '',
      cover: '',
      genres: '',
      summary: '',
      author: '',
      artist: '',
      status: NovelStatus.Unknown,
      chapters: [],
    };

    // --- Cover & Name (multiple fallback selectors) ---
    const postImage = $('.ts-post-image').first();
    if (postImage.length) {
      novel.name = postImage.attr('title') || '';
      const coverSrc =
        postImage.attr('data-lazy-src') ||
        postImage.attr('data-src') ||
        postImage.attr('src') ||
        '';
      if (coverSrc && !coverSrc.startsWith('data:')) {
        novel.cover = coverSrc.startsWith('//')
          ? `https:${coverSrc}`
          : coverSrc.startsWith('http')
            ? coverSrc
            : `${this.site}${coverSrc.replace(/^\/+/, '')}`;
      }
    }
    // Fallback: try other common selectors
    if (!novel.name)
      novel.name = $('h1.entry-title, h1.post-title, .post-title h1')
        .first()
        .text()
        .trim();
    if (!novel.cover) {
      const img = $(
        '.novel-cover img, .post-thumbnail img, .ts-post-image img',
      ).first();
      const src =
        img.attr('data-lazy-src') ||
        img.attr('data-src') ||
        img.attr('src') ||
        '';
      if (src) novel.cover = src.startsWith('//') ? `https:${src}` : src;
    }

    // --- Genres (tolerant to class variations) ---
    const genreLinks = $(
      '.genxed a, .sertogenre a, .genres a, .post-genres a, [class*="genre"] a',
    )
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    novel.genres = genreLinks.join(', ');

    // --- Summary ---
    const summaryEl = $(
      '.entry-content[itemprop="description"], .entry-content, [itemprop="description"], .synopsis, .summary, .description',
    ).first();
    if (summaryEl.length) {
      // Remove script/style/promo elements
      summaryEl
        .find(
          'script, style, .adsbygoogle, ins.adsbygoogle, .sharedaddy, .sd-sharing',
        )
        .remove();
      novel.summary = summaryEl.text().replace(/\s+/g, ' ').trim();
    }

    // --- Info (Author, Artist, Status) ---
    // Try .spe, .serl, .sertostat, .post-info, .novel-info, .info-content
    const infoContainers = $(
      '.spe, .serl, .sertostat, .post-info .info, .novel-info .info, .info-content .info, [class*="info"] span, [class*="detail"] span',
    );
    infoContainers.each((_, el) => {
      const $el = $(el);
      const text = $el.text().trim();
      const lower = text.toLowerCase();

      // Look for label:value pattern
      if (lower.includes('author') || lower.includes('penulis')) {
        const val = text.replace(/^(author|penulis)\s*:?\s*/i, '').trim();
        if (val) novel.author = val;
      } else if (lower.includes('artist') || lower.includes('illustrator')) {
        const val = text.replace(/^(artist|illustrator)\s*:?\s*/i, '').trim();
        if (val) novel.artist = val;
      } else if (
        lower.includes('status') ||
        lower.match(/^(ongoing|completed|tamat|hiatus)$/i)
      ) {
        const val = text
          .replace(/^status\s*:?\s*/i, '')
          .trim()
          .toLowerCase();
        if (val === 'completed' || val === 'tamat')
          novel.status = NovelStatus.Completed;
        else if (val === 'ongoing') novel.status = NovelStatus.Ongoing;
        else if (val === 'hiatus') novel.status = NovelStatus.OnHiatus;
      }
    });

    // Also check for structured data: .spe span, .serl span
    $('.spe span, .serl span, .sertostat span').each((_, el) => {
      const $span = $(el);
      const label = $span.prev().text().toLowerCase().trim();
      const value = $span.text().trim();
      if (!value) return;
      if (label.includes('author') || label.includes('penulis'))
        novel.author = value;
      else if (label.includes('artist') || label.includes('illustrator'))
        novel.artist = value;
      else if (label.includes('status')) {
        const v = value.toLowerCase();
        if (v === 'completed' || v === 'tamat')
          novel.status = NovelStatus.Completed;
        else if (v === 'ongoing') novel.status = NovelStatus.Ongoing;
        else if (v === 'hiatus') novel.status = NovelStatus.OnHiatus;
      }
    });

    // --- Chapter List ---
    const chapters: Plugin.ChapterItem[] = [];
    $(
      '.eplister li, .chapter-list li, .chapters li, [class*="chapter"] li',
    ).each((_, el) => {
      const $li = $(el);
      const link = $li.find('a').first();
      const href = link.attr('href');
      if (!href) return;

      const path = href.replace(this.site, '').trim();

      // Chapter number from .epl-num or text
      let chapterNumber: number | undefined;
      const numText = $li
        .find('.epl-num, .chap-num, .chapter-number, [class*="num"]')
        .first()
        .text()
        .trim();
      const numMatch = numText.match(/(\d+)/);
      if (numMatch) chapterNumber = parseInt(numMatch[1], 10);

      // Chapter title from .epl-title or link text
      let title = $li
        .find('.epl-title, .chap-title, .chapter-title, [class*="title"]')
        .first()
        .text()
        .trim();
      if (!title) title = link.text().trim();

      // Clean title: remove novel name prefix if present
      if (novel.name && title.startsWith(novel.name)) {
        title = title.slice(novel.name.length).trim();
      }
      title = title.replace(/^[-:]\s*/, '').trim();

      // If still no title, construct from number
      if (!title && chapterNumber) title = `Chapter ${chapterNumber}`;

      // Release date
      let releaseTime: string | undefined;
      const dateText = $li
        .find('.epl-date, .chap-date, .chapter-date, [class*="date"]')
        .first()
        .text()
        .trim();
      if (dateText) {
        const parsed = new Date(dateText);
        if (!isNaN(parsed.getTime())) {
          releaseTime = parsed.toISOString();
        }
      }

      // Paid chapter check
      const priceText = $li
        .find('.epl-price, .chap-price, .chapter-price, [class*="price"]')
        .first()
        .text()
        .trim()
        .toLowerCase();
      const isPaid = priceText && priceText !== 'free' && priceText !== '';
      if (isPaid) title = '🔒 ' + title;

      chapters.push({
        name: title || `Chapter ${chapterNumber || chapters.length + 1}`,
        path,
        chapterNumber,
        releaseTime,
      });
    });

    if (chapters.length) {
      // Reverse if newest first (site typically lists newest first)
      const firstNum = chapters[0].chapterNumber;
      const lastNum = chapters[chapters.length - 1].chapterNumber;
      if (firstNum && lastNum && firstNum > lastNum) {
        chapters.reverse();
      }
      novel.chapters = chapters;
    }

    // Resolve cover to data URI
    if (novel.cover && novel.cover.startsWith('http')) {
      novel.cover = await this.resolveCoverAsDataUri(novel.cover);
    }

    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const pageUrl = this.toAbsoluteUrl(chapterPath);
    const data = await this.safeFetch(pageUrl, {
      notFoundCode: PluginError.ChapterNotFound,
    });

    const $ = load(data);
    const content = $('.epcontent').first();
    if (!content.length) {
      throw createPluginError(PluginError.EmptyContent, { url: pageUrl });
    }

    content.find('img').each((_, el) => {
      const img = $(el);
      const src = img.attr('src');
      if (src && !src.startsWith('data:')) return;
      const lazy = img.attr('data-lazy-src') || img.attr('data-src');
      if (lazy) img.attr('src', lazy);
    });

    sanitizeContent($, content, { baseUrl: pageUrl });

    const blocks: string[] = [];
    content.find('p, img').each((_, el) => {
      const node = $(el);
      if (node.is('img')) {
        if (!node.parents('p').length) blocks.push($.html(node));
      } else if (node.text().trim() || node.find('img').length) {
        blocks.push($.html(node));
      }
    });

    const chapterText = blocks.join('\n');
    if (!chapterText.trim()) {
      throw createPluginError(PluginError.EmptyContent, { url: pageUrl });
    }
    return chapterText;
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}page/${page}/?s=${encodeURIComponent(searchTerm)}`;
    const html = await this.safeFetch(url, { search: true });
    return await this.resolveNovelsCovers(this.parseNovels(html));
  }

  filters = {
    'genre[]': {
      type: FilterTypes.CheckboxGroup,
      label: 'Genre',
      value: [],
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adult', value: 'adult' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Antihero', value: 'antihero' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Isekai', value: 'isekai' },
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
        { label: 'Shoujo Ai', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Shounen Ai', value: 'shounen-ai' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Sports', value: 'sports' },
        { label: 'Superhero', value: 'superhero' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yaoi', value: 'yaoi' },
        { label: 'Yuri', value: 'yuri' },
      ],
    },
    'type[]': {
      type: FilterTypes.CheckboxGroup,
      label: 'Tipe',
      value: [],
      options: [
        { label: 'Manga', value: 'manga' },
        { label: 'Novel', value: 'novel' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Hiatus', value: 'hiatus' },
        { label: 'Completed', value: 'completed' },
      ],
    },
    order: {
      type: FilterTypes.Picker,
      label: 'Urutkan',
      value: '',
      options: [
        { label: 'Default', value: '' },
        { label: 'A-Z', value: 'title' },
        { label: 'Z-A', value: 'titlereverse' },
        { label: 'Baru diperbarui', value: 'update' },
        { label: 'Baru ditambahkan', value: 'latest' },
        { label: 'Terpopuler', value: 'popular' },
        { label: 'Rating', value: 'rating' },
      ],
    },
  } satisfies Filters;
}

export default new BacaLightNovelPlugin();
