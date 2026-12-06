import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { isUrlAbsolute } from '@libs/isAbsoluteUrl';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  CheckResponseOptions,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

const MAX_CHAPTER_PAGES = 100;
const CHAPTER_PAGE_BATCH_SIZE = 3;

const HAS_OWN = Object.prototype.hasOwnProperty;

type ChapterCollector = {
  chapters: Plugin.ChapterItem[];
  seen: Set<string>;
};

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse('"' + raw + '"') as string;
  } catch {
    return raw;
  }
}

class HangulPlanetPlugin implements Plugin.PluginBase {
  id = 'hangulplanet';
  name = 'HangulPlanet';
  icon = 'src/en/hangulplanet/icon.png';
  site = 'https://hangulplanet.com';
  version = '2.4.0';

  filters = {
    sort: {
      label: 'Sort By',
      value: 'popular',
      type: FilterTypes.Picker,
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Latest', value: 'latest' },
        { label: 'Rating', value: 'rating' },
        { label: 'A–Z', value: 'az' },
      ],
    },
    status: {
      label: 'Status',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All statuses', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
        { label: 'Dropped', value: 'dropped' },
      ],
    },
    genre: {
      label: 'Genres',
      value: [],
      type: FilterTypes.CheckboxGroup,
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Horror', value: 'horror' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Modern Day', value: 'modern-day' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Wuxia', value: 'wuxia' },
      ],
    },
  } satisfies Filters;

  private async fetchHtml(
    url: string,
    options?: CheckResponseOptions,
  ): Promise<string> {
    const r = await fetchApi(url);
    checkResponse(r, options);
    const text = await r.text();
    assertNoChallenge(text, url, r.url);
    return text;
  }

  private async getCheerio(
    url: string,
    options?: CheckResponseOptions,
  ): Promise<CheerioAPI> {
    return parseHTML(await this.fetchHtml(url, options));
  }

  private normalizePath(path: string): string {
    return '/' + path.replace(/^\/+|\/+$/g, '');
  }

  private resolveCover(src?: string): string | undefined {
    if (!src) return undefined;
    // Next.js image proxy defaults to w=3840; request mobile-appropriate w=640.
    const optimized = src.replace(/([?&]w=)\d+/i, '$1640');
    if (optimized.startsWith('//')) return 'https:' + optimized;
    if (isUrlAbsolute(optimized)) return optimized;
    return `${this.site}${optimized.startsWith('/') ? '' : '/'}${optimized}`;
  }

  private parseStatus(statusText: string): string {
    const normalized = statusText.toLowerCase();
    if (normalized.includes('ongoing')) return NovelStatus.Ongoing;
    if (normalized.includes('completed')) return NovelStatus.Completed;
    if (normalized.includes('hiatus')) return NovelStatus.OnHiatus;
    if (normalized.includes('dropped')) return NovelStatus.Cancelled;
    return NovelStatus.Unknown;
  }

  private extractAuthor(
    $: CheerioAPI,
    heading: ReturnType<CheerioAPI>,
  ): string | undefined {
    const metaAuthor = $('meta[property="book:author"]')
      .attr('content')
      ?.trim();
    if (metaAuthor) return metaAuthor;

    let ldAuthor: string | undefined;
    $('script[type="application/ld+json"]').each((_, el) => {
      if (ldAuthor) return;
      const raw = $(el).html();
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          '@type'?: string;
          author?: { name?: string } | { name?: string }[];
        };
        if (parsed['@type'] !== 'Book') return;
        const author = parsed.author;
        if (Array.isArray(author)) {
          ldAuthor = author[0]?.name?.trim() || undefined;
        } else {
          ldAuthor = author?.name?.trim() || undefined;
        }
      } catch {
        // Ignore malformed JSON-LD blocks
      }
    });
    if (ldAuthor) return ldAuthor;

    const siblingParagraphs = heading.siblings('p');
    return siblingParagraphs.length > 1
      ? siblingParagraphs.last().text().trim() || undefined
      : undefined;
  }

  private parseNovelCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $('a[href^="/novel/"]').each((_, el) => {
      const href = $(el).attr('href')?.trim() || '';
      if (!href || seen.has(href)) return;
      const img = $(el).find('img.object-cover').first();
      const name =
        $(el).find('h2').first().text().trim() || img.attr('alt')?.trim() || '';
      if (!name) return;
      seen.add(href);
      novels.push({
        name,
        cover: this.resolveCover(img.attr('src')),
        path: href,
      });
    });
    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params: string[] = [];
    const sort = showLatestNovels
      ? 'latest'
      : filters?.sort?.value || 'popular';
    params.push(`sort=${encodeURIComponent(sort)}`);

    const status = filters?.status?.value;
    if (status) {
      params.push(`status=${encodeURIComponent(status)}`);
    }

    const genres = filters?.genre?.value;
    if (genres && genres.length > 0) {
      params.push(`genre=${genres.map(g => encodeURIComponent(g)).join(',')}`);
    }

    if (pageNo > 1) {
      params.push(`page=${pageNo}`);
    }

    const $ = await this.getCheerio(`${this.site}/browse?${params.join('&')}`);
    return this.parseNovelCards($);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const pageParam = pageNo > 1 ? `&page=${pageNo}` : '';
    const url = `${this.site}/browse?q=${encodeURIComponent(searchTerm)}${pageParam}`;
    const $ = await this.getCheerio(url, { search: true });
    return this.parseNovelCards($);
  }

  private extractRscText(html: string): string {
    const parts: string[] = [];
    const pushPattern = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
    let match: RegExpExecArray | null;
    while ((match = pushPattern.exec(html)) !== null) {
      parts.push(decodeJsonString(match[1]));
    }
    return parts.join('');
  }

  private indexRscChunks(rscText: string): Record<string, string> {
    const chunks: Record<string, string> = {};
    for (const line of rscText.split('\n')) {
      const lineMatch = line.match(/^([0-9a-f]+):(.*)$/);
      if (lineMatch) {
        chunks[lineMatch[1]] = lineMatch[2];
      }
    }
    return chunks;
  }

  private parseChapterNumber(
    displayNum: string | undefined,
    slugNum: string,
  ): number {
    const parsed = displayNum ? parseFloat(displayNum) : NaN;
    return !isNaN(parsed) ? parsed : parseFloat(slugNum.replace('-', '.'));
  }

  private addChapter(
    collector: ChapterCollector,
    path: string,
    chapterNumber: number,
    name: string,
    releaseTime: string | null,
  ): boolean {
    if (collector.seen.has(path)) return false;
    collector.seen.add(path);
    collector.chapters.push({
      name: name || `Chapter ${chapterNumber}`,
      path,
      chapterNumber,
      releaseTime,
    });
    return true;
  }

  /**
   * Beyond the small SSR-visible slice, HangulPlanet's chapter list lives
   * inside the Next.js RSC ("flight") payload, with some rows outlined into
   * separate `$L<hex>` chunk references.
   */
  private parseChaptersFromRsc(
    html: string,
    collector: ChapterCollector,
  ): number {
    const rscText = this.extractRscText(html);
    if (!rscText) return 0;

    const chunks = this.indexRscChunks(rscText);
    const hrefPattern = /"href":"([^"]*\/chapter-(\d+(?:-\d+)?))"/g;
    const WINDOW = 900;
    let added = 0;
    let match: RegExpExecArray | null;

    while ((match = hrefPattern.exec(rscText)) !== null) {
      const path = match[1];
      if (collector.seen.has(path)) continue;

      const nextHrefIdx = rscText.indexOf(
        '"href":"',
        match.index + match[0].length,
      );
      const maxEnd = match.index + WINDOW;
      const entryEnd =
        nextHrefIdx !== -1 && nextHrefIdx < maxEnd ? nextHrefIdx : maxEnd;
      const windowText = rscText.slice(match.index, entryEnd);

      if (
        windowText.indexOf('"Start reading"') !== -1 ||
        windowText.indexOf('"book-open"') !== -1 ||
        windowText.indexOf('rounded-2xl') === -1
      ) {
        continue;
      }

      let metadataText = windowText;
      const lazyMatch = windowText.match(
        /"children":\[((?:"\$L[0-9a-f]+",?)+)\]/,
      );
      if (lazyMatch) {
        const resolvedChunks: string[] = [];
        const refPattern = /\$L([0-9a-f]+)/g;
        let refMatch: RegExpExecArray | null;
        while ((refMatch = refPattern.exec(lazyMatch[1])) !== null) {
          const chunkId = refMatch[1];
          if (HAS_OWN.call(chunks, chunkId)) {
            resolvedChunks.push(chunks[chunkId]);
          }
        }
        if (resolvedChunks.length > 0) {
          metadataText = resolvedChunks.join('\n');
        }
      }

      const numMatch = metadataText.match(
        /"tabular-nums"[^}]*"children":"(\d+(?:\.\d+)?)"/,
      );
      const chapterNumber = this.parseChapterNumber(numMatch?.[1], match[2]);

      const nameMatch = metadataText.match(
        /"line-clamp-1 flex-1 text-sm","children":"((?:[^"\\]|\\.)*)"/,
      );
      const dateMatch = metadataText.match(/"dateTime":"([^"]+)"/);

      if (
        this.addChapter(
          collector,
          path,
          chapterNumber,
          nameMatch ? decodeJsonString(nameMatch[1]) : '',
          dateMatch ? dateMatch[1] : null,
        )
      ) {
        added++;
      }
    }

    return added;
  }

  private parseChaptersFromDom(
    $: CheerioAPI,
    collector: ChapterCollector,
  ): number {
    let added = 0;
    $('#chapters a[href*="/chapter-"]').each((_, el) => {
      const href = $(el).attr('href')?.trim() || '';
      const chapterNumMatch = href.match(/chapter-(\d+(?:-\d+)?)$/);
      if (!href || !chapterNumMatch || collector.seen.has(href)) return;

      const badgeNum = $(el).find('.tabular-nums').first().text().trim();
      const chapterNumber = this.parseChapterNumber(
        badgeNum,
        chapterNumMatch[1],
      );
      const name = $(el).find('.line-clamp-1').text().trim();
      const releaseTime = $(el).find('time').attr('datetime') || null;

      if (this.addChapter(collector, href, chapterNumber, name, releaseTime)) {
        added++;
      }
    });
    return added;
  }

  private extractMaxCpage(html: string): number {
    let maxPage = 1;
    const cpagePattern = /[?&]cpage=(\d+)/g;
    let match: RegExpExecArray | null;
    while ((match = cpagePattern.exec(html)) !== null) {
      const page = parseInt(match[1], 10);
      if (!isNaN(page) && page > maxPage) {
        maxPage = page;
      }
    }
    return Math.min(maxPage, MAX_CHAPTER_PAGES);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const cleanPath = this.normalizePath(novelPath);
    const firstHtml = await this.fetchHtml(this.site + cleanPath, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = parseHTML(firstHtml);

    const coverSrc = $('img.object-cover').first().attr('src');
    const heading = $('h1').first();

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: heading.text().trim(),
      author: this.extractAuthor($, heading),
      cover: this.resolveCover(coverSrc),
      summary: $('.prose').first().text().trim(),
      status: this.parseStatus($('span[data-slot="badge"]').first().text()),
      genres: $('a[href*="browse?genre="]')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(', '),
    };

    const collector: ChapterCollector = {
      chapters: [],
      seen: new Set<string>(),
    };

    this.parseChaptersFromRsc(firstHtml, collector);
    this.parseChaptersFromDom($, collector);

    let maxPage = this.extractMaxCpage(firstHtml);
    let page = 2;
    while (page <= maxPage) {
      const batchPages: number[] = [];
      for (let i = 0; i < CHAPTER_PAGE_BATCH_SIZE && page + i <= maxPage; i++) {
        batchPages.push(page + i);
      }

      const pagesHtml = await Promise.all(
        batchPages.map(p =>
          this.fetchHtml(`${this.site}${cleanPath}?cpage=${p}`),
        ),
      );

      let batchAdded = 0;
      for (const pageHtml of pagesHtml) {
        const discoveredMax = this.extractMaxCpage(pageHtml);
        if (discoveredMax > maxPage) {
          maxPage = discoveredMax;
        }
        let added = this.parseChaptersFromRsc(pageHtml, collector);
        if (added === 0) {
          added = this.parseChaptersFromDom(parseHTML(pageHtml), collector);
        }
        batchAdded += added;
      }

      if (batchAdded === 0) break;
      page += batchPages.length;
    }

    novel.chapters = collector.chapters.sort(
      (a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0),
    );
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const cleanPath = this.normalizePath(chapterPath);
    const url = this.site + cleanPath;
    const $ = await this.getCheerio(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });

    const content = $('article[data-reader-article="true"] .reader-prose');

    // Remove the TL/ED credit (annoying for TTS)
    content
      .find('p')
      .first()
      .each((_, el) => {
        if ($(el).text().trim().startsWith('TL/ED')) {
          $(el).remove();
        }
      });

    const html = content.html()?.trim() || '';
    const hasImage = /<img\b/i.test(html);
    const textContent = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!hasImage && !textContent) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    return html;
  }
}

export default new HangulPlanetPlugin();
