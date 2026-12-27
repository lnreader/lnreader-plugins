import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { load as parseHTML } from 'cheerio';
import { storage } from '@libs/storage';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';

/** An entry of the table of contents in config.js */
type OutlineEntry = {
  caption?: string;
  page?: string | number;
  children?: OutlineEntry[];
};

type BookConfig = {
  meta?: { pageCount?: number };
  ols?: OutlineEntry[] | string;
  loadingConfig?: {
    isEncryptionBook?: boolean | string;
    isFakeStopBook?: boolean | number | string;
  };
};

/** The start of a chapter, pages are counted from 1 */
type Heading = { name: string; page: number };

const BOOK_LINK =
  /(?:^|\/\/)(?:www\.|online\.)?fliphtml5\.com\/([\w-]+)\/([\w-]+)/i;
const BOOK_CODE = /^\/?([\w-]{4,})\/([\w-]{4,})\/?$/;

const CONTENTS_TITLE =
  /^(?:table of )?contents?$|^(?:índice|indice|sumário|contenido|sommaire|table des matières|inhalt|inhaltsverzeichnis|содержание|оглавление|目录|目錄|目次|mục lục|daftar isi|içindekiler)$/i;
const CHAPTER_TITLE =
  /^(?:chapter|prologue|epilogue|interlude|afterword|foreword|part|volume|act|book|capítulo|capitolo|chapitre|kapitel|глава|пролог|эпилог|chương|bab|bölüm)(?![a-z])|^第.{1,6}[章話话回]/i;
/** "Chapter 12" or "第12章" at the start of a title */
const NUMBERED_TITLE =
  /^(?:(第)\s*\d+|([^\s\d]+)(?:\s*\d+|\s+[ivxlc]+)(?![a-z\d]))/i;
const CHAPTER_NUMBER = /^((?:chapter|part|act|book)\s*[\divxlc]+)\b/i;

/** The Adventures of Sherlock Holmes, public domain */
const EXAMPLE_BOOK = 'https://online.fliphtml5.com/aulxa/fqmg/';

const PAGES_PER_CHAPTER = 10;
const REMEMBERED_BOOKS = 100;

const isOn = (value: unknown) =>
  value === true || value === 1 || value === '1' || value === 'true';

const isLowerCase = (letter: string) => letter !== letter.toUpperCase();

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Letters and digits only, to compare titles that are set differently */
const titleKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s!-/:-@[-`{-~\u00a0-\u00bf\u2000-\u206f\u3000-\u303f]+/g, '');

class FlipHTML5Plugin implements Plugin.PluginBase {
  id = 'fliphtml5';
  name = 'FlipHTML5 (search by link)';
  icon = 'src/multi/fliphtml5/icon.png';
  site = 'https://online.fliphtml5.com/';
  version = '1.0.0';

  /** The text of the book that is being read, one entry per page */
  private text?: { book: string; pages: string[] };

  pluginSettings = {
    books: {
      value: EXAMPLE_BOOK,
      label: 'Links of the books to list, separated by spaces',
      type: 'Text',
    },
  };

  /** Finds "<user>/<book>" in a link or in the code alone */
  private bookPath(text: string): string | undefined {
    const match = text.match(BOOK_LINK) || text.trim().match(BOOK_CODE);
    return match ? `${match[1]}/${match[2]}` : undefined;
  }

  private rememberedBooks(): Plugin.NovelItem[] {
    return (storage.get('openedBooks') as Plugin.NovelItem[]) || [];
  }

  private rememberBook(book: Plugin.NovelItem) {
    const others = this.rememberedBooks().filter(b => b.path !== book.path);
    storage.set('openedBooks', [book, ...others].slice(0, REMEMBERED_BOOKS));
  }

  private async fetchFile(path: string): Promise<string | undefined> {
    const response = await fetchApi(this.site + path);
    if (response.status === 404) return undefined;
    return checkResponse(response).text();
  }

  private async fetchBookPage(book: string) {
    const html = await this.fetchFile(`${book}/`);
    const $ = parseHTML(html || '');
    const name = $('meta[property="og:title"]').attr('content')?.trim();
    // Deleted and private books lead to a page of the site without these tags
    if (!name) {
      throw createPluginError(PluginError.NotFound, {
        message: `FlipHTML5 has no public book at ${book}.`,
      });
    }
    return {
      name,
      summary: $('meta[property="og:description"]').attr('content')?.trim(),
      cover: $('meta[property="og:image"]').attr('content'),
      firstImage: $('link[rel="preload"][as="image"]').attr('href'),
    };
  }

  private async fetchConfig(book: string): Promise<BookConfig> {
    const script = (await this.fetchFile(`${book}/javascript/config.js`)) || '';
    let config: BookConfig = {};
    try {
      config = JSON.parse(
        script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1),
      );
    } catch {
      // Older books have a script here that is not JSON
    }
    const locked =
      isOn(config.loadingConfig?.isEncryptionBook) ||
      /"?isEncryptionBook"?\s*[:=]\s*"?(?:true|1)\b/.test(script);
    if (locked) {
      throw createPluginError(PluginError.AuthRequired, {
        message: 'This book has a password. Read it in WebView.',
      });
    }
    if (isOn(config.loadingConfig?.isFakeStopBook)) {
      throw createPluginError(PluginError.NotFound, {
        message: 'This book is no longer published.',
      });
    }
    return config;
  }

  /** The strings of the list `textForPages`. They can have raw tabs, so it isn't always JSON. */
  private parsePages(script: string): string[] {
    const pages: string[] = [];
    let position = script.indexOf('[', script.indexOf('textForPages'));
    while (position > 0) {
      const next = script.slice(position + 1, position + 40).search(/\S/);
      const start = position + 1 + next;
      if (next < 0 || script[start] !== '"') break;
      let end = script.indexOf('"', start + 1);
      while (end > 0) {
        let slashes = 0;
        while (script[end - 1 - slashes] === '\\') slashes++;
        if (slashes % 2 === 0) break;
        end = script.indexOf('"', end + 1);
      }
      if (end < 0) break;
      const literal = script
        .slice(start, end + 1)
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/\t/g, '\\t')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f]/g, ' ');
      try {
        pages.push(JSON.parse(literal));
      } catch {
        pages.push('');
      }
      const comma = script.slice(end + 1, end + 40).search(/\S/);
      if (comma < 0 || script[end + 1 + comma] !== ',') break;
      position = end + 1 + comma;
    }
    return pages;
  }

  /** The text that the site's reader uses for its search */
  private async fetchPages(book: string): Promise<string[]> {
    if (this.text?.book !== book) {
      const script = await this.fetchFile(
        `${book}/files/search/search_config.js`,
      );
      const pages = this.parsePages(script || '');
      this.text = { book, pages: this.withoutRunningTitles(pages) };
    }
    return this.text.pages;
  }

  /**
   * Lines of a page. New books separate them with line breaks. Old ones have two spaces between
   * lines and more between paragraphs, which become an empty line here. A tab, also with one space
   * after it, is only the gap between two words.
   */
  private lines(page: string): string[] {
    const text = /[\r\n]/.test(page)
      ? page
      : page
          .replace(/\t (?! )/g, '\t')
          .replace(/ {5,}/g, '\n\n')
          .replace(/ {2,4}/g, '\n');
    return text.split(/\r?\n|\r/).map(line => line.replace(/\s+/g, ' ').trim());
  }

  /** Removes page numbers and the lines that many pages begin or end with */
  private withoutRunningTitles(pages: string[]): string[] {
    const key = (line: string) => line.replace(/\d+/g, '#');
    const linesOfPages = pages.map(page => {
      const lines = this.lines(page);
      while (lines.length && !lines[0]) lines.shift();
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      return lines;
    });
    const count: Record<string, number> = {};
    linesOfPages.forEach(lines => {
      if (!lines.length) return;
      const edges = [key(lines[0]), key(lines[lines.length - 1])];
      edges
        .filter((edge, i) => edges.indexOf(edge) === i)
        .forEach(edge => (count[edge] = (count[edge] || 0) + 1));
    });
    const enough = Math.max(4, pages.length * 0.05);
    const lastTitle: Record<string, string> = {};
    const isRunning = (line?: string) => {
      if (line === undefined) return false;
      if (/^[-–—\s]*\d*[-–—\s]*$/.test(line)) return true;
      if (!(count[key(line)] >= enough)) return false;
      const title = CHAPTER_TITLE.test(line) && line.match(NUMBERED_TITLE);
      if (!title) return true;
      // "Chapter 1" and "Chapter 2" are titles, only the repetition on the next pages is not
      const kind = title[1] || title[2];
      if (lastTitle[kind] === title[0]) return true;
      lastTitle[kind] = title[0];
      return false;
    };
    return linesOfPages.map(lines => {
      while (isRunning(lines[0])) lines.shift();
      while (lines.length > 1 && isRunning(lines[lines.length - 1]))
        lines.pop();
      return lines.join('\n');
    });
  }

  private headingsFromOutline(outline: BookConfig['ols']): Heading[] {
    let entries: OutlineEntry[] = [];
    try {
      entries = typeof outline === 'string' ? JSON.parse(outline) : outline;
    } catch {
      return [];
    }
    const headings: Heading[] = [];
    const add = (list: OutlineEntry[] | undefined, parent: string) =>
      (Array.isArray(list) ? list : []).forEach(entry => {
        const name = (entry.caption || '').replace(/\s+/g, ' ').trim();
        const page = Number(entry.page);
        if (name && page > 0) {
          headings.push({ name: parent ? `${parent} - ${name}` : name, page });
        }
        // "I. A Scandal in Bohemia - II.", but "Adventure I" stays as it is below "Contents"
        const isShort = (entry.children || []).some(
          child => (child.caption || '').trim().length < 6,
        );
        add(entry.children, isShort ? name : '');
      });
    add(entries, '');
    return headings;
  }

  /** Looks for the titles of a contents page at the top of the pages after it */
  private headingsFromContents(pages: string[]): Heading[] {
    const contents = pages.findIndex(page =>
      page
        .split('\n')
        .slice(0, 3)
        .some(line => CONTENTS_TITLE.test(line)),
    );
    if (contents < 0) return [];
    const titles = pages
      .slice(contents, contents + 3)
      .join('\n')
      .split('\n')
      .map(line => line.replace(/[\s.·…_]*\d*$/, '') || line);
    const tops = pages.map(page => titleKey(page.slice(0, 300)));
    const headings: Heading[] = [];
    let from = contents + 1;
    const find = (title: string) => {
      const key = titleKey(title);
      if (key.length < 3) return -1;
      return tops.findIndex((top, i) => i >= from && top.startsWith(key));
    };
    for (let i = 0; i < titles.length; i++) {
      if (!titles[i] || CONTENTS_TITLE.test(titles[i])) continue;
      const number = titles[i].match(CHAPTER_NUMBER);
      let name = titles[i];
      let page = find(name);
      if (page < 0 && number) page = find(number[1]);
      if (page < 0) continue;
      // A long title goes on in the next line of the contents
      const longer = `${name} ${titles[i + 1] || ''}`;
      if (titles[i + 1] && find(longer) === page) {
        name = longer;
        i++;
      }
      headings.push({ name, page: page + 1 });
      from = page + 1;
    }
    return headings;
  }

  private headingsFromTitles(pages: string[]): Heading[] {
    const headings: Heading[] = [];
    pages.forEach((page, i) => {
      const [title, next] = page.split('\n').filter(Boolean);
      if (!title || title.length > 80 || !CHAPTER_TITLE.test(title)) return;
      const isNumberOnly = /^\S+\s*\S{0,5}$/.test(title) || /:$/.test(title);
      const name =
        isNumberOnly && next && next.length < 60 ? `${title} ${next}` : title;
      headings.push({ name, page: i + 1 });
    });
    return headings;
  }

  private chapters(book: string, headings: Heading[], pageCount: number) {
    const starts: Heading[] = [];
    headings
      .filter(heading => heading.page <= pageCount)
      .sort((x, y) => x.page - y.page)
      .forEach(heading => {
        const previous = starts[starts.length - 1];
        // Several entries can point to one page, then the first one counts. "Contents" doesn't
        // hide a chapter that starts on the same page.
        if (!previous || heading.page > previous.page) {
          starts.push(heading);
        } else if (CONTENTS_TITLE.test(previous.name)) {
          previous.name = heading.name;
        }
      });
    if (starts.length > 1) {
      if (starts[0].page > 1)
        starts.unshift({ name: 'Opening pages', page: 1 });
    } else {
      starts.length = 0;
      for (let page = 1; page <= pageCount; page += PAGES_PER_CHAPTER) {
        const last = Math.min(page + PAGES_PER_CHAPTER - 1, pageCount);
        starts.push({ name: `Pages ${page}-${last}`, page });
      }
    }
    return starts.map((start, i): Plugin.ChapterItem => {
      const next = starts[i + 1];
      const last = next ? next.page - 1 : pageCount;
      return {
        name: start.name,
        path: `${book}/#p=${start.page}-${last}`,
        chapterNumber: i + 1,
      };
    });
  }

  /** The books from the settings and the ones that were opened before */
  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const opened = this.rememberedBooks();
    const links = String(storage.get('books') ?? EXAMPLE_BOOK).split(/[\s,]+/);
    const paths = links
      .map(link => this.bookPath(link))
      .filter(
        (path, i, all): path is string =>
          !!path &&
          all.indexOf(path) === i &&
          !opened.some(book => book.path === path),
      );
    const listed: Plugin.NovelItem[] = [];
    let failure: unknown;
    for (const path of paths) {
      try {
        const { name, cover } = await this.fetchBookPage(path);
        listed.push({ name, path, cover });
      } catch (error) {
        failure = error;
      }
    }
    if (failure && !listed.length && !opened.length) throw failure;
    return [...listed, ...opened];
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const path = this.bookPath(searchTerm);
    if (path) {
      const { name, cover } = await this.fetchBookPage(path);
      return [{ name, path, cover }];
    }
    const words = searchTerm.trim().toLowerCase();
    return (await this.popularNovels(1)).filter(book =>
      book.name.toLowerCase().includes(words),
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const [{ name, summary, cover }, config, pages] = await Promise.all([
      this.fetchBookPage(novelPath),
      this.fetchConfig(novelPath),
      this.fetchPages(novelPath),
    ]);
    const pageCount = config.meta?.pageCount || pages.length;
    if (!pageCount) throw createPluginError(PluginError.EmptyContent);
    let headings = this.headingsFromOutline(config.ols);
    if (headings.length < 2) headings = this.headingsFromContents(pages);
    if (headings.length < 2) headings = this.headingsFromTitles(pages);

    this.rememberBook({ name, path: novelPath, cover });
    return {
      name,
      path: novelPath,
      cover,
      summary: summary === name ? undefined : summary,
      chapters: this.chapters(novelPath, headings, pageCount),
    };
  }

  /** Joins the lines of the printed pages to paragraphs again */
  private paragraphs(pages: string[]): string[] {
    const lines = pages.join('\n').split('\n');
    const lengths = lines
      .map(line => line.length)
      .filter(length => length > 20)
      .sort((a, b) => a - b);
    const fullLine = lengths[Math.floor(lengths.length * 0.8)] || 0;
    // Old books mark the paragraphs, so only the change of the page is unclear there
    const isMarked =
      lines.filter(line => !line).length * 20 > lines.length - pages.length;
    const paragraphs: string[] = [];
    let current = '';
    let previous = '';
    const finish = () => {
      if (current) paragraphs.push(current);
      current = '';
    };
    const startsParagraph = (line: string, isTop: boolean) => {
      if (isLowerCase(line[0])) return false;
      const isSentenceEnd = /[.!?…:。！？][)\]"'”’」』]*$/.test(previous);
      if (isSentenceEnd && /^["“«「『]/.test(line)) return true;
      // The title at the top of a chapter can be nearly as long as a line
      const isTitle = previous.length < fullLine * (isTop ? 0.85 : 0.6);
      return isTitle || (isSentenceEnd && previous.length < fullLine * 0.85);
    };
    pages.forEach((page, pageIndex) =>
      page.split('\n').forEach((line, i) => {
        if (!line) {
          finish();
          return;
        }
        const isGuess = !isMarked || i === 0;
        const isTop = pageIndex === 0 && i < 4;
        if (current && isGuess && startsParagraph(line, isTop)) finish();
        if (/[^\s-]-$/.test(current) && isLowerCase(line[0])) {
          current = current.slice(0, -1) + line;
        } else {
          current += (current ? ' ' : '') + line;
        }
        previous = line;
      }),
    );
    finish();
    return paragraphs;
  }

  /**
   * Books with numbered pictures have them at files/large/<page>. The names of the others are only
   * known to the site's own reader.
   */
  private async pictureOfPage(book: string) {
    const { firstImage } = await this.fetchBookPage(book);
    const numbered = firstImage?.match(/^(files\/large\/)1(\.\w+)/);
    if (!numbered) return undefined;
    return (page: number) =>
      `${this.site}${book}/${numbered[1]}${page}${numbered[2]}`;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const [, book, first, last] =
      chapterPath.match(/^(.+?)\/#p=(\d+)-(\d+)$/) || [];
    if (!book) throw createPluginError(PluginError.NotFound);
    const [pages] = await Promise.all([
      this.fetchPages(book),
      this.fetchConfig(book),
    ]);

    const html: string[] = [];
    let texts: string[] = [];
    let missing = 0;
    let picture: ((page: number) => string) | undefined;
    const addText = () => {
      this.paragraphs(texts).forEach(p => html.push(`<p>${escapeHtml(p)}</p>`));
      texts = [];
    };
    for (let page = Number(first); page <= Number(last); page++) {
      const text = pages[page - 1];
      if (text) {
        texts.push(text);
        continue;
      }
      if (!picture && !missing) picture = await this.pictureOfPage(book);
      if (!picture) {
        missing++;
        continue;
      }
      addText();
      html.push(`<img src="${picture(page)}" alt="Page ${page}">`);
    }
    addText();

    if (!html.length) {
      throw createPluginError(PluginError.EmptyContent, {
        message: 'These pages are pictures without text. Read them in WebView.',
      });
    }
    if (missing) {
      html.push(
        `<p><em>Pages without text, only shown in WebView: ${missing}</em></p>`,
      );
    }
    return html.join('\n');
  }

  resolveUrl(path: string): string {
    const [book, pages] = path.split('/#p=');
    // The site's reader opens the page after "#p="
    return `${this.site}${book}/` + (pages ? `#p=${parseInt(pages, 10)}` : '');
  }
}

export default new FlipHTML5Plugin();
