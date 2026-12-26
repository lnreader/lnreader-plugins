import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import {
  checkResponse,
  createPluginError,
  PluginError,
  type PluginErrorCode,
} from '@libs/pluginError';
import { load as loadCheerio } from 'cheerio';

// Omniscient Reader's Viewpoint (orv.pages.dev) — fan reader site for
// the novel, its sequel and the side stories.
// How the site is organised (verified live 2026-12-26):
//   * Three books: /stories/orv/ (main novel, completed),
//     /stories/cont/ (sequel, ongoing, chapters numbered from 553)
//     and /stories/side/ (side stories). Each story page is small
//     static HTML with cover, author, status and synopsis; the
//     chapter list is NOT in the page — the site's script loads it
//     from /meta/<slug>.json, an array of { index, title } where
//     index + 1 is the chapter number in the address
//     /stories/<slug>/read/ch_<number>. /meta/<slug>_meta.json has
//     title/author/chapter count/status (the counts printed on the
//     story pages lag behind it, so the JSON is the source of truth).
//   * This plugin lists the three books separately, each with its
//     own library entry, progress and downloads.
//   * Chapter pages are static HTML: the text is in
//     article.orv_main, starting with div.orv_title (chapter <h1> +
//     word count), then p.orv_line paragraphs, div.orv_quote and
//     div.orv_window system-message blocks, and occasional inline
//     illustrations in div.orv_image (relative
//     ../../../assets/images/... addresses, filenames contain
//     spaces). No footnotes seen on the site. Navigation, settings
//     and comments live outside the article.
//   * Covers are stable paths (/assets/covers/<slug>.webp), scraped
//     from the story pages with those addresses as fallback.

type Book = {
  slug: 'orv' | 'cont' | 'side';
  name: string;
  keywords: string;
  status: string;
  fallbackCover: string;
};

const BOOKS: Book[] = [
  {
    slug: 'orv',
    name: "Omniscient Reader's Viewpoint",
    keywords: 'orv omniscient reader viewpoint dokja kimcom main',
    status: NovelStatus.Completed,
    fallbackCover: 'https://orv.pages.dev/assets/covers/orv.webp',
  },
  {
    slug: 'cont',
    name: "Omniscient Reader's Viewpoint Sequel",
    keywords: 'orv omniscient reader viewpoint sequel continuation hakhyun',
    status: NovelStatus.Ongoing,
    fallbackCover: 'https://orv.pages.dev/assets/covers/cont.webp',
  },
  {
    slug: 'side',
    name: "Omniscient Reader's Viewpoint Side Stories",
    keywords: 'orv omniscient reader viewpoint side stories one shot',
    status: NovelStatus.Completed,
    fallbackCover: 'https://orv.pages.dev/assets/covers/side.webp',
  },
];

const clean = (text?: string): string =>
  (text || '').replace(/\s+/g, ' ').trim();

class OrvReader implements Plugin.PluginBase {
  id = 'orvreader';
  name = "Omniscient Reader's Viewpoint";
  icon = 'src/en/orvreader/icon.png';
  site = 'https://orv.pages.dev';
  version = '1.0.0';

  imageRequestInit = {
    headers: {
      Referer: 'https://orv.pages.dev/',
    },
  };

  /**
   * URL -> response text fetched in the last minute. popularNovels,
   * parseNovel and parseSuggestions all read the same story pages,
   * and apps commonly call them back to back.
   */
  private pageCache = new Map<string, { at: number; text: Promise<string> }>();

  private async request(url: string, notFoundCode?: PluginErrorCode) {
    const response = await fetchApi(url);
    // checkResponse classifies failures: a confirmed 404 becomes
    // notFoundCode (when given), 429/503/403 keep their retry /
    // WebView guidance instead of looking like a removed novel.
    return checkResponse(response, { notFoundCode });
  }

  /** Response text of a site URL (cached for a minute). */
  private pageText(
    url: string,
    notFoundCode?: PluginErrorCode,
  ): Promise<string> {
    const key = notFoundCode ? `${url}#${notFoundCode}` : url;
    const cached = this.pageCache.get(key);
    if (cached && Date.now() - cached.at < 60_000) return cached.text;
    const text = (async (): Promise<string> =>
      (await this.request(url, notFoundCode)).text())();
    this.pageCache.set(key, { at: Date.now(), text });
    // A failed fetch must not poison the cache for the next minute.
    text.catch(() => {
      if (this.pageCache.get(key)?.text === text) this.pageCache.delete(key);
    });
    return text;
  }

  /** Cover address scraped from the story page, fallback if that fails. */
  private async coverFor(book: Book): Promise<string> {
    try {
      const $ = loadCheerio(
        await this.pageText(`${this.site}/stories/${book.slug}/`),
      );
      const src = $('.cover img').first().attr('src');
      if (src) return new URL(src, `${this.site}/stories/${book.slug}/`).href;
    } catch {
      // Offline or site changed: the fallback may still load.
    }
    return book.fallbackCover;
  }

  private async toNovelItems(books: Book[]): Promise<Plugin.NovelItem[]> {
    return Promise.all(
      books.map(async book => ({
        name: book.name,
        path: `stories/${book.slug}`,
        cover: await this.coverFor(book),
      })),
    );
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    // The site has exactly three books; latest is the same list.
    if (pageNo > 1) return [];
    return this.toNovelItems(BOOKS);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const tokens = searchTerm.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const matches = BOOKS.filter(book => {
      const haystack = `${book.name} ${book.keywords}`.toLowerCase();
      return tokens.every(token => haystack.includes(token));
    });
    return this.toNovelItems(matches);
  }

  /** Accepts stories/<slug>, with or without slashes around. */
  private parseNovelPath(novelPath: string): Book {
    const match = /stories\/(orv|cont|side)/.exec(novelPath);
    const book = match && BOOKS.find(b => b.slug === match[1]);
    if (!book) throw createPluginError(PluginError.NovelNotFound);
    return book;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const book = this.parseNovelPath(novelPath);
    const $ = loadCheerio(
      await this.pageText(
        `${this.site}/stories/${book.slug}/`,
        PluginError.NovelNotFound,
      ),
    );
    const summary = clean($('.synopsis p').first().text());

    // Chapter list from the site's own meta JSON: index + 1 is the
    // chapter number used in the read address (the sequel starts at
    // index 552, i.e. chapter 553). Fetch failures keep their own
    // classification (only a confirmed 404 is NovelNotFound);
    // malformed JSON is an invalid response, not a removed novel.
    const chapterListText = await this.pageText(
      `${this.site}/meta/${book.slug}.json`,
      PluginError.NovelNotFound,
    );
    let entries: { index: number; title: string }[];
    try {
      entries = JSON.parse(chapterListText);
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
    if (!Array.isArray(entries))
      throw createPluginError(PluginError.InvalidResponse);
    const chapters: Plugin.ChapterItem[] = entries
      .filter(e => typeof e?.index === 'number' && e?.title)
      .map(e => ({
        name: clean(e.title),
        path: `stories/${book.slug}/read/ch_${e.index + 1}`,
        chapterNumber: e.index + 1,
      }))
      .sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));
    if (!chapters.length) throw createPluginError(PluginError.EmptyContent);

    // Author/status from the site's meta JSON so they cannot go
    // stale (e.g. the sequel completing); hardcoded values are
    // only a fallback if that file fails.
    let author = 'Sing Shong';
    let status = book.status;
    try {
      const meta = JSON.parse(
        await this.pageText(`${this.site}/meta/${book.slug}_meta.json`),
      );
      if (meta?.author) author = clean(meta.author);
      if (/complet/i.test(meta?.status || '')) status = NovelStatus.Completed;
      else if (/ongoing/i.test(meta?.status || ''))
        status = NovelStatus.Ongoing;
    } catch {
      // Keep the fallbacks.
    }

    return {
      name: book.name,
      path: `stories/${book.slug}`,
      cover: await this.coverFor(book),
      summary,
      author,
      status,
      chapters,
    };
  }

  /** The other two books on the site. */
  async parseSuggestions(novelPath: string): Promise<Plugin.NovelItem[]> {
    const book = this.parseNovelPath(novelPath);
    return this.toNovelItems(BOOKS.filter(b => b.slug !== book.slug));
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const match = /stories\/(orv|cont|side)\/read\/ch_(\d+)/.exec(chapterPath);
    if (!match) throw createPluginError(PluginError.ChapterNotFound);
    const [, slug, number] = match;
    const chapterUrl = `${this.site}/stories/${slug}/read/ch_${number}`;

    const html = await (
      await this.request(chapterUrl, PluginError.ChapterNotFound)
    ).text();
    const $ = loadCheerio(html);
    const article = $('article.orv_main').first();
    if (!article.length) throw createPluginError(PluginError.ChapterNotFound);

    // Chapter title + word count (the reader shows its own title),
    // plus any site chrome that can appear inside the article.
    article
      .find(
        'script, style, nav, button, dialog, form, select, input, ' +
          'svg, iframe, .orv_title, h1',
      )
      .remove();

    // Illustrations stay inline; make their addresses absolute
    // (filenames contain spaces, which URL encoding handles).
    article.find('img').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || '';
      let absolute = '';
      try {
        absolute = new URL(src, chapterUrl).href;
      } catch {
        absolute = '';
      }
      if (!/^https?:\/\//.test(absolute)) {
        $(el).remove();
        return;
      }
      const alt = $(el).attr('alt') || '';
      for (const attr of Object.keys(el.attribs || {})) $(el).removeAttr(attr);
      $(el).attr('src', absolute);
      if (alt) $(el).attr('alt', alt);
    });

    // Figure captions become plain caption paragraphs (caption set
    // as text, never interpolated into HTML); other links unwrap to
    // their text.
    article.find('figure').each((_, el) => {
      const caption = clean($(el).find('figcaption').first().text());
      $(el).find('figcaption').remove();
      if (caption) {
        const paragraph = $('<p></p>');
        paragraph.append($('<em></em>').text(caption));
        $(el).after(paragraph);
      }
    });
    article.find('a').each((_, el) => {
      $(el).replaceWith($(el).html() || '');
    });

    // Drop styling attributes the reader does not need; the
    // orv_quote / orv_window blocks stay as plain blocks.
    article.find('*').each((_, el) => {
      if (el.type !== 'tag' || el.name === 'img') return;
      for (const attr of Object.keys(el.attribs || {})) $(el).removeAttr(attr);
    });
    article.find('p').each((_, el) => {
      if (!clean($(el).text()) && !$(el).find('img').length) $(el).remove();
    });

    // Chapters end with a decorative <br><hr>; drop trailing ones.
    let last = article.children().last();
    while (last.length && (last.is('br') || last.is('hr'))) {
      last.remove();
      last = article.children().last();
    }

    const content = (article.html() || '').trim();
    if (clean(article.text()).length < 100)
      throw createPluginError(PluginError.EmptyContent);
    return content;
  }

  resolveUrl(path: string): string {
    const url = new URL(path, `${this.site}/`);
    if (url.origin !== this.site)
      throw createPluginError(PluginError.InvalidResponse);
    return url.href;
  }
}

export default new OrvReader();
