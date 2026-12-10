import { load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  isPluginError,
  PluginError,
} from '@libs/pluginError';

const SITE = 'https://kaoritranslation.blogspot.com';
const LIST_PAGE = 30;
// Blogger caps feed pages well below max-results and the cap varies per feed,
// so always advance start-index by the number of entries actually returned.
const FEED_PAGE = 25;
const FEED_FIELDS = 'entry(title,link,category,published,media$thumbnail)';

// Labels that are not a series title.
const SKIP_LABELS = new Set(['event', 'events', 'info', 'pengumuman']);

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

// Blogger's q= is literal, so "Doraku" misses a title written "Dōraku";
// local matching compares deaccented text instead.
const deaccent = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Feed thumbnails are 72px; Blogger serves a bigger rendition of the same file.
const hdCover = (url?: string) =>
  url ? url.replace(/\/(?:s|w)\d+(?:-[^/]*)?\/([^/]+)$/, '/s640/$1') : '';

const stripIndexSuffix = (name: string) =>
  collapse(name)
    .replace(
      /\s*\[(LN|WN|Novel|Manga|Manhwa|Completed|Indonesia|Bahasa Indonesia)[^\]]*\]\s*/gi,
      ' ',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();

const safeDecode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

type FeedEntry = {
  title: { $t: string };
  published?: { $t: string };
  link: { rel: string; href: string }[];
  category?: { term: string }[];
  media$thumbnail?: { url: string };
};

type FeedJson = {
  feed?: {
    entry?: FeedEntry[];
    'openSearch$totalResults'?: { $t: string | number };
  };
};

// The index post title carries no chapter keyword; chapter posts do. The
// site writes the illustration post as "Illustrasi" (double l).
const isChapterTitle = (title: string) =>
  /chapter|prolog|prelude|epilog|interlude|illustrasi|ilustrasi|afterword|oneshot|\bvol(?:ume)?\.?\s*\d+\b|\bv\d+\b/i.test(
    title,
  );

const entryPath = (entry?: FeedEntry) =>
  (entry?.link?.find(link => link.rel === 'alternate')?.href || '')
    .replace(SITE, '')
    .split('?')[0];

const entryLabel = (entry?: FeedEntry) =>
  (entry?.category || [])[0]?.term || '';

// Every series is a Blogger label and the site has no server-rendered
// catalogue, so the list is assembled from two cheap feeds: the newest posts
// (which is the only way to see fresh series that lack a "Sinopsis" block) and
// Blogger's q= index, which returns one entry per series for most titles.
type Series = {
  label: string;
  latest: string;
  cover: string;
  index: string;
};

const catalogue = {
  series: new Map<string, Series>(),
  order: [] as string[],
  queryStart: 1,
  queryDone: false,
  seeded: false,
  listed: null as Series[] | null,
};

const seriesItem = (series: Series): Plugin.NovelItem => ({
  name: stripIndexSuffix(series.label) || series.label,
  path: `/search/label/${encodeURIComponent(series.label)}`,
  cover: series.cover,
});

class KaoriTranslationPlugin implements Plugin.PluginBase {
  id = 'kaoritranslation.blogspot.com';
  name = 'Kaori Translation';
  // Query keeps the icon URL stable per artwork: the app caches bitmaps by URL.
  icon = 'src/id/kaoritranslation/icon.png?v=4';
  site = SITE;
  version = '1.1.3';

  // A cold connection to Blogger sometimes dies before the TLS handshake
  // finishes, which shows up as a raw fetch failure; one retry is enough.
  private async request(url: string, isSearch = false): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchApi(url);
        checkResponse(res, { search: isSearch });
        const text = await res.text();
        assertNoChallenge(text);
        return text;
      } catch (error) {
        if (attempt >= 2 || isPluginError(error)) throw error;
      }
    }
  }

  private async fetchHtml(url: string, isSearch = false): Promise<string> {
    return this.request(url, isSearch);
  }

  private async fetchFeedPage(
    url: string,
    isSearch = false,
  ): Promise<FeedEntry[]> {
    const text = await this.request(url, isSearch);
    let json: FeedJson;
    try {
      json = JSON.parse(text) as FeedJson;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    return json.feed?.entry || [];
  }

  private takeEntries(entries: FeedEntry[]): void {
    for (const entry of entries) {
      const label = entryLabel(entry);
      if (!label) continue;
      let series = catalogue.series.get(label);
      if (!series) {
        series = { label, latest: '', cover: '', index: '' };
        catalogue.series.set(label, series);
        catalogue.order.push(label);
      }
      if (!isChapterTitle(entry.title.$t) && !series.index) {
        series.index = entryPath(entry);
      }
      if (!series.cover && entry.media$thumbnail?.url) {
        series.cover = hdCover(entry.media$thumbnail.url);
      }
      const published = entry.published?.$t || '';
      if (published > series.latest) series.latest = published;
    }
    catalogue.listed = null;
  }

  // Series that only ever got an index post still belong to the list; a
  // volume label ("Oregairu Vol 14") is not a series of its own.
  private listed(): Series[] {
    if (catalogue.listed) return catalogue.listed;
    const all = catalogue.order
      .map(label => catalogue.series.get(label))
      .filter((series): series is Series => {
        if (!series) return false;
        return !SKIP_LABELS.has(series.label.toLowerCase());
      });
    const kept = all.filter(
      series =>
        !all.some(
          other =>
            other !== series &&
            series.label
              .toLowerCase()
              .startsWith(`${other.label.toLowerCase()} `),
        ),
    );
    kept.sort((a, b) => b.latest.localeCompare(a.latest));
    // Two labels can clean up to the same title ("[LN] X" and "X").
    const names = new Set<string>();
    const unique = kept.filter(series => {
      const name = (
        stripIndexSuffix(series.label) || series.label
      ).toLowerCase();
      if (names.has(name)) return false;
      names.add(name);
      return true;
    });
    catalogue.listed = unique;
    return unique;
  }

  private async scanQuery(): Promise<void> {
    const entries = await this.fetchFeedPage(
      `${SITE}/feeds/posts/default?q=Sinopsis&alt=json&max-results=150` +
        `&start-index=${catalogue.queryStart}&fields=${FEED_FIELDS}`,
    );
    if (!entries.length) {
      catalogue.queryDone = true;
      return;
    }
    this.takeEntries(entries);
    catalogue.queryStart += entries.length;
  }

  // The newest posts are the only way to see a fresh series that has no
  // "Sinopsis" block yet, so one page of them is merged into the catalogue.
  private async scanLatest(): Promise<void> {
    const entries = await this.fetchFeedPage(
      `${SITE}/feeds/posts/default?alt=json&max-results=${FEED_PAGE}` +
        `&fields=${FEED_FIELDS}`,
    );
    this.takeEntries(entries);
  }

  // The q= index knows most series in one or two requests. With 43 entries
  // per page and 337 labels, the two sources above are the whole catalogue.
  private async ensureCatalogue(target: number): Promise<void> {
    if (!catalogue.seeded) {
      catalogue.seeded = true;
      await this.scanLatest();
    }
    while (!catalogue.queryDone && this.listed().length < target) {
      await this.scanQuery();
    }
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    await this.ensureCatalogue(pageNo * LIST_PAGE);
    const offset = (pageNo - 1) * LIST_PAGE;
    return this.listed()
      .slice(offset, offset + LIST_PAGE)
      .map(seriesItem);
  }

  private matches(label: string, tokens: string[]): boolean {
    const haystack = deaccent(collapse(label).toLowerCase());
    return tokens.every(token => haystack.includes(token));
  }

  private seriesFromEntries(entries: FeedEntry[]): Plugin.NovelItem[] {
    const covers = new Map<string, string>();
    const labels: string[] = [];
    for (const entry of entries) {
      const label = entryLabel(entry);
      if (!label || covers.has(label) || SKIP_LABELS.has(label.toLowerCase())) {
        continue;
      }
      covers.set(label, hdCover(entry.media$thumbnail?.url));
      labels.push(label);
    }
    const kept = labels.filter(
      label =>
        !labels.some(
          other =>
            other !== label &&
            label.toLowerCase().startsWith(`${other.toLowerCase()} `),
        ),
    );
    return kept.map(label => ({
      name: stripIndexSuffix(label) || label,
      path: `/search/label/${encodeURIComponent(label)}`,
      cover: covers.get(label) || '',
    }));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const term = collapse(searchTerm);
    if (!term) return [];
    const tokens = deaccent(term.toLowerCase()).split(/\s+/).filter(Boolean);
    const offset = (pageNo - 1) * LIST_PAGE;

    // Blogger's own search is fast and correct for most titles.
    const entries = await this.fetchFeedPage(
      `${SITE}/feeds/posts/default?q=${encodeURIComponent(term)}` +
        `&alt=json&max-results=150&fields=${FEED_FIELDS}`,
      true,
    ).catch(() => [] as FeedEntry[]);
    // Blogger's own search looks at titles and text, so it still finds a
    // series whose label differs from the searched title ("Yahari" -> the
    // "Oregairu" label), which is why its hits are kept as a second choice.
    const items = this.seriesFromEntries(entries);
    const hits = items.filter(item => this.matches(item.name, tokens));
    if (hits.length) return hits.slice(offset, offset + LIST_PAGE);
    if (items.length) return items.slice(offset, offset + LIST_PAGE);

    // No literal hit: Blogger's q= cannot see diacritics ("Doraku" vs
    // "Dōraku"), so fall back to the q= index and compare labels locally.
    while (!catalogue.queryDone) await this.scanQuery();
    return this.listed()
      .filter(series => this.matches(series.label, tokens))
      .slice(offset, offset + LIST_PAGE)
      .map(seriesItem);
  }

  // Chapter posts sometimes live under a volume label while the index post
  // sits under the bare title, so a single label feed can miss every chapter.
  private async relatedLabels(label: string): Promise<string[]> {
    const base = collapse(label).toLowerCase();
    const labels = new Set<string>([label]);
    const related = (name: string) => {
      if (!name || name === label) return;
      const key = collapse(name).toLowerCase();
      if (key.startsWith(base) || base.startsWith(key)) labels.add(name);
    };
    catalogue.order.forEach(related);
    if (labels.size > 1) return Array.from(labels);

    const entries = await this.fetchFeedPage(
      `${SITE}/feeds/posts/default?q=${encodeURIComponent(label)}` +
        `&alt=json&max-results=${LIST_PAGE}&fields=${FEED_FIELDS}`,
    ).catch(() => [] as FeedEntry[]);
    entries.forEach(entry => related(entryLabel(entry)));
    return Array.from(labels);
  }

  private async labelPosts(label: string): Promise<FeedEntry[]> {
    const entries: FeedEntry[] = [];
    let start = 1;
    while (start <= 5000) {
      const page = await this.fetchFeedPage(
        `${SITE}/feeds/posts/default/-/${encodeURIComponent(label)}` +
          `?alt=json&max-results=${FEED_PAGE}&start-index=${start}` +
          `&fields=${FEED_FIELDS}`,
      );
      if (!page.length) break;
      entries.push(...page);
      start += page.length;
    }
    return entries;
  }

  // The index post lists every chapter as a link, so one page replaces a walk
  // through the label feed; volume headings give the links their context.
  private chaptersFromIndex(
    $: ReturnType<typeof parseHTML>,
  ): Plugin.ChapterItem[] {
    const postBody = $('.post-body.entry-content').first();
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    let volume = '';
    postBody.find('*').each((_, el) => {
      const node = $(el);
      const tag = (el as { tagName?: string }).tagName?.toLowerCase() || '';
      // Volume headings are plain paragraphs on some posts and bold text on
      // others, so a heading is any link-free element that reads "Volume N".
      const heading = node.find('a').length
        ? null
        : collapse(node.text()).match(/^volume\s*(\d+)$/i);
      if (heading) volume = `Volume ${heading[1]}`;
      if (tag !== 'a') return;
      const text = collapse(node.text());
      const href = (node.attr('href') || '').replace(SITE, '').split('?')[0];
      if (!href.startsWith('/20') || !isChapterTitle(text) || seen.has(href)) {
        return;
      }
      seen.add(href);
      chapters.push({
        name: volume ? `${volume} ${text}` : text,
        path: href,
        chapterNumber: chapters.length + 1,
      });
    });
    return chapters;
  }

  private chaptersFromEntries(entries: FeedEntry[], indexPath: string) {
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      const path = entryPath(entry);
      if (!path || path === indexPath || seen.has(path)) continue;
      seen.add(path);
      const name = collapse(entry.title.$t);
      const num =
        name.match(/chapter\s*(\d+)/i)?.[1] ||
        path.match(/chapter-(\d+)/i)?.[1];
      chapters.push({
        name,
        path,
        chapterNumber: num ? parseInt(num, 10) : undefined,
        releaseTime: entry.published?.$t,
      });
    }
    chapters.sort((a, b) =>
      (a.releaseTime || '').localeCompare(b.releaseTime || ''),
    );
    return chapters;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const cleanPath = novelPath.split('?')[0];
    const labelMatch = cleanPath.match(/\/search\/label\/(.+)$/i);
    let label = labelMatch ? safeDecode(labelMatch[1]) : '';

    // Post paths (search results, library entries) carry no label in the URL;
    // `path=` resolves that exact entry without a fuzzy title query.
    if (!label) {
      const entries = await this.fetchFeedPage(
        `${SITE}/feeds/posts/default?alt=json&path=${encodeURIComponent(cleanPath)}` +
          `&fields=${FEED_FIELDS}`,
      ).catch(() => [] as FeedEntry[]);
      label = entryLabel(entries[0]);
    }

    const known = catalogue.series.get(label);
    let entries: FeedEntry[] = [];
    let indexPath = known?.index || '';

    if (!indexPath) {
      entries = await this.labelPosts(label);
      indexPath =
        entryPath(
          entries.find(entry => !isChapterTitle(entry.title.$t)) || entries[0],
        ) || '';
    }

    const body = indexPath
      ? await this.fetchHtml(this.resolveUrl(indexPath)).catch(() => '')
      : '';
    const $ = body ? parseHTML(body) : undefined;
    const postBody = $?.('.post-body.entry-content').first();

    // Cheerio text() glues adjacent blocks together ("IrisuIllustrator"),
    // so labels are matched on their own name plus colon instead of on word
    // boundaries. Newer posts write the Sinopsis heading without a colon.
    const plain = collapse(postBody?.text() || '');
    const META_LABELS =
      'Judul|Alternatif|Alternate Tittle|Japanese Tittle|Genre|Author|Artist|' +
      'Illustrator|Ilustrator|Type|Status In COO|Status|Year|Tahun Rilis|' +
      'Source|Sumber|Sinopsis';
    const metaLine = (metaLabel: string, optionalColon = false): string => {
      const tail =
        `(?=(?:(?:${META_LABELS})\\s*:)|Sinopsis|List Volume|` +
        'Daftar (?:Volume|Chapter|Isi)|Baca Juga|Related Posts|' +
        'Volume\\s*\\d+|Illustrasi|Ilustrasi|Chapter\\s*\\d+|' +
        'Prolog|Epilog|Afterword|$)';
      const re = new RegExp(
        `(?:${metaLabel})${optionalColon ? '\\s*:?\\s*' : '\\s*:\\s*'}([^]*?)${tail}`,
        'i',
      );
      const m = plain.match(re);
      return m ? collapse(m[1]).replace(/[\s—–-]+$/, '') : '';
    };

    let chapters = $ ? this.chaptersFromIndex($) : [];
    if (!chapters.length) {
      // The index post often links no chapter at all (they sit under a volume
      // label), so the label feeds are the only complete source.
      if (!entries.length) entries = await this.labelPosts(label);
      chapters = this.chaptersFromEntries(entries, indexPath);
      if (!chapters.length) {
        const labels = await this.relatedLabels(label);
        for (const name of labels) {
          entries.push(...(await this.labelPosts(name)));
        }
        chapters = this.chaptersFromEntries(entries, indexPath);
      }
    }

    const genreText = metaLine('Genre');
    const author = metaLine('Author');
    const artist = metaLine('Artist|Illustrator|Ilustrator');
    // Newer posts write the heading without a colon.
    const sinopsis = metaLine('Sinopsis') || metaLine('Sinopsis', true);
    const type = metaLine('Type');
    const statusText = metaLine('Status In COO');
    const status = /complete|tamat|selesai/i.test(statusText)
      ? NovelStatus.Completed
      : statusText
        ? NovelStatus.Ongoing
        : NovelStatus.Unknown;
    const title = $?.('h1.entry-title').first().text().trim() || '';
    const pageCover = postBody?.find('img').first().attr('src') || '';

    return {
      name: stripIndexSuffix(label || title) || 'Tanpa Judul',
      // The app stores the novel under the path that opened it, so the detail
      // path must stay identical to the tapped item (label path or post path).
      path: novelPath,
      cover:
        known?.cover || hdCover(entries[0]?.media$thumbnail?.url) || pageCover,
      author: author || undefined,
      artist: artist || undefined,
      summary: sinopsis || undefined,
      status,
      genres: genreText || undefined,
      info: [
        ...(type ? [{ label: 'Type', value: type }] : []),
        ...(label ? [{ label: 'Label', value: label }] : []),
      ],
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.resolveUrl(chapterPath);
    const body = await this.fetchHtml(url);
    const $ = parseHTML(body);
    const content = $('.post-body.entry-content').first();
    if (!content.length) {
      throw createPluginError(PluginError.ChapterNotFound, { url });
    }
    const html = sanitizeContent($, content, {
      baseUrl: url,
      // The theme injects a related-post skeleton inside the post body.
      remove: 'ins.adsbygoogle, .adsbygoogle, .related-middle, input#lightbox',
    });
    if (!html) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return html;
  }

  resolveUrl = (path: string): string => {
    if (path.startsWith('http')) return path;
    return `${SITE}${path.startsWith('/') ? '' : '/'}${path}`;
  };
}

export default new KaoriTranslationPlugin();
