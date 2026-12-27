import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { load as loadCheerio } from 'cheerio';

// Lord of the Mysteries (beyonder.pages.dev) — fan reader site for the
// novel and its sequel, Circle of Inevitability.
// How the site is organised (verified live 2026-12-23):
//   * Only two books exist: /book/lotm/ and /book/coi/. Each book page
//     is prerendered HTML with cover, title, author, synopsis and the
//     full chapter list on one page (no pagination, no login, no
//     Cloudflare check). Chapter rows link to
//     ../../read/<slug>/webnovel/<number> and carry a volume badge
//     (Volume 1-8, Side Story, Bonus Chapter, ...).
//   * LOTM has two translations: Webnovel (with illustrations and
//     notes) and Old TL. The book page links default to webnovel and
//     the site rewrites them to oldtl in the browser; the oldtl
//     chapter addresses follow the same pattern,
//     /read/lotm/oldtl/<number>/, and serve the old translation.
//     COI is webnovel only. So this plugin lists three novels —
//     LOTM (Webnovel), LOTM (Old TL), COI — each with its own library
//     entry, progress and downloads. The translation is encoded in
//     the novel path: book/<slug>/<translation>.
//   * Chapter pages are prerendered too: the text is in
//     article.chapter-content, starting with a volume cover figure
//     (alt "Cover Image"), then the chapter <h1>, paragraphs, inline
//     illustration <img> tags (relative /assets/... addresses) and a
//     section#footnotes endnote list. Footnote markers in the text
//     are a.footnote-ref links wrapping a <sup> number; the popover
//     form is added by the site's JavaScript, so the static HTML has
//     each note exactly once, in the endnote list.
//   * Cover images are hashed build assets
//     (/_app/immutable/assets/web-<slug>-cover.<hash>.jpg), so they
//     are scraped from the book pages instead of hardcoded; the
//     addresses below are only a fallback if scraping fails.

type Book = {
  /** Novel path used inside the app: book/<slug>/<translation>. */
  path: string;
  slug: 'lotm' | 'coi';
  translation: 'webnovel' | 'oldtl';
  name: string;
  keywords: string;
  fallbackCover: string;
};

const BOOKS: Book[] = [
  {
    path: 'book/lotm/webnovel',
    slug: 'lotm',
    translation: 'webnovel',
    name: 'Lord of the Mysteries (Webnovel)',
    keywords: 'lotm lord of the mysteries webnovel fool klein',
    fallbackCover:
      'https://beyonder.pages.dev/_app/immutable/assets/web-lotm-cover.wk6YOV_J.jpg',
  },
  {
    path: 'book/lotm/oldtl',
    slug: 'lotm',
    translation: 'oldtl',
    name: 'Lord of the Mysteries (Old TL)',
    keywords:
      'lotm lord of the mysteries old tl oldtl old translation fool klein',
    fallbackCover:
      'https://beyonder.pages.dev/_app/immutable/assets/web-lotm-cover.wk6YOV_J.jpg',
  },
  {
    path: 'book/coi/webnovel',
    slug: 'coi',
    translation: 'webnovel',
    name: 'Circle of Inevitability',
    keywords: 'coi circle of inevitability sequel mysteries',
    fallbackCover:
      'https://beyonder.pages.dev/_app/immutable/assets/web-coi-cover.BZ0jRmfY.jpg',
  },
];

const clean = (text?: string): string =>
  (text || '').replace(/\s+/g, ' ').trim();

class LordOfTheMysteries implements Plugin.PluginBase {
  id = 'lotmreader';
  name = 'Lord of the Mysteries';
  icon = 'src/en/lotmreader/icon.png';
  site = 'https://beyonder.pages.dev';
  version = '1.0.0';

  imageRequestInit = {
    headers: {
      Referer: 'https://beyonder.pages.dev/',
    },
  };

  /**
   * Book slug -> page HTML fetched in the last minute. popularNovels
   * and parseNovel both read the same two book pages,
   * and apps commonly call them back to back — without this, opening
   * one novel downloads the same ~800 KB page several times.
   */
  private bookPageCache = new Map<
    string,
    { at: number; html: Promise<string> }
  >();

  private async request(url: string) {
    const response = await fetchApi(url);
    return checkResponse(response);
  }

  /** Prerendered HTML of /book/<slug>/ (cached for a minute). */
  private bookPage(slug: string): Promise<string> {
    const cached = this.bookPageCache.get(slug);
    if (cached && Date.now() - cached.at < 60_000) return cached.html;
    const html = (async (): Promise<string> => {
      const text = await (
        await this.request(`${this.site}/book/${slug}/`)
      ).text();
      if (!text.includes('/read/'))
        throw createPluginError(PluginError.NovelNotFound);
      return text;
    })();
    this.bookPageCache.set(slug, { at: Date.now(), html });
    // A failed fetch must not poison the cache for the next minute.
    html.catch(() => {
      if (this.bookPageCache.get(slug)?.html === html)
        this.bookPageCache.delete(slug);
    });
    return html;
  }

  /** Cover address scraped from the book page, fallback if that fails. */
  private async coverFor(book: Book): Promise<string> {
    try {
      const $ = loadCheerio(await this.bookPage(book.slug));
      const src =
        $('img[alt$=" cover"]').first().attr('src') ||
        $('img[src*="-cover."]').first().attr('src');
      if (src) return new URL(src, `${this.site}/`).href;
    } catch {
      // Offline or site changed: the fallback may still load.
    }
    return book.fallbackCover;
  }

  private async toNovelItems(books: Book[]): Promise<Plugin.NovelItem[]> {
    return Promise.all(
      books.map(async book => ({
        name: book.name,
        path: book.path,
        cover: await this.coverFor(book),
      })),
    );
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    // The site has exactly three book entries; latest is the same list.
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

  /** Accepts book/<slug>/<translation>, with or without slashes around. */
  private parseNovelPath(novelPath: string): Book {
    const match = /book\/(lotm|coi)\/(webnovel|oldtl)/.exec(novelPath);
    const book =
      match &&
      BOOKS.find(b => b.slug === match[1] && b.translation === match[2]);
    if (!book) throw createPluginError(PluginError.NovelNotFound);
    return book;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const book = this.parseNovelPath(novelPath);
    const $ = loadCheerio(await this.bookPage(book.slug));

    const author = clean($('h2').first().text()).replace(/^By:\s*/i, '');
    // The synopsis block is rendered twice (desktop + mobile); the
    // first copy is the whole text.
    const summary = clean($('p.whitespace-pre-line').first().text());
    const edition =
      book.translation === 'oldtl'
        ? 'Old Translation edition.'
        : book.slug === 'lotm'
          ? 'Webnovel translation, with illustrations and notes.'
          : '';

    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<number>();
    $('a[href*="/read/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const row = /\/read\/(lotm|coi)\/(webnovel|oldtl)\/(\d+)\/?$/.exec(href);
      if (!row || row[1] !== book.slug) return;
      const number = Number(row[3]);
      // The "Select Source" dialog also links chapter 1 of each
      // translation; only the real chapter rows carry a CHAPTER label.
      const label = clean($(el).find('span').first().text());
      if (label !== `CHAPTER ${number}` || seen.has(number)) return;
      seen.add(number);
      const title = clean($(el).find('span.font-bold').first().text());
      const badge = clean($(el).find('span.badge').first().text());
      chapters.push({
        name:
          `Chapter ${number}` +
          (title ? `: ${title}` : '') +
          (badge ? ` (${badge})` : ''),
        path: `read/${book.slug}/${book.translation}/${number}`,
        chapterNumber: number,
      });
    });
    chapters.sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));
    if (!chapters.length) throw createPluginError(PluginError.EmptyContent);

    return {
      name: book.name,
      path: book.path,
      cover: await this.coverFor(book),
      summary: [summary, edition].filter(Boolean).join('\n\n'),
      author: author || 'Cuttlefish That Loves Diving',
      status: NovelStatus.Completed,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const match = /read\/(lotm|coi)\/(webnovel|oldtl)\/(\d+)/.exec(chapterPath);
    if (!match) throw createPluginError(PluginError.ChapterNotFound);
    const [, slug, translation, number] = match;
    if (slug === 'coi' && translation === 'oldtl')
      throw createPluginError(PluginError.ChapterNotFound);

    const html = await (
      await this.request(`${this.site}/read/${slug}/${translation}/${number}/`)
    ).text();
    const $ = loadCheerio(html);
    const article = $('article.chapter-content').first();
    if (!article.length) throw createPluginError(PluginError.ChapterNotFound);

    // Site chrome that can appear inside the article, plus the
    // chapter title (the reader shows its own) and footnote
    // back-links.
    article
      .find(
        'script, style, nav, button, dialog, form, select, input, ' +
          'svg, iframe, h1, a.footnote-back',
      )
      .remove();

    // The repeated volume cover at the top of every chapter.
    article.find('figure').each((_, el) => {
      const img = $(el).find('img').first();
      if (
        (img.attr('alt') || '') === 'Cover Image' ||
        (img.attr('class') || '').includes('hidden-caption')
      ) {
        $(el).remove();
      }
    });

    // Footnotes: keep each note once, as readable numbered text.
    // Markers in the body stay as their superscript number.
    const notes: string[] = [];
    article.find('section#footnotes li').each((_, el) => {
      const text = clean($(el).text());
      if (text) notes.push(text);
    });
    article.find('section#footnotes').remove();
    article.find('a.footnote-ref').each((_, el) => {
      $(el).replaceWith($(el).html() || '');
    });

    // Illustrations stay inline; make their addresses absolute.
    article.find('img').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || '';
      let absolute = '';
      try {
        absolute = new URL(src, `${this.site}/`).href;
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
      if (alt && alt !== 'Cover Image') $(el).attr('alt', alt);
    });

    // Figure captions become plain caption paragraphs; other links
    // unwrap to their text.
    article.find('figure').each((_, el) => {
      const caption = clean($(el).find('figcaption').first().text());
      $(el).find('figcaption').remove();
      if (caption) {
        const paragraph = $('<p><em></em></p>');
        paragraph.find('em').text(caption);
        $(el).after(paragraph);
      }
    });
    article.find('a').each((_, el) => {
      $(el).replaceWith($(el).html() || '');
    });

    // Drop styling attributes the reader does not need.
    article.find('*').each((_, el) => {
      if (el.type !== 'tag' || el.name === 'img') return;
      for (const attr of Object.keys(el.attribs || {})) $(el).removeAttr(attr);
    });
    article.find('p').each((_, el) => {
      if (!clean($(el).text()) && !$(el).find('img').length) $(el).remove();
    });

    let content = (article.html() || '').trim();
    if (notes.length) {
      const escape = (text: string) =>
        text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      content +=
        '\n<hr/><p><strong>Notes</strong></p>' +
        notes.map((note, i) => `<p>[${i + 1}] ${escape(note)}</p>`).join('\n');
    }
    if (clean(article.text()).length < 100)
      throw createPluginError(PluginError.EmptyContent);
    return content;
  }

  resolveUrl(path: string): string {
    // Novel paths encode the translation (book/lotm/oldtl); the real
    // site page is book/lotm/.
    const novel = /book\/(lotm|coi)\/(webnovel|oldtl)/.exec(path);
    if (novel) return `${this.site}/book/${novel[1]}/`;
    const url = new URL(path, `${this.site}/`);
    if (url.origin !== this.site)
      throw createPluginError(PluginError.InvalidResponse);
    return url.href;
  }
}

export default new LordOfTheMysteries();
