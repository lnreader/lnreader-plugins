import { load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';

const SITE = 'https://misonovel.com/';

function resolveCoverUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed, SITE);
    // Unwrap Next.js image optimizer URLs (/_next/image?url=%2Fcovers%2F...) to direct CDN cover paths.
    if (parsed.pathname === '/_next/image') {
      const inner = parsed.searchParams.get('url');
      if (inner) return new URL(inner, SITE).toString();
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function mapStatus(raw: string | undefined): string {
  switch ((raw || '').trim().toLowerCase()) {
    case 'ongoing':
      return NovelStatus.Ongoing;
    case 'completed':
      return NovelStatus.Completed;
    case 'hiatus':
      return NovelStatus.OnHiatus;
    case 'dropped':
    case 'cancelled':
      return NovelStatus.Cancelled;
    default:
      return NovelStatus.Unknown;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class MisoNovelPlugin implements Plugin.PluginBase {
  id = 'misonovel';
  name = 'MisoNovel';
  icon = 'src/en/misonovel/icon.png';
  site = SITE;
  version = '1.0.0';

  filters = {
    sort: {
      label: 'Sort by',
      value: 'popular',
      type: FilterTypes.Picker,
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Recently Updated', value: 'updated' },
        { label: 'Newest', value: 'new' },
        { label: 'Top Rated', value: 'rating' },
        { label: 'Most Chapters', value: 'chapters' },
      ],
    },
    type: {
      label: 'Type',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        { label: 'Fanfiction', value: 'fanfiction' },
        { label: 'Original', value: 'original' },
      ],
    },
    status: {
      label: 'Status',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'ongoing' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
      ],
    },
    genre: {
      label: 'Genre',
      value: '',
      type: FilterTypes.Picker,
      options: [
        { label: 'All', value: '' },
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Harem', value: 'harem' },
        { label: 'Horror', value: 'horror' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Romance', value: 'romance' },
        { label: 'Sci-Fi', value: 'sci-fi' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Yuri', value: 'yuri' },
      ],
    },
  } satisfies Filters;

  private async fetchHtml(
    url: string,
    options?: {
      search?: boolean;
      notFoundCode?: (typeof PluginError)[keyof typeof PluginError];
    },
  ): Promise<string> {
    const res = await fetchApi(url);
    checkResponse(res, options);
    const html = await res.text();
    assertNoChallenge(html, url, res.url);
    return html;
  }

  private parseBrowseList(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('ul[aria-label="Results"] > li').each((_, el) => {
      const row = $(el);
      const link = row.find('h3 a[href^="/book/"]').first();
      const href = link.attr('href');
      if (!href) return;

      const path = href.replace(/^\//, '').split(/[?#]/)[0];
      if (!path || seen.has(path)) return;
      seen.add(path);

      const titleClone = link.clone();
      titleClone.find('span').remove();
      const name = titleClone.text().trim() || link.text().trim();
      if (!name) return;

      const img = row.find('img').first();
      const cover = resolveCoverUrl(img.attr('src'));
      novels.push({ name, path, cover });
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
    const params = new URLSearchParams();
    params.set(
      'sort',
      showLatestNovels ? 'updated' : filters?.sort?.value || 'popular',
    );
    if (filters?.type?.value) params.set('type', filters.type.value);
    if (filters?.status?.value) params.set('status', filters.status.value);
    if (filters?.genre?.value) params.set('genre', filters.genre.value);
    if (pageNo > 1) params.set('page', String(pageNo));

    const html = await this.fetchHtml(
      `${this.site}browse?${params.toString()}`,
    );
    return this.parseBrowseList(html);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams();
    params.set('q', searchTerm.trim());
    if (pageNo > 1) params.set('page', String(pageNo));

    const html = await this.fetchHtml(
      `${this.site}browse?${params.toString()}`,
      {
        search: true,
      },
    );
    return this.parseBrowseList(html);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const cleanPath = novelPath.replace(/^\//, '').split(/[?#]/)[0];
    const html = await this.fetchHtml(`${this.site}${cleanPath}`, {
      notFoundCode: PluginError.NovelNotFound,
    });
    const $ = parseHTML(html);

    const h1 = $('h1').first().clone();
    h1.find('span').remove();
    const name =
      h1.text().trim() ||
      $('meta[property="og:title"]').attr('content')?.trim() ||
      cleanPath;

    const coverSrc =
      $('aside img').first().attr('src') ||
      $('meta[property="og:image"]').attr('content');
    const cover = resolveCoverUrl(coverSrc);

    const status = mapStatus($('dd[data-status]').first().attr('data-status'));

    let author: string | undefined;
    $('aside details dl > div').each((_, el) => {
      const dt = $(el).find('dt').text().trim().toLowerCase();
      if (dt.includes('author')) {
        const val = $(el).find('dd').text().trim();
        if (val && val.toLowerCase() !== 'not listed') author = val;
      }
    });

    let rating: number | undefined;
    let ratingCount: number | undefined;
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const parsed = JSON.parse($(el).text()) as Record<string, unknown>;
        const nodes = Array.isArray(parsed['@graph'])
          ? (parsed['@graph'] as Record<string, unknown>[])
          : [parsed];
        for (const node of nodes) {
          if (!author && node.author && typeof node.author === 'object') {
            const aName = (node.author as Record<string, unknown>).name;
            if (typeof aName === 'string' && aName.trim()) {
              author = aName.trim();
            }
          }
          if (
            node.aggregateRating &&
            typeof node.aggregateRating === 'object'
          ) {
            const agg = node.aggregateRating as Record<string, unknown>;
            const rv = Number(agg.ratingValue);
            const rc = Number(agg.ratingCount);
            if (Number.isFinite(rv) && rv > 0) rating = rv;
            if (Number.isFinite(rc) && rc > 0) ratingCount = rc;
          }
        }
      } catch {
        // Ignore non-JSON or malformed structured data blocks.
      }
    });

    const summaryParts: string[] = [];
    $('section[aria-labelledby="book-description-title"] p').each((_, el) => {
      const text = $(el).text().trim();
      if (text) summaryParts.push(text);
    });
    if (summaryParts.length === 0) {
      $('section[aria-labelledby="reader-guide-title"] p').each((_, el) => {
        const text = $(el).text().trim();
        if (text) summaryParts.push(text);
      });
    }
    const summary =
      summaryParts.join('\n\n') ||
      $('meta[name="description"]').attr('content')?.trim() ||
      '';

    const genreSet = new Set<string>();
    $(
      'ul[aria-label="Genres"] a, ul[aria-label="Tags"] a, ul[aria-label="Fandoms"] a',
    ).each((_, el) => {
      const label = $(el).text().trim();
      if (label) genreSet.add(label);
    });

    const chapters: Plugin.ChapterItem[] = [];
    const seenChapters = new Set<string>();
    const chapterPrefix = `/${cleanPath}/chapter/`;

    $(`section#chapters a[href^="${chapterPrefix}"]`).each((_, el) => {
      const link = $(el);
      const href = link.attr('href');
      if (!href) return;

      const path = href.replace(/^\//, '').split(/[?#]/)[0];
      if (!path || seenChapters.has(path)) return;
      seenChapters.add(path);

      const numMatch = path.match(/\/chapter\/(\d+)$/);
      const chapterNumber = numMatch ? Number(numMatch[1]) : undefined;
      const releaseTime = link.find('time').first().attr('datetime') || null;

      const titleClone = link.clone();
      titleClone.find('time').remove();
      // Remove leading chapter-number span and metadata badges ("Original title", "Free account", etc.).
      const spans = titleClone.find('span');
      const rawTitle =
        spans
          .filter((_, s) => {
            const cls = $(s).attr('class') || '';
            const txt = $(s).text().trim();
            if (!txt) return false;
            if (chapterNumber !== undefined && txt === String(chapterNumber)) {
              return false;
            }
            if (
              /^(Original title|Free account|Current|Last read)$/i.test(txt)
            ) {
              return false;
            }
            return !/chapterText|chapterTitleWrap/i.test(cls);
          })
          .first()
          .text()
          .trim() || titleClone.text().replace(/\s+/g, ' ').trim();

      let chapterName = rawTitle;
      if (chapterNumber !== undefined) {
        if (!chapterName || chapterName === String(chapterNumber)) {
          chapterName = `Chapter ${chapterNumber}`;
        } else if (!/^chapter\s+\d+/i.test(chapterName)) {
          chapterName = `Chapter ${chapterNumber}: ${chapterName}`;
        }
      }

      chapters.push({
        name: chapterName,
        path,
        chapterNumber,
        releaseTime,
      });
    });

    chapters.sort((a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0));

    return {
      path: cleanPath,
      name,
      cover,
      author,
      status,
      summary,
      genres: Array.from(genreSet).join(', '),
      rating,
      ratingCount,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const cleanPath = chapterPath.replace(/^\//, '').split(/[?#]/)[0];
    const url = `${this.site}${cleanPath}`;
    const html = await this.fetchHtml(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });
    const $ = parseHTML(html);

    const body = $('article div[translate="yes"]').first();
    if (!body.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    body
      .find(
        'script, style, iframe, object, embed, form, input, button, link, meta, base, svg, math',
      )
      .remove();
    body.find('*').each((_, el) => {
      const node = $(el);
      const attribs =
        'attribs' in el && el.attribs
          ? (el.attribs as Record<string, string>)
          : {};
      Object.keys(attribs).forEach(attr => {
        const lower = attr.toLowerCase();
        if (
          lower.startsWith('on') ||
          lower === 'srcdoc' ||
          lower === 'formaction'
        ) {
          node.removeAttr(attr);
          return;
        }
        if (lower === 'href' || lower === 'src' || lower === 'xlink:href') {
          const val = (attribs[attr] || '').trim();
          const safe =
            /^https?:\/\//i.test(val) ||
            (val.startsWith('/') && !val.startsWith('//'));
          if (!safe) {
            node.removeAttr(attr);
          }
        }
      });
    });

    const heading = $('article h1').first().text().trim();
    const contentHtml = body.html()?.trim() || '';
    if (!contentHtml) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }

    const isSignupGated = $('[data-signup-gate-wall]').length > 0;
    const gateFooter = isSignupGated
      ? `<hr><p><strong>Continue reading free on MisoNovel:</strong> Sign in with a free account in WebView or visit <a href="${escapeHtml(url)}">${escapeHtml(url)}</a> to unlock the latest chapters.</p>`
      : '';

    return `${heading ? `<h2>${escapeHtml(heading)}</h2>` : ''}${contentHtml}${gateFooter}`;
  }
}

export default new MisoNovelPlugin();
