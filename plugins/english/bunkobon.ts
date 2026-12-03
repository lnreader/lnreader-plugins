import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  PluginError,
  checkResponse,
  createPluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { load as parseHTML } from 'cheerio';

type CatalogItem = {
  path: string;
  lang: string;
  title: string;
  ranobedbId: number;
};

type CatalogResponse = {
  items: CatalogItem[];
};

type Staff = {
  role_type: string;
  name: string;
  romaji?: string | null;
};

type Book = {
  id: number;
  title: string;
  sort_order: number;
  /** YYYYMMDD */
  c_release_date?: number;
};

type SeriesResponse = {
  id: number;
  title: string;
  publication_status?: string;
  book_description?: { description?: string | null } | null;
  books?: Book[];
  staff?: Staff[];
  tags?: { name: string; ttype: string }[];
};

type ZipEntry = {
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  offset: number;
};

/** Per-entry and whole-chapter caps, so a compressed EPUB cannot exhaust memory. */
const MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024;
const MAX_CHAPTER_HTML = 4 * 1024 * 1024;

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

/** Canonical Huffman table: symbols sorted by code, with a count per length. */
type Huffman = { counts: number[]; symbols: number[] };

const buildHuffman = (lengths: number[]): Huffman => {
  const counts: number[] = [];
  for (let i = 0; i <= 15; i++) counts.push(0);
  for (const length of lengths) counts[length]++;
  counts[0] = 0;
  const offsets: number[] = [0, 0];
  for (let i = 1; i < 15; i++) offsets.push(offsets[i] + counts[i]);
  const symbols: number[] = [];
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i]) symbols[offsets[lengths[i]]++] = i;
  }
  return { counts, symbols };
};

const FIXED_LITERALS = (() => {
  const lengths: number[] = [];
  for (let i = 0; i < 288; i++)
    lengths.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
  return buildHuffman(lengths);
})();
const FIXED_DISTANCES = buildHuffman(new Array<number>(30).fill(5));

/** Raw DEFLATE (RFC 1951) decoder. Hermes has no DecompressionStream. */
const inflate = (input: Uint8Array, expectedSize: number): Uint8Array => {
  if (expectedSize > MAX_DECOMPRESSED_BYTES) {
    throw new Error('Decompressed data exceeded the size limit');
  }
  const initial =
    expectedSize > 0
      ? expectedSize
      : Math.min(Math.max(input.length * 4, 1), MAX_DECOMPRESSED_BYTES);
  let out = new Uint8Array(initial);
  let outPos = 0;
  let inPos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const bits = (n: number): number => {
    while (bitCount < n) {
      if (inPos >= input.length) throw new Error('Unexpected end of data');
      bitBuf |= input[inPos++] << bitCount;
      bitCount += 8;
    }
    const value = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return value;
  };

  const decode = (table: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= bits(1);
      const count = table.counts[len];
      if (code - count < first) return table.symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('Invalid Huffman code');
  };

  const ensure = (extra: number) => {
    if (outPos + extra > MAX_DECOMPRESSED_BYTES) {
      throw new Error('Decompressed data exceeded the size limit');
    }
    if (outPos + extra <= out.length) return;
    const grown = new Uint8Array(
      Math.min(
        Math.max(out.length * 2, outPos + extra),
        MAX_DECOMPRESSED_BYTES,
      ),
    );
    grown.set(out);
    out = grown;
  };

  const readBlock = (literals: Huffman, distances: Huffman) => {
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 256) {
        ensure(1);
        out[outPos++] = symbol;
      } else if (symbol === 256) {
        return;
      } else {
        const lengthIndex = symbol - 257;
        if (lengthIndex >= 29) throw new Error('Invalid length symbol');
        const length =
          LENGTH_BASE[lengthIndex] + bits(LENGTH_EXTRA[lengthIndex]);
        const distIndex = decode(distances);
        if (distIndex >= 30) throw new Error('Invalid distance symbol');
        const distance = DIST_BASE[distIndex] + bits(DIST_EXTRA[distIndex]);
        if (distance > outPos) throw new Error('Invalid distance');
        ensure(length);
        for (let i = 0; i < length; i++) {
          out[outPos] = out[outPos - distance];
          outPos++;
        }
      }
    }
  };

  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0;
      bitCount = 0;
      const len = input[inPos] | (input[inPos + 1] << 8);
      inPos += 4;
      ensure(len);
      out.set(input.subarray(inPos, inPos + len), outPos);
      outPos += len;
      inPos += len;
    } else if (type === 1) {
      readBlock(FIXED_LITERALS, FIXED_DISTANCES);
    } else if (type === 2) {
      const literalCount = bits(5) + 257;
      const distanceCount = bits(5) + 1;
      const codeLengthCount = bits(4) + 4;
      const codeLengths: number[] = new Array<number>(19).fill(0);
      for (let i = 0; i < codeLengthCount; i++) {
        codeLengths[CODE_LENGTH_ORDER[i]] = bits(3);
      }
      const codeLengthTable = buildHuffman(codeLengths);
      const lengths: number[] = [];
      while (lengths.length < literalCount + distanceCount) {
        const symbol = decode(codeLengthTable);
        if (symbol < 16) {
          lengths.push(symbol);
        } else {
          let repeat: number;
          let value = 0;
          if (symbol === 16) {
            if (!lengths.length) throw new Error('Invalid repeat');
            value = lengths[lengths.length - 1];
            repeat = 3 + bits(2);
          } else if (symbol === 17) {
            repeat = 3 + bits(3);
          } else {
            repeat = 11 + bits(7);
          }
          for (let i = 0; i < repeat; i++) lengths.push(value);
        }
      }
      readBlock(
        buildHuffman(lengths.slice(0, literalCount)),
        buildHuffman(lengths.slice(literalCount)),
      );
    } else {
      throw new Error('Invalid block type');
    }
  }
  return out.subarray(0, outPos);
};

const decodeUtf8 = (bytes: Uint8Array): string => {
  const parts: string[] = [];
  let codes: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) {
      codes.push(b);
      i += 1;
    } else if (b < 0xe0) {
      codes.push(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if (b < 0xf0) {
      codes.push(
        ((b & 0x0f) << 12) |
          ((bytes[i + 1] & 0x3f) << 6) |
          (bytes[i + 2] & 0x3f),
      );
      i += 3;
    } else {
      const surrogate =
        (((b & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f)) -
        0x10000;
      codes.push(0xd800 + (surrogate >> 10), 0xdc00 + (surrogate & 0x3ff));
      i += 4;
    }
    if (codes.length >= 1024) {
      parts.push(String.fromCharCode.apply(undefined, codes));
      codes = [];
    }
  }
  if (codes.length) parts.push(String.fromCharCode.apply(undefined, codes));
  return parts.join('');
};

/** Minimal read-only ZIP reader (central directory, stored/deflate only). */
class ZipArchive {
  private entries: Record<string, ZipEntry> = {};
  private view: DataView;

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let eocd = bytes.length - 22;
    while (eocd >= 0 && this.view.getUint32(eocd, true) !== 0x06054b50) eocd--;
    if (eocd < 0) throw new Error('Not a ZIP archive');
    const count = this.view.getUint16(eocd + 10, true);
    let pos = this.view.getUint32(eocd + 16, true);
    for (let i = 0; i < count; i++) {
      if (this.view.getUint32(pos, true) !== 0x02014b50) break;
      const nameLength = this.view.getUint16(pos + 28, true);
      const extraLength = this.view.getUint16(pos + 30, true);
      const commentLength = this.view.getUint16(pos + 32, true);
      const name = decodeUtf8(bytes.subarray(pos + 46, pos + 46 + nameLength));
      this.entries[name] = {
        method: this.view.getUint16(pos + 10, true),
        compressedSize: this.view.getUint32(pos + 20, true),
        uncompressedSize: this.view.getUint32(pos + 24, true),
        offset: this.view.getUint32(pos + 42, true),
      };
      pos += 46 + nameLength + extraLength + commentLength;
    }
  }

  readText(name: string): string | undefined {
    const entry = this.entries[name];
    if (!entry) return undefined;
    const nameLength = this.view.getUint16(entry.offset + 26, true);
    const extraLength = this.view.getUint16(entry.offset + 28, true);
    const start = entry.offset + 30 + nameLength + extraLength;
    const data = this.bytes.subarray(start, start + entry.compressedSize);
    if (
      (entry.method === 0 ? data.length : entry.uncompressedSize) >
      MAX_DECOMPRESSED_BYTES
    ) {
      throw new Error('Decompressed data exceeded the size limit');
    }
    const raw =
      entry.method === 0 ? data : inflate(data, entry.uncompressedSize);
    return decodeUtf8(raw);
  }
}

/** Resolves `href` against the directory of `base` (both ZIP-style paths). */
const resolveZipPath = (base: string, href: string): string => {
  const parts = base.split('/');
  parts.pop();
  const segments = href.split('#')[0].split('/');
  for (const segment of segments) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') parts.push(segment);
  }
  return decodeURIComponent(parts.join('/'));
};

const COLLECTIONS = [
  { label: 'All', value: 'all' },
  { label: 'Official English', value: 'en' },
  { label: 'Unofficial translations', value: 'ut' },
  { label: 'Japanese (日本語)', value: 'jp' },
] as const;

const GENRES = [
  'action',
  'adventure',
  'boys love',
  'comedy',
  'drama',
  'ecchi',
  'fantasy',
  'girls love',
  'horror',
  'mystery',
  'romance',
  'sci-fi',
  'slice of life',
  'supernatural',
  'thriller',
] as const;

const STATUS: Record<string, string> = {
  ongoing: NovelStatus.Ongoing,
  completed: NovelStatus.Completed,
  hiatus: NovelStatus.OnHiatus,
  cancelled: NovelStatus.Cancelled,
  stalled: NovelStatus.OnHiatus,
};

class BunkobonPlugin implements Plugin.PluginBase {
  id = 'bunkobon';
  name = 'Bunkobon';
  icon = 'src/en/bunkobon/icon.png';
  site = 'https://bunkobon.moe';
  version = '1.0.1';

  filters = {
    cat: {
      type: FilterTypes.Picker,
      label: 'Collection',
      value: 'all',
      options: [...COLLECTIONS],
    },
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort by',
      value: 'popular',
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Trending', value: 'trending' },
        { label: 'Newest', value: 'newest' },
        { label: 'Oldest', value: 'oldest' },
        { label: 'A-Z', value: 'az' },
      ],
    },
    genre: {
      type: FilterTypes.CheckboxGroup,
      label: 'Genres',
      value: [] as string[],
      options: GENRES.map(genre => ({ label: genre, value: genre })),
    },
  } satisfies Filters;

  private readonly pageSize = 80;

  private headers() {
    return { Referer: this.site + '/', Accept: 'application/json' };
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await fetchApi(this.site + path, {
      headers: this.headers(),
    });
    checkResponse(response);
    return (await response.json()) as T;
  }

  /** Paths are `<lang>/<ranobedb id>`, e.g. `en/3343`. */
  private async fetchCatalog(
    pageNo: number,
    params: Record<string, string | string[]>,
  ): Promise<Plugin.NovelItem[]> {
    const query: string[] = [
      `limit=${this.pageSize}`,
      `offset=${(pageNo - 1) * this.pageSize}`,
    ];
    Object.keys(params).forEach(key => {
      const value = params[key];
      const values = Array.isArray(value) ? value : [value];
      values.forEach(item => {
        if (item) query.push(`${key}=${encodeURIComponent(item)}`);
      });
    });
    const data = await this.getJson<CatalogResponse>(
      '/api/catalog?' + query.join('&'),
    );
    return data.items.map(item => ({
      name: item.title,
      path: `${item.lang}/${item.ranobedbId}`,
      cover: `${this.site}/data/official/covers/${item.ranobedbId}.webp`,
    }));
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    return this.fetchCatalog(pageNo, {
      cat: filters?.cat.value || 'all',
      sort: showLatestNovels ? 'newest' : filters?.sort.value || 'popular',
      genre: filters?.genre.value || [],
    });
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.fetchCatalog(pageNo, { q: searchTerm });
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const [lang, id] = novelPath.split('/');
    const series = await this.getJson<SeriesResponse>(
      `/api/series?id=${id}&lang=${lang}`,
    );

    const staff = (role: string) =>
      (series.staff || [])
        .filter(person => person.role_type === role)
        .map(person => person.romaji || person.name)
        .filter((name, index, all) => all.indexOf(name) === index)
        .join(', ');

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: series.title,
      cover: `${this.site}/data/official/covers/${id}.webp`,
      author: staff('author') || undefined,
      artist: staff('artist') || undefined,
      status: STATUS[series.publication_status || ''] || NovelStatus.Unknown,
      genres:
        (series.tags || [])
          .filter(tag => tag.ttype === 'genre')
          .map(tag => tag.name)
          .join(',') || undefined,
      summary: series.book_description?.description?.trim() || undefined,
    };

    // Each volume is one chapter: the site only ships whole EPUB volumes.
    novel.chapters = (series.books || [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(book => {
        const date = String(book.c_release_date || '');
        return {
          name: book.title,
          path: `${lang}/${book.id}`,
          chapterNumber: book.sort_order,
          releaseTime:
            date.length === 8
              ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
              : undefined,
        };
      });
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const [lang, id] = chapterPath.split('/');
    const url = `${this.site}/api/reader-epub?id=${id}&lang=${lang}`;
    const response = await fetchApi(url, {
      headers: { Referer: this.site + '/' },
    });
    checkResponse(response, { notFoundCode: PluginError.ChapterNotFound });

    const zip = new ZipArchive(new Uint8Array(await response.arrayBuffer()));
    const container = zip.readText('META-INF/container.xml') || '';
    const opfPath = parseHTML(container, { xmlMode: true })('rootfile').attr(
      'full-path',
    );
    const opf = opfPath ? zip.readText(opfPath) : undefined;
    if (!opfPath || !opf) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }

    const $opf = parseHTML(opf, { xmlMode: true });
    const manifest: Record<string, string> = {};
    $opf('manifest > item').each((_, el) => {
      const item = $opf(el);
      const props = item.attr('properties') || '';
      if (!/\bnav\b/.test(props)) {
        manifest[item.attr('id') || ''] = item.attr('href') || '';
      }
    });

    const sections: string[] = [];
    let chapterSize = 0;
    $opf('spine > itemref').each((_, el) => {
      const href = manifest[$opf(el).attr('idref') || ''];
      if (!href || $opf(el).attr('linear') === 'no') return;
      const xhtml = zip.readText(resolveZipPath(opfPath, href));
      if (!xhtml) return;
      const $ = parseHTML(xhtml);
      // Illustrations are separate binary files inside the EPUB; they are
      // left out to keep the chapter small enough for the reader.
      $('script, style, img, svg, image').remove();
      if (!$('body').text().trim()) return;
      const html = $('body').html() || '';
      chapterSize += html.length;
      if (chapterSize > MAX_CHAPTER_HTML) {
        throw createPluginError(PluginError.InvalidResponse, {
          url,
          message: 'Chapter text exceeded the size limit',
        });
      }
      sections.push(html);
    });

    if (!sections.length) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return sections.join('<hr>');
  }

  resolveUrl = (path: string, isNovel?: boolean) => {
    const [lang, id] = path.split('/');
    return isNovel
      ? `${this.site}/series/${id}/${lang}`
      : `${this.site}/api/reader-epub?id=${id}&lang=${lang}`;
  };
}

export default new BunkobonPlugin();
