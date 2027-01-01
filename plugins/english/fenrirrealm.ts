import * as fetchLib from '@libs/fetch';
const { fetchApi } = fetchLib;
import { Plugin } from '@/types/plugin';
import { load as loadCheerio } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { storage } from '@libs/storage';
import { gcm } from '@libs/aes';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';

const CONTENT_SALT_V1 = 'fr-content-v1';
const FRAG_SALT_V1 = 'fr-frag-v1';
const CONTENT_SALT_V2 = 'fr-content-v2';
const FRAG_SALT_V2 = 'fr-frag-v2';
const AES_GCM_IV_LENGTH = 12;
const AES_GCM_TAG_LENGTH = 16;
const MINT_403_COOLDOWN_MS = 2 * 60 * 1000;

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Int16Array(128);
for (let i = 0; i < BASE64_LOOKUP.length; i++) {
  BASE64_LOOKUP[i] = -1;
}
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

function utf8Encode(input: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < input.length &&
      input.charCodeAt(i + 1) >= 0xdc00 &&
      input.charCodeAt(i + 1) <= 0xdfff
    ) {
      const low = input.charCodeAt(++i);
      code = 0x10000 + (((code - 0xd800) << 10) | (low - 0xdc00));
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes: Uint8Array): string {
  const parts: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      parts.push(String.fromCharCode(b0));
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      parts.push(String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f)));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      parts.push(
        String.fromCharCode(
          ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f),
        ),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          (b3 & 0x3f)) -
        0x10000;
      parts.push(
        String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)),
      );
    }
  }
  return parts.join('');
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Bytes(input: string): Uint8Array {
  const bytes = utf8Encode(input);
  const bitLen = bytes.length * 8;
  const padLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let j = 0; j < 16; j++) {
      w[j] = view.getUint32(i + j * 4, false);
    }
    for (let j = 16; j < 64; j++) {
      const s0 =
        rotr32(w[j - 15], 7) ^ rotr32(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 =
        rotr32(w[j - 2], 17) ^ rotr32(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let j = 0; j < 64; j++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function xorshift128Next(state: Uint32Array): number {
  const t = state[0];
  let r = (t ^ (t << 11)) >>> 0;
  r = (r ^ (r >>> 8)) >>> 0;
  const o = state[3];
  state[0] = state[1];
  state[1] = state[2];
  state[2] = o;
  const f = (o ^ (o >>> 19) ^ r) >>> 0;
  state[3] = f;
  return f;
}

function unshuffleFragments(fragments: string[], seedStr: string): string {
  const count = fragments.length;
  if (count < 2) return count === 1 ? fragments[0] : '';
  const digest = sha256Bytes(seedStr);
  const view = new DataView(
    digest.buffer,
    digest.byteOffset,
    digest.byteLength,
  );
  const state = new Uint32Array([
    view.getUint32(0, true),
    view.getUint32(4, true),
    view.getUint32(8, true),
    view.getUint32(12, true),
  ]);
  const perm = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    perm[i] = i;
  }
  for (let i = count - 1; i > 0; i--) {
    const j = xorshift128Next(state) % (i + 1);
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }
  const restored = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    restored[perm[i]] = fragments[i];
  }
  return restored.join('');
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/[\s=]+$/g, '').replace(/\s+/g, '');
  const outLen = (clean.length * 3) >> 2;
  const bytes = new Uint8Array(outLen);
  let outIdx = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const val = code < 128 ? BASE64_LOOKUP[code] : -1;
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[outIdx++] = (buffer >> bits) & 0xff;
    }
  }
  return outIdx === bytes.length ? bytes : bytes.subarray(0, outIdx);
}

// The supplementary-plane tag/variation-selector ranges are written as
// surrogate pairs because the plugin typechecks against an ES5 target.
const INVISIBLE_CHARS_REGEX =
  /[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]|\uDB40[\uDC00-\uDC7F]|\uDB40[\uDD00-\uDDEF]/g;

function stripInvisibleChars(text: string): string {
  return text.replace(INVISIBLE_CHARS_REGEX, '');
}

const WATERMARK_HOMOGLYPH_MAP: Record<string, string> = {
  '\u1D00': 'a',
  '\u0299': 'b',
  '\u1D04': 'c',
  '\u1D05': 'd',
  '\u1D07': 'e',
  '\uA730': 'f',
  '\u0262': 'g',
  '\u029C': 'h',
  '\u026A': 'i',
  '\u1D0A': 'j',
  '\u1D0B': 'k',
  '\u029F': 'l',
  '\u1D0D': 'm',
  '\u0274': 'n',
  '\u1D0F': 'o',
  '\u1D18': 'p',
  '\uA7AF': 'q',
  '\u0280': 'r',
  '\uA731': 's',
  '\u1D1B': 't',
  '\u1D1C': 'u',
  '\u1D20': 'v',
  '\u1D21': 'w',
  '\u028F': 'y',
  '\u1D22': 'z',
  '\u0430': 'a',
  '\u0410': 'a',
  '\u0435': 'e',
  '\u0415': 'e',
  '\u043E': 'o',
  '\u041E': 'o',
  '\u0440': 'p',
  '\u0420': 'p',
  '\u0441': 'c',
  '\u0421': 'c',
  '\u0445': 'x',
  '\u0425': 'x',
  '\u0456': 'i',
  '\u0406': 'i',
  '\u0443': 'y',
  '\u043D': 'h',
  '\u041D': 'h',
  '\u0422': 't',
  '\u041C': 'm',
};

function normalizeForWatermarkMatch(text: string): string {
  let out = '';
  for (const ch of text) {
    const mapped = WATERMARK_HOMOGLYPH_MAP[ch];
    if (mapped) {
      out += mapped;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 0x41 && code <= 0x5a) {
      out += String.fromCharCode(code + 32);
    } else if (code >= 0xff01 && code <= 0xff5e) {
      const ascii = code - 0xfee0;
      out += String.fromCharCode(
        ascii >= 0x41 && ascii <= 0x5a ? ascii + 32 : ascii,
      );
    } else {
      out += ch;
    }
  }
  return out;
}

const WATERMARK_SEP = '[^a-z0-9\\s<>]{0,3}';
const WATERMARK_DOT = '(?:\\s*[^a-z0-9\\s<>]+\\s*)';
const WATERMARK_LEADIN_TERMS =
  '(?:this\\s+(?:chapter|novel|story|content)|read\\s+|original\\s+|get\\s+|find\\s+|visit\\s+|follow\\s+|continue\\s+|sourced?\\s+|the\\s+(?:source|original|official|latest|most)|new\\s+(?:novel|chapter)|for\\s+more|check\\s+out|discover\\s+|stay\\s+|enjoy\\s+|updated\\s+|published\\s+|hosted\\s+|exclusive\\s+|access\\s+|support\\s+|you\\s+can\\s+read|please\\s+read|if\\s+you\\s+want)';
const NOVELFIRE_DOMAIN_PATTERN =
  '(?:https?:\\/\\/)?(?:(?:www|m)\\.)?' +
  `n${WATERMARK_SEP}[o0]${WATERMARK_SEP}v${WATERMARK_SEP}[e3]${WATERMARK_SEP}[li1|]${WATERMARK_SEP}` +
  '(?:\\s*[^a-z0-9\\s<>]+\\s*)?' +
  `f${WATERMARK_SEP}[i1l|]${WATERMARK_SEP}r${WATERMARK_SEP}[e3]${WATERMARK_SEP}` +
  `${WATERMARK_DOT}(?:net|com|org)` +
  '(?:\\s+(?:for\\s+[^.!?\\u2026"\\u201C\\u201D\\n]{1,60}|to\\s+(?:read|continue|unlock|access|view|get)[^.!?\\u2026"\\u201C\\u201D\\n]{0,50}|directly|now|today))?' +
  '[)\\]}>]*[.!?]?';
const NOVELFIRE_DOMAIN_REGEX = new RegExp(NOVELFIRE_DOMAIN_PATTERN);
const KNOWN_LEADIN_WATERMARK_REGEX = new RegExp(
  `(?:^|\\s+)${WATERMARK_LEADIN_TERMS}(?:[^.!?\\u2026"\\u201C\\u201D]|\\.(?=\\S)){0,90}${NOVELFIRE_DOMAIN_PATTERN}`,
  'g',
);
const AFTER_BOUNDARY_WATERMARK_REGEX = new RegExp(
  `([.!?\\u2026]["\\u201D'\\u2019)\\]]*)(\\s+(?:[^.!?\\u2026"\\u201C\\u201D]|\\.(?=\\S)){0,100}${NOVELFIRE_DOMAIN_PATTERN})`,
  'g',
);
const LEADING_WATERMARK_REGEX = new RegExp(
  `^\\s*(?:[^.!?\\u2026"\\u201C\\u201D]|\\.(?=\\S)){0,80}${NOVELFIRE_DOMAIN_PATTERN}\\s*$`,
  'g',
);
const STANDALONE_PROMO_CUE_REGEX =
  /\b(?:at|on|from|by|via|visit|read|only|source|free|chapter|story|novel|available|updated|published|content|hosted|original)\b/;
const BARE_DOMAIN_WATERMARK_REGEX = new RegExp(
  `\\s*${NOVELFIRE_DOMAIN_PATTERN}`,
  'g',
);

const FLAT_ARIA_HIDDEN_DIV_REGEX =
  /<div\b[^>]*\baria-hidden=(?:"true"|'true')[^>]*>[^<]*<\/div>/gi;
const STYLE_TAG_REGEX = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const HIDDEN_ELEMENTS_SELECTOR =
  '[aria-hidden="true"], .reader-attribution, [data-fr-attr], style, script';
const READER_CONTAINER_SELECTOR =
  '[id^="reader-area-"], .reader-area.touch-manipulation, div.content-area';
const FIRST_NON_WS_BRACE_REGEX = /^\s*\{/;
const CHAPTER_TITLE_PREFIX_REGEX = /^chapter [0-9]+ . /i;
const WATERMARK_TLD_FAST_REGEX =
  /[^a-z0-9\s<>]\s*(?:[n\u0274\uFF2E\uFF4E][e\u1D07\u0435\u0415\uFF25\uFF45][t\u1D1B\u0422\uFF34\uFF54]|[c\u1D04\u0441\u0421\uFF23\uFF43][o\u1D0F\u043E\u041E\uFF2F\uFF4F][m\u1D0D\u041C\uFF2D\uFF4D]|[o\u1D0F\u043E\u041E\uFF2F\uFF4F][r\u0280\uFF32\uFF52][g\u0262\uFF27\uFF47])/i;

function removeMatchesFromText(
  text: string,
  regex: RegExp,
  keepGroup1: boolean,
): string {
  const normalized = normalizeForWatermarkMatch(text);
  regex.lastIndex = 0;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex++;
      continue;
    }
    const keepLen = keepGroup1 && match[1] ? match[1].length : 0;
    const cutStart = match.index + keepLen;
    const cutEnd = match.index + match[0].length;
    result += text.slice(lastIndex, cutStart);
    lastIndex = cutEnd;
  }
  if (lastIndex === 0) return text;
  result += text.slice(lastIndex);
  return result;
}

function stripScrapedWatermarks(text: string): string {
  if (text.length < 13 || !WATERMARK_TLD_FAST_REGEX.test(text)) {
    return text;
  }
  const normalizedInitial = normalizeForWatermarkMatch(text);
  if (!NOVELFIRE_DOMAIN_REGEX.test(normalizedInitial)) {
    return text;
  }
  let out = removeMatchesFromText(text, KNOWN_LEADIN_WATERMARK_REGEX, false);
  if (NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(out))) {
    out = removeMatchesFromText(out, AFTER_BOUNDARY_WATERMARK_REGEX, true);
  }
  if (
    out.length <= 120 &&
    STANDALONE_PROMO_CUE_REGEX.test(normalizeForWatermarkMatch(out)) &&
    NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(out))
  ) {
    out = removeMatchesFromText(out, LEADING_WATERMARK_REGEX, false);
  }
  if (NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(out))) {
    out = removeMatchesFromText(out, BARE_DOMAIN_WATERMARK_REGEX, false);
  }
  if (out.trim() === '') return '';
  if (/^[\s\u00A0]/.test(text)) {
    out = out.replace(/^[\s\u00A0]+/, ' ');
  } else {
    out = out.replace(/^[\s\u00A0]+/, '');
  }
  if (!/[\s\u00A0]$/.test(text)) {
    out = out.replace(/[\s\u00A0]+$/, '');
  }
  return out;
}

function preStripRawHtml(html: string): string {
  return html
    .replace(FLAT_ARIA_HIDDEN_DIV_REGEX, '')
    .replace(STYLE_TAG_REGEX, '');
}

function isAttributionText(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.startsWith('Copy reference:') || trimmed.startsWith('Bookmark:')
  );
}

function removeAttributionElements(
  $: ReturnType<typeof loadCheerio>,
  root?: ReturnType<ReturnType<typeof loadCheerio>>,
): void {
  const targets = root ? root.find('span, small') : $('p, div, span, small');
  targets.each((_, el) => {
    if (isAttributionText($(el).text())) {
      $(el).remove();
    }
  });
}

const BLOCK_OR_BREAK_TAGS = new Set([
  'br',
  'hr',
  'img',
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'section',
  'article',
  'pre',
  'table',
  'ul',
  'ol',
]);

type TextNode = Extract<AnyNode, { type: 'text' }>;
type TextSegment = {
  node: TextNode;
  text: string;
};

function applyRegexCutsToSegments(
  segments: TextSegment[],
  regex: RegExp,
  keepGroup1: boolean,
): boolean {
  const fullText = segments.map(s => s.text).join('');
  const normalized = normalizeForWatermarkMatch(fullText);
  regex.lastIndex = 0;
  const cuts: [number, number][] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex++;
      continue;
    }
    const keepLen = keepGroup1 && match[1] ? match[1].length : 0;
    const cutStart = match.index + keepLen;
    const cutEnd = match.index + match[0].length;
    if (cutEnd > cutStart) {
      cuts.push([cutStart, cutEnd]);
    }
  }
  if (cuts.length === 0) {
    return false;
  }

  let offset = 0;
  let cutIdx = 0;
  for (const seg of segments) {
    const segStart = offset;
    const segEnd = offset + seg.text.length;
    offset = segEnd;
    while (cutIdx < cuts.length && cuts[cutIdx][1] <= segStart) {
      cutIdx++;
    }
    if (cutIdx >= cuts.length || cuts[cutIdx][0] >= segEnd) {
      continue;
    }
    let rebuilt = '';
    let pos = segStart;
    let idx = cutIdx;
    while (idx < cuts.length && cuts[idx][0] < segEnd) {
      const cutStart = cuts[idx][0];
      const cutEnd = cuts[idx][1];
      if (cutStart > pos) {
        rebuilt += seg.text.slice(pos - segStart, cutStart - segStart);
      }
      if (cutEnd > pos) {
        pos = cutEnd;
      }
      if (cutEnd > segEnd) {
        break;
      }
      idx++;
    }
    if (pos < segEnd) {
      rebuilt += seg.text.slice(pos - segStart);
    }
    seg.text = rebuilt;
  }
  return true;
}

function cleanTextSegments(segments: TextSegment[]): boolean {
  if (segments.length === 0) {
    return false;
  }
  if (segments.length === 1) {
    const seg = segments[0];
    const cleaned = stripScrapedWatermarks(seg.text);
    if (cleaned !== seg.text) {
      seg.node.data = cleaned;
      return true;
    }
    return false;
  }

  const originalFull = segments.map(s => s.text).join('');
  if (
    originalFull.length < 13 ||
    !WATERMARK_TLD_FAST_REGEX.test(originalFull) ||
    !NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(originalFull))
  ) {
    return false;
  }

  let changed = applyRegexCutsToSegments(
    segments,
    KNOWN_LEADIN_WATERMARK_REGEX,
    false,
  );
  const currentJoined = () => segments.map(s => s.text).join('');

  let joined = currentJoined();
  if (NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(joined))) {
    if (
      applyRegexCutsToSegments(segments, AFTER_BOUNDARY_WATERMARK_REGEX, true)
    ) {
      changed = true;
      joined = currentJoined();
    }
  }
  if (
    joined.length <= 120 &&
    STANDALONE_PROMO_CUE_REGEX.test(normalizeForWatermarkMatch(joined)) &&
    NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(joined))
  ) {
    if (applyRegexCutsToSegments(segments, LEADING_WATERMARK_REGEX, false)) {
      changed = true;
      joined = currentJoined();
    }
  }
  if (NOVELFIRE_DOMAIN_REGEX.test(normalizeForWatermarkMatch(joined))) {
    if (
      applyRegexCutsToSegments(segments, BARE_DOMAIN_WATERMARK_REGEX, false)
    ) {
      changed = true;
      joined = currentJoined();
    }
  }

  if (!changed) {
    return false;
  }

  if (joined.trim() === '') {
    for (const seg of segments) {
      seg.node.data = '';
    }
    return true;
  }

  const firstIdx = segments.findIndex(s => s.text.length > 0);
  if (firstIdx !== -1) {
    if (firstIdx === 0 && /^[\s\u00A0]/.test(originalFull)) {
      segments[firstIdx].text = segments[firstIdx].text.replace(
        /^[\s\u00A0]+/,
        ' ',
      );
    } else if (!/^[\s\u00A0]/.test(originalFull)) {
      segments[firstIdx].text = segments[firstIdx].text.replace(
        /^[\s\u00A0]+/,
        '',
      );
    }
  }

  let lastIdx = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].text.length > 0) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx !== -1 && !/[\s\u00A0]$/.test(originalFull)) {
    segments[lastIdx].text = segments[lastIdx].text.replace(/[\s\u00A0]+$/, '');
  }

  for (const seg of segments) {
    if (seg.node.data !== seg.text) {
      seg.node.data = seg.text;
    }
  }
  return true;
}

function cleanNodeWatermarks(
  $: ReturnType<typeof loadCheerio>,
  node: AnyNode,
  stripInvisible: boolean,
): boolean {
  let watermarkRemoved = false;
  let run: TextSegment[] = [];
  const inlineTags: AnyNode[] = [];

  const flushRun = () => {
    if (run.length > 0) {
      if (cleanTextSegments(run)) {
        watermarkRemoved = true;
      }
      run = [];
    }
  };

  const collect = (child: AnyNode) => {
    if (child.type === 'text') {
      const original = child.data || '';
      const base = stripInvisible ? stripInvisibleChars(original) : original;
      if (base !== original) {
        child.data = base;
      }
      run.push({ node: child, text: base });
      return;
    }
    if (child.type === 'tag') {
      if (BLOCK_OR_BREAK_TAGS.has(child.name)) {
        flushRun();
        if (
          child.name !== 'br' &&
          child.name !== 'hr' &&
          child.name !== 'img'
        ) {
          if (cleanNodeWatermarks($, child, stripInvisible)) {
            watermarkRemoved = true;
          }
        }
        return;
      }
      inlineTags.push(child);
      const grandChildren = child.children ? child.children.slice() : [];
      for (const gc of grandChildren) {
        collect(gc);
      }
    }
  };

  if (node.type === 'text') {
    collect(node);
    flushRun();
    return watermarkRemoved;
  }

  if ('children' in node && Array.isArray(node.children)) {
    const children = node.children.slice();
    for (const child of children) {
      collect(child);
    }
    flushRun();

    if (watermarkRemoved) {
      for (let i = inlineTags.length - 1; i >= 0; i--) {
        const inlineEl = $(inlineTags[i]);
        if (
          inlineEl.text().trim() === '' &&
          inlineEl.find('img, br, hr').length === 0
        ) {
          inlineEl.remove();
        }
      }
      if (node.type === 'tag') {
        const $el = $(node);
        if ($el.text().trim() === '' && $el.find('img, br, hr').length === 0) {
          $el.remove();
        } else if (node.name === 'p' && node.children?.length) {
          const last = node.children[node.children.length - 1];
          if (last.type === 'text' && last.data) {
            last.data = last.data.replace(/[\s\u00A0]+$/, '');
          }
        }
      }
    }
  }
  return watermarkRemoved;
}

function cleanChapterHtml(html: string): string {
  const sanitized = stripInvisibleChars(preStripRawHtml(html));
  const $ = loadCheerio(sanitized, null, false);

  $(HIDDEN_ELEMENTS_SELECTOR).remove();

  if (
    sanitized.indexOf('Copy reference:') !== -1 ||
    sanitized.indexOf('Bookmark:') !== -1
  ) {
    removeAttributionElements($);
  }

  if (
    WATERMARK_TLD_FAST_REGEX.test(sanitized) ||
    sanitized.indexOf('&#') !== -1
  ) {
    const rootNode = $.root()[0];
    if (rootNode) {
      cleanNodeWatermarks($, rootNode, false);
    }
  }

  return $.html().trim();
}

function extractFromHtml(sourceHtml: string, isFragment: boolean): string {
  const pre = preStripRawHtml(sourceHtml);
  const $ = loadCheerio(pre, null, !isFragment);
  const containers = $(READER_CONTAINER_SELECTOR);
  if (containers.length === 0) {
    return '';
  }

  containers.find(HIDDEN_ELEMENTS_SELECTOR).remove();

  const paragraphs = $(readerParagraphSelector);
  if (paragraphs.length === 0) {
    return '';
  }

  const hasAttribText =
    pre.indexOf('Copy reference:') !== -1 || pre.indexOf('Bookmark:') !== -1;
  const parts: string[] = [];

  paragraphs.each((_, el) => {
    const $el = $(el);
    if (hasAttribText) {
      if (isAttributionText($el.text())) {
        return;
      }
      removeAttributionElements($, $el);
    }

    cleanNodeWatermarks($, el, true);
    if (el.parent == null) {
      return;
    }

    const innerHtml = $el.html()?.trim();
    if (innerHtml) {
      parts.push(`<p>${innerHtml}</p>`);
    }
  });

  return parts.join('\n');
}

function normalizeSlugPath(path: string): string {
  return path.replace(/^([^/]+)\/([^/]+)\/\2\//, '$1/$2/');
}

type ReadTokenPayload = {
  vid: string;
  cid: number | null;
  exp: number | null;
};

function parseReadTokenPayload(token: string): ReadTokenPayload {
  try {
    const payloadPart = token.split('.')[0] ?? '';
    if (!payloadPart) return { vid: '', cid: null, exp: null };
    const b64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const decoded = utf8Decode(decodeBase64Bytes(padded));
    const parsed = JSON.parse(decoded);
    return {
      vid: typeof parsed?.vid === 'string' ? parsed.vid : '',
      cid:
        typeof parsed?.cid === 'number' && parsed.cid > 0 ? parsed.cid : null,
      exp:
        typeof parsed?.exp === 'number' && parsed.exp > 0 ? parsed.exp : null,
    };
  } catch {
    return { vid: '', cid: null, exp: null };
  }
}

function extractVidFromReadToken(token: string): string {
  return parseReadTokenPayload(token).vid;
}

type APINovel = {
  title: string;
  slug: string;
  cover: string;
  description: string;
  status: string;
  genres: { name: string }[];
  user?: {
    username?: string;
    name?: string;
  };
};

type APIChapter = {
  id?: number;
  uuid?: string | null;
  locked: { price: number } | null;
  group: null | {
    index: number;
    slug: string;
  };
  title: string;
  slug: string;
  number: number;
  created_at: string;
};

type APIChapterData = {
  id?: number;
  uuid?: string | null;
  slug?: string;
  name?: string;
  content: string | string[];
  content_format?: 'locked' | 'encrypted' | 'html' | 'text' | 'json' | null;
  content_scheme?: 'fragmented-v2' | 'fragmented-v1' | string | null;
  content_cid?: number | null;
  remint_chapter_id?: number | null;
  remint_chapter_uuid?: string | null;
  locked?: {
    price: number;
    unlocked_at?: string | null;
    is_read_only?: boolean;
  } | null;
  bought?: {
    wallet_type?: string | null;
    amount?: number;
    bought_at?: string | null;
  } | null;
  bypass?: boolean;
};

type CachedReadToken = {
  value: string;
  vid: string;
  expiresAt: number;
  cid: number | null;
};

type ChapterInfo = {
  name: string;
  path: string;
  releaseTime: string;
  chapterNumber: number;
};

type Chapter = {
  type: string;
  content: {
    type: string;
    attrs?: Attrs;
    content: {
      type: string;
      text?: string;
      marks?: {
        type: string;
        attrs?: Attrs;
      }[];
    }[];
  }[];
};

type Attrs = {
  textAlign?: string;
  href?: string;
  level?: number;
};

type Nodes = {
  type: string;
  nodes?: {
    type: string;
    // couldnt find the sveltekit so disable eslint here
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any[];
  }[];
};

// The reader box also holds hidden decoy paragraphs that have text before the
// chapter does; waiting on them would read the page too early.
const visibleParagraph =
  'p:not([aria-hidden="true"]):not([aria-hidden="true"] p)';
const readerParagraphSelector = [
  '[id^="reader-area-"]',
  '.reader-area.touch-manipulation',
  'div.content-area',
]
  .map(box => `${box} ${visibleParagraph}`)
  .join(', ');

// The host WebView polls this string with querySelectorAll. Keep it ES5/Hermes-
// compatible and require a visible direct paragraph child of a real reader box.
// A hidden decoy div or hidden paragraph must not satisfy readiness. The
// :not([aria-hidden="true"] *) form also rejects paragraphs nested below a
// hidden ancestor, where the direct-child-only form would otherwise miss them.
const webviewReadySelector = [
  '[id^="reader-area-"]:not([aria-hidden="true"]):not([aria-hidden="true"] *) > p:not([aria-hidden="true"]):not([aria-hidden="true"] *)',
  '.reader-area.touch-manipulation:not([aria-hidden="true"]):not([aria-hidden="true"] *) > p:not([aria-hidden="true"]):not([aria-hidden="true"] *)',
  'div.content-area:not([aria-hidden="true"]):not([aria-hidden="true"] *) > p:not([aria-hidden="true"]):not([aria-hidden="true"] *)',
].join(', ');

/**
 * The reader page runs the site's Cap proof-of-work (hashwx WASM challenges
 * plus an instrumentation check) before it mints a read token and decrypts
 * the chapter. On mid/low-end phones that can take well over a minute, so the
 * hidden WebView gets a generous budget; the host's own verification window
 * is five minutes.
 */
// Keep cold-load fallback modest on LNReader 2.1.5, whose 1x1 hidden viewport
// cannot mount Fenrir's IntersectionObserver virtualized reader. App builds
// with the 390x844 offscreen viewport can solve and render within this budget.
const WEBVIEW_TIMEOUT_MS = 60000;

// One hidden attempt avoids a 2x/5-minute stall on LNReader 2.1.5. A warm
// #2494 app build usually completes in under 20s, and the follow-up JSON fetch
// below can recover even if WebView HTML capture remains limited.
const WEBVIEW_MAX_ATTEMPTS = 1;

class FenrirRealmPlugin implements Plugin.PluginBase {
  id = 'fenrir';
  name = 'Fenrir Realm';
  icon = 'src/en/fenrirrealm/icon.png';
  site = 'https://fenrirealm.com';
  version = '1.2.4';
  imageRequestInit?: Plugin.ImageRequestInit | undefined = undefined;

  private cachedReadToken: CachedReadToken | null = null;
  private lastMintRefusal: Response | null = null;
  private readTokenGetUnsupported = false;
  private consecutiveMint403 = 0;
  private mintCooldownUntil = 0;
  private capChallengeRequired = false;

  pluginSettings = {
    hideLocked: {
      value: '',
      label: 'Hide locked chapters',
      type: 'Switch',
    },
  };

  //flag indicates whether access to LocalStorage, SesesionStorage is required.
  webStorageUtilized?: boolean;

  private setCachedReadToken(token: string, expiresAt?: number | null): void {
    if (!token) return;
    const parsed = parseReadTokenPayload(token);
    const resolvedExp =
      typeof expiresAt === 'number' && expiresAt > 0
        ? expiresAt
        : parsed.exp !== null
          ? parsed.exp
          : Math.floor(Date.now() / 1000) + 300;
    this.cachedReadToken = {
      value: token,
      vid: parsed.vid,
      expiresAt: resolvedExp,
      cid: parsed.cid !== null ? parsed.cid : null,
    };
  }

  private getActiveTokenValue(): string | null {
    if (!this.cachedReadToken) return null;
    if (this.cachedReadToken.expiresAt * 1000 - Date.now() < 5000) {
      this.cachedReadToken = null;
      return null;
    }
    return this.cachedReadToken.value;
  }

  private getCachedReadToken(chapterId?: number | null): string | null {
    const value = this.getActiveTokenValue();
    if (!value || !this.cachedReadToken) return null;
    if (
      chapterId != null &&
      this.cachedReadToken.cid !== null &&
      this.cachedReadToken.cid !== chapterId
    ) {
      return null;
    }
    return value;
  }

  private captureReadTokenHeader(res: Response): void {
    const issued = res.headers?.get?.('x-read-token-issued');
    if (!issued) return;
    this.consecutiveMint403 = 0;
    this.mintCooldownUntil = 0;
    const expHeader = res.headers?.get?.('x-read-token-expires-at');
    const parsedExp = expHeader ? parseInt(expHeader, 10) : NaN;
    this.setCachedReadToken(
      issued,
      Number.isFinite(parsedExp) ? parsedExp : null,
    );
  }

  private resolveRemintTarget(
    data: APIChapterData,
    fallbackId?: string,
  ): string | number | null {
    return (
      data.remint_chapter_uuid ||
      data.remint_chapter_id ||
      data.uuid ||
      data.id ||
      fallbackId ||
      null
    );
  }

  /**
   * The read-token gate scores requests like the site's own same-origin
   * browser fetch: a mint without `Origin`/`Referer`/`Sec-Fetch-*` is answered
   * with `403 challenge_required` even when the session cookies are valid.
   * These headers mirror what the chapter page sends.
   */
  private browserHeaderOverrides(refererUrl?: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'empty',
    };
    if (refererUrl) {
      headers['Referer'] = refererUrl;
    }
    return headers;
  }

  private buildChapterHeaders(refererUrl?: string): Record<string, string> {
    // Do not set a single `Cookie: fr_read=...` header here. The host cookie
    // jar owns the rotating fr_read cookie plus fr_vid/np_session/cf_clearance;
    // replacing the whole header can send a stale token during batch downloads.
    return {
      'Accept': 'application/json',
      'X-Accepts-Encrypted-Content': '3',
      ...this.browserHeaderOverrides(refererUrl),
    };
  }

  private hasFetchViaWebview(): boolean {
    const fetchViaWebview = (fetchLib as { fetchViaWebview?: unknown })
      .fetchViaWebview;
    return typeof fetchViaWebview === 'function';
  }

  // TypeScript's control-flow narrowing does not see the assignment inside the
  // async mint closure after the await, so expose the field with its real type.
  private getLastMintRefusal(): Response | null {
    return this.lastMintRefusal;
  }

  private canAttemptMint(
    remintTarget: string | number | null,
    attemptedTarget: string | null | undefined,
    initialRefused403: boolean,
  ): boolean {
    if (Date.now() < this.mintCooldownUntil) {
      return false;
    }
    if (
      initialRefused403 &&
      (remintTarget == null ||
        String(remintTarget) === String(attemptedTarget ?? ''))
    ) {
      return false;
    }
    return true;
  }

  private createRateLimitedError(): Error {
    return createPluginError(PluginError.RateLimited, {
      status: 429,
      message:
        'Rate limited by Fenrir Realm (Too Many Attempts). Please wait a moment before loading more chapters.',
    });
  }

  private async remintAndRefetch(
    apiUrl: string,
    remintTarget?: string | number | null,
    refererUrl?: string,
  ): Promise<Response | null> {
    if (!(await this.mintReadToken(remintTarget, refererUrl))) {
      return null;
    }
    const retryRes = await fetchApi(apiUrl, {
      headers: this.buildChapterHeaders(refererUrl),
    });
    if (retryRes.status === 429) {
      throw this.createRateLimitedError();
    }
    this.captureReadTokenHeader(retryRes);
    return retryRes;
  }

  private async mintReadToken(
    chapterTarget?: string | number | null,
    refererUrl?: string,
  ): Promise<boolean> {
    this.lastMintRefusal = null;
    try {
      const payload: Record<string, string> = {};
      if (
        chapterTarget !== null &&
        chapterTarget !== undefined &&
        chapterTarget !== ''
      ) {
        payload.chapter_id = String(chapterTarget);
      }
      const requestMint = async () => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Origin': this.site,
          ...this.browserHeaderOverrides(refererUrl),
        };
        const res = await fetchApi(`${this.site}/api/read-token`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          this.lastMintRefusal = res;
          if (await this.isCapChallengeResponse(res)) {
            this.capChallengeRequired = true;
          }
          return null;
        }
        const data = await res.json();
        return data?.active &&
          typeof data.token === 'string' &&
          data.token !== ''
          ? data
          : null;
      };

      const data = await requestMint();
      if (data) {
        this.lastMintRefusal = null;
        this.consecutiveMint403 = 0;
        this.mintCooldownUntil = 0;
        this.setCachedReadToken(data.token, data.expires_at);
        return true;
      }
      this.cachedReadToken = null;
      const refusal = this.getLastMintRefusal();
      if (refusal?.status === 403 && this.hasFetchViaWebview()) {
        this.consecutiveMint403++;
        if (this.consecutiveMint403 >= 2) {
          this.mintCooldownUntil = Date.now() + MINT_403_COOLDOWN_MS;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  private async isCapChallengeResponse(
    res?: Response | null,
  ): Promise<boolean> {
    if (!res || res.status !== 403) {
      return false;
    }
    try {
      const data = (await res
        .clone()
        .json()
        .catch(() => null)) as Record<string, unknown> | null;
      if (!data) {
        return false;
      }
      if (data.challenge_required === true) {
        return true;
      }
      const message = [data.error, data.message, data.code]
        .filter(value => typeof value === 'string')
        .join(' ')
        .toLowerCase();
      return /captcha|challenge|proof[- ]of[- ]work|\bcap\b/.test(message);
    } catch {
      return false;
    }
  }

  private verifyInWebViewError(
    refusal?: Response | null,
    capChallenge = true,
  ): Error {
    const message = capChallenge
      ? 'Fenrir Realm requires a one-time browser proof-of-work check (Cap). ' +
        'Tap WebView below, wait on the chapter page until the actual chapter text appears ' +
        '(reload once if it stays on “Verifying access…”), then close the WebView and tap Retry. ' +
        'The verification normally stays valid for later chapters and chapter downloads.'
      : 'Fenrir Realm could not load this chapter through the plugin. ' +
        'Tap WebView below, wait for the chapter page to finish loading, then close it and tap Retry.';
    const error: Error & { status?: number; response?: Response } = new Error(
      message,
    );
    if (refusal && !refusal.ok) {
      error.status = refusal.status;
      error.response = refusal;
    } else {
      error.status = 403;
    }
    return error;
  }

  private async getReadToken(
    chapterId?: number | null,
  ): Promise<string | null> {
    const cached = this.getCachedReadToken(chapterId);
    if (cached !== null) return cached;
    if (this.readTokenGetUnsupported) return null;
    try {
      const res = await fetchApi(`${this.site}/api/read-token`, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
        },
      });
      if (res.status === 405) {
        this.readTokenGetUnsupported = true;
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.active && typeof data.token === 'string' && data.token !== '') {
        this.setCachedReadToken(
          data.token,
          typeof data.expires_at === 'number' ? data.expires_at : null,
        );
        return data.token;
      }
      return null;
    } catch {
      return null;
    }
  }

  private getChapterCid(data: APIChapterData): number | null {
    if (typeof data.content_cid === 'number' && data.content_cid > 0) {
      return data.content_cid;
    }
    if (typeof data.id === 'number' && data.id > 0) {
      return data.id;
    }
    return null;
  }

  private decryptWithToken(
    chapterData: APIChapterData,
    token: string,
  ): string | null {
    try {
      const isV2 = chapterData.content_scheme === 'fragmented-v2';
      const vid = isV2
        ? this.cachedReadToken?.value === token
          ? this.cachedReadToken.vid
          : extractVidFromReadToken(token)
        : '';
      const cid = this.getChapterCid(chapterData);
      const saltTarget =
        cid !== null && cid !== undefined
          ? cid
          : chapterData.uuid || chapterData.id || '';
      const b64Cipher = Array.isArray(chapterData.content)
        ? unshuffleFragments(
            chapterData.content,
            isV2
              ? `${token}:${vid}:${saltTarget}:${FRAG_SALT_V2}`
              : `${token}:${saltTarget}:${FRAG_SALT_V1}`,
          )
        : typeof chapterData.content === 'string'
          ? chapterData.content
          : '';
      if (!b64Cipher) return null;

      const raw = decodeBase64Bytes(b64Cipher);
      if (raw.length <= AES_GCM_IV_LENGTH + AES_GCM_TAG_LENGTH) return null;

      const keySeed =
        isV2 && vid !== ''
          ? `${token}:${vid}:${saltTarget}:${CONTENT_SALT_V2}`
          : `${token}:${saltTarget}:${CONTENT_SALT_V1}`;
      const keyBytes = sha256Bytes(keySeed);
      const iv = raw.subarray(0, AES_GCM_IV_LENGTH);
      const ciphertextWithTag = raw.subarray(AES_GCM_IV_LENGTH);
      const decrypted = gcm(keyBytes, iv).decrypt(ciphertextWithTag);
      return utf8Decode(decrypted);
    } catch {
      return null;
    }
  }

  private formatChapterContent(content: string): string {
    if (FIRST_NON_WS_BRACE_REGEX.test(content)) {
      try {
        // Attempt 1: Handle legacy stringified TipTap JSON AST schema
        const parsedContent: Chapter = JSON.parse(content);
        if (
          parsedContent.type === 'doc' ||
          parsedContent.type === 'systemWindow'
        ) {
          const rendered = parsedContent.content
            .map(node => {
              if (node.type === 'paragraph') {
                const innerHtml =
                  node.content
                    ?.map(c => {
                      if (c.type === 'text') {
                        let text = c.text;
                        if (c.marks) {
                          for (const mark of c.marks) {
                            if (mark.type === 'bold') text = `<b>${text}</b>`;
                            if (mark.type === 'italic') text = `<i>${text}</i>`;
                            if (mark.type === 'underline')
                              text = `<u>${text}</u>`;
                            if (mark.type === 'strike')
                              text = `<strike>${text}</strike>`;
                            if (mark.type === 'link')
                              text = `<a href="${mark.attrs?.href}">${text}</a>`;
                          }
                        }
                        return text;
                      }
                      if (c.type === 'hardBreak') return '<br>';
                      return '';
                    })
                    .join('') || '';
                return `<p>${innerHtml}</p>`;
              }
              if (node.type === 'heading') {
                const level = node.attrs?.level || 1;
                const innerHtml = node.content?.map(c => c.text).join('') || '';
                return `<h${level}>${innerHtml}</h${level}>`;
              }
              return '';
            })
            .join('\n');
          return cleanChapterHtml(rendered);
        }
      } catch {
        // Fall through to HTML cleaner
      }
    }

    /**
     * HTML Response Cleaner:
     * Fenrir Realm inserts anti-scraping & watermark elements:
     * 1. Scramble hidden divs (`[aria-hidden="true"]`)
     * 2. Inline `<style>` blocks
     * 3. Reader attributions / Copy references (`.reader-attribution`, `[data-fr-attr]`)
     * 4. Zero-width characters (`\u200B-\u200D\uFEFF`)
     * 5. Scraped aggregator watermarks (e.g. `novel•fire.net`)
     */
    return cleanChapterHtml(content);
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams({
      page: pageNo.toString(),
      per_page: '20',
      sort: showLatestNovels ? 'latest' : filters.sort.value,
    });
    if (filters.status.value) {
      params.append('statuses[]', filters.status.value);
    }
    filters.genres.value.forEach(g => params.append('genres[]', g));

    const res = await fetchApi(
      `${this.site}/api/new/v2/series?${params.toString()}`,
    ).then(async r => {
      const error: Error & { status?: number } = new Error(
        'There was an error fetching the data from the server. Please try to open it in WebView',
      );
      // Keep the real HTTP status so a block page is distinguishable from a
      // parsing failure.
      if (!r.ok) {
        error.status = r.status;
        throw error;
      }
      return r.json().catch(() => {
        throw error;
      });
    });

    return (res.data || []).map((r: APINovel) => this.parseNovelFromApi(r));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    let cleanNovelPath = novelPath;
    const [initialChaptersRes, initialSeriesRes] = await Promise.all([
      fetchApi(`${this.site}/api/new/v2/series/${novelPath}/chapters`, {}),
      fetchApi(`${this.site}/api/new/v2/series/${novelPath}`, {}),
    ]);
    let apiRes = initialChaptersRes;

    if (!apiRes.ok) {
      const slugMatch = novelPath.match(/^\d+-(.+)$/);
      const searchSlug = slugMatch ? slugMatch[1] : novelPath;
      apiRes = await fetchApi(
        `${this.site}/api/new/v2/series/${searchSlug}/chapters`,
        {},
      );
      cleanNovelPath = searchSlug;

      if (!apiRes.ok) {
        const words = searchSlug.replace(/-/g, ' ').split(' ');
        const SearchStr = words.find(w => w.length > 3) || words[0];
        const searchRes = await fetchApi(
          `${this.site}/api/series/filter?page=1&per_page=20&search=${encodeURIComponent(SearchStr)}`,
        ).then(r => r.json());

        if (searchRes.data && searchRes.data.length > 0) {
          cleanNovelPath = searchRes.data[0].slug;
          apiRes = await fetchApi(
            `${this.site}/api/new/v2/series/${cleanNovelPath}/chapters`,
            {},
          );
        }
      }

      if (!apiRes.ok) {
        throw new Error(
          'Novel not found. It may have been removed or its URL changed significantly.',
        );
      }
    }

    const seriesUrl = `${this.site}/api/new/v2/series/${cleanNovelPath}`;
    const [seriesData, rawChapters]: [APINovel, APIChapter[]] =
      await Promise.all([
        cleanNovelPath === novelPath && initialSeriesRes.ok
          ? initialSeriesRes.json()
          : fetchApi(seriesUrl).then(r => {
              checkResponse(r);
              return r.json();
            }),
        apiRes.json(),
      ]);
    const summaryCheerio = loadCheerio(seriesData.description || '');
    const summaryParagraphs = summaryCheerio('p');

    const novel: Plugin.SourceNovel = {
      path: cleanNovelPath,
      name: seriesData.title || '',
      summary:
        summaryParagraphs.length > 0
          ? summaryParagraphs
              .map((_, el) => summaryCheerio(el).text())
              .get()
              .join('\n\n')
          : summaryCheerio.text() || '',
      author: seriesData.user?.name || seriesData.user?.username || '',
      cover: seriesData.cover ? this.site + '/' + seriesData.cover : undefined,
      genres: (seriesData.genres || []).map(g => g.name).join(','),
      status: seriesData.status || 'Unknown',
    };

    let chapters = rawChapters;

    if (storage.get('hideLocked')) {
      chapters = chapters.filter((c: APIChapter) => !c.locked?.price);
    }

    novel.chapters = chapters
      .map((c: APIChapter) => {
        const rawPath =
          cleanNovelPath +
          (c.group?.index == null ? '' : '/' + c.group?.slug) +
          '/' +
          (c.slug || 'chapter-' + c.number);
        const resolvedPath = normalizeSlugPath(rawPath);
        const chapterTarget = c.uuid || c.id;
        return {
          name:
            (c.locked?.price ? '🔒 ' : '') +
            (c.group?.index == null ? '' : 'Vol ' + c.group?.index + ' ') +
            'Chapter ' +
            c.number +
            (c.title && c.title.trim() != 'Chapter ' + c.number
              ? ' - ' + c.title.replace(CHAPTER_TITLE_PREFIX_REGEX, '')
              : ''),
          path: resolvedPath + (chapterTarget ? `~~${chapterTarget}` : ''),
          releaseTime: c.created_at,
          chapterNumber: c.number + (c.group?.index || 0) * 10000,
        };
      })
      .sort(
        (a: ChapterInfo, b: ChapterInfo) => a.chapterNumber - b.chapterNumber,
      );
    return novel;
  }

  private extractChapterHtml(body: string): string {
    if (/confirm you['’]re human to continue reading/i.test(body)) {
      return '';
    }

    // Hidden decoys can make the host's selector check succeed while the real
    // chapter is still hydrating. Require actual visible reader content after
    // removing hidden elements, but do not impose text-length or paragraph-count
    // thresholds: valid chapters may contain one short paragraph or only images.
    const precheck = loadCheerio(preStripRawHtml(body));
    const realContainers = precheck(READER_CONTAINER_SELECTOR);
    if (realContainers.length === 0) {
      return '';
    }
    realContainers.find(HIDDEN_ELEMENTS_SELECTOR).remove();

    let hasVisibleChapterContent = false;
    realContainers.each((_, container) => {
      if (hasVisibleChapterContent) {
        return;
      }
      const visible = precheck(container)
        .clone()
        .find(HIDDEN_ELEMENTS_SELECTOR)
        .remove()
        .end();
      if (
        visible.find('p').text().trim().length > 0 ||
        visible.find('img, video, audio, canvas, svg').length > 0
      ) {
        hasVisibleChapterContent = true;
      }
    });
    if (!hasVisibleChapterContent) {
      return '';
    }

    const markerIdx = body.indexOf('id="reader-area-');
    if (markerIdx !== -1) {
      const tagStart = body.lastIndexOf('<', markerIdx);
      if (tagStart !== -1) {
        const sliced = extractFromHtml(body.slice(tagStart), true);
        if (sliced) {
          return sliced;
        }
      }
    }

    return extractFromHtml(body, false);
  }

  private async fetchChapterViaWebview(
    chapterPath: string,
  ): Promise<string | null> {
    const fetchViaWebview = (
      fetchLib as {
        fetchViaWebview?: (
          url: string,
          options?: {
            waitForSelector?: string;
            timeoutMs?: number;
            settleMs?: number;
          },
        ) => Promise<{ ok: boolean; html: string }>;
      }
    ).fetchViaWebview;
    if (typeof fetchViaWebview !== 'function') {
      return null;
    }
    const url = this.resolveUrl(chapterPath);
    for (let attempt = 1; attempt <= WEBVIEW_MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetchViaWebview(url, {
          waitForSelector: webviewReadySelector,
          timeoutMs: WEBVIEW_TIMEOUT_MS,
          settleMs: 1500,
        });
        // The host resolves with `ok: false` when its own selector deadline is
        // reached, but it still returns the captured HTML; the chapter can be
        // present (or nearly so), so try extraction whenever HTML exists.
        const html = res?.html;
        if (html) {
          const extracted = this.extractChapterHtml(html);
          if (extracted) {
            this.consecutiveMint403 = 0;
            this.mintCooldownUntil = 0;
            return extracted;
          }
        }
      } catch {
        // A host timeout rejects; fall through to a fresh WebView attempt.
      }
    }
    return null;
  }

  private async fetchViaWebviewOrThrow(
    chapterPath: string,
    res: Response | null,
  ): Promise<string> {
    // Always try the host's hidden WebView first. LNReader builds with the
    // mobile-sized offscreen viewport can solve Fenrir's Cap PoW there. Older
    // 1x1 builds will exhaust the fallback and report the visible-WebView retry
    // instructions below; they no longer need to be special-cased here.
    const webviewContent = await this.fetchChapterViaWebview(chapterPath);
    if (webviewContent) {
      return webviewContent;
    }

    // Hidden WebView on LNReader 2.1.5 can solve Cap and set Android's shared
    // CookieManager even though IntersectionObserver leaves 0 mounted <p> nodes.
    // Re-fetch the same JSON API once after that timeout; if shared cookies now
    // work, return decrypted/content-format data instead of forcing the prompt.
    if (res?.url || chapterPath) {
      const [rawSlugPath, rawChapterId] = chapterPath.split('~~');
      const slugPath = normalizeSlugPath(rawSlugPath);
      const chapterId =
        rawChapterId && rawChapterId !== 'undefined' ? rawChapterId : undefined;
      const apiUrl = chapterId
        ? `${this.site}/api/new/v2/chapters/${chapterId}`
        : `${this.site}/api/new/v2/series/${slugPath}`;
      try {
        const retryRes = await fetchApi(apiUrl, {
          headers: this.buildChapterHeaders(this.resolveUrl(chapterPath)),
        });
        if (retryRes.status === 429) {
          throw this.createRateLimitedError();
        }
        if (retryRes.ok) {
          const retryJson: APIChapterData = await retryRes.json();
          this.captureReadTokenHeader(retryRes);
          if (retryJson.content_format === 'encrypted') {
            const retryCid = this.getChapterCid(retryJson);
            const freshToken = await this.getReadToken(retryCid);
            const decrypted = freshToken
              ? this.decryptWithToken(retryJson, freshToken)
              : null;
            if (decrypted) {
              return this.formatChapterContent(decrypted);
            }
          } else if (
            typeof retryJson.content === 'string' &&
            retryJson.content
          ) {
            return this.formatChapterContent(retryJson.content);
          }
          if (retryJson.content_format === 'locked') {
            const remintTarget = this.resolveRemintTarget(retryJson, chapterId);
            const reminted = await this.remintAndRefetch(
              apiUrl,
              remintTarget,
              this.resolveUrl(chapterPath),
            );
            if (reminted?.ok) {
              const remintedJson: APIChapterData = await reminted.json();
              if (remintedJson.content_format === 'encrypted') {
                const remintCid = this.getChapterCid(remintedJson);
                const remintToken = await this.getReadToken(remintCid);
                const decrypted = remintToken
                  ? this.decryptWithToken(remintedJson, remintToken)
                  : null;
                if (decrypted) {
                  return this.formatChapterContent(decrypted);
                }
              } else if (
                typeof remintedJson.content === 'string' &&
                remintedJson.content
              ) {
                return this.formatChapterContent(remintedJson.content);
              }
            }
          }
        }
      } catch (error) {
        if (
          error instanceof Error &&
          (error as Error & { status?: number }).status === 429
        ) {
          throw error;
        }
        // Fall through to the visible-WebView recovery prompt.
      }
    }

    const capChallenge =
      this.capChallengeRequired || (await this.isCapChallengeResponse(res));
    throw this.verifyInWebViewError(res, capChallenge);
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const [rawSlugPath, rawChapterId] = chapterPath.split('~~');
    const slugPath = normalizeSlugPath(rawSlugPath);
    const chapterId =
      rawChapterId && rawChapterId !== 'undefined' ? rawChapterId : undefined;
    this.lastMintRefusal = null;
    this.capChallengeRequired = false;
    let apiUrl = chapterId
      ? `${this.site}/api/new/v2/chapters/${chapterId}`
      : `${this.site}/api/new/v2/series/${slugPath}`;
    const initialCid =
      chapterId && /^\d+$/.test(chapterId) ? parseInt(chapterId, 10) : null;
    const chapterPageUrl = this.resolveUrl(chapterPath);

    let attemptedMintTarget: string | null | undefined;
    let initialMintRefused403 = false;
    if (
      this.getCachedReadToken(initialCid) === null &&
      Date.now() >= this.mintCooldownUntil
    ) {
      attemptedMintTarget = chapterId || null;
      const minted = await this.mintReadToken(
        attemptedMintTarget,
        chapterPageUrl,
      );
      if (!minted && this.getLastMintRefusal()?.status === 403) {
        initialMintRefused403 = true;
      }
    }

    let res = await fetchApi(apiUrl, {
      headers: this.buildChapterHeaders(chapterPageUrl),
    });

    if (res.status === 403 && !this.capChallengeRequired) {
      this.capChallengeRequired = await this.isCapChallengeResponse(res);
    }

    if (!res.ok && res.status === 404) {
      const novelSlug = slugPath.split('/')[0];
      try {
        const chaptersRes = await fetchApi(
          `${this.site}/api/new/v2/series/${novelSlug}/chapters`,
        );
        if (chaptersRes.ok) {
          const list: APIChapter[] = await chaptersRes.json();
          const targetSlug = slugPath.split('/').slice(1).join('/');
          const matched = list.find(c => {
            const chSlug = c.slug || `chapter-${c.number}`;
            return (
              (c.uuid && c.uuid === chapterId) ||
              (c.id && String(c.id) === chapterId) ||
              chSlug === targetSlug ||
              (c.group?.slug ? `${c.group.slug}/${chSlug}` : chSlug) ===
                targetSlug ||
              chSlug === slugPath
            );
          });
          const targetId = matched?.uuid || matched?.id;
          if (targetId) {
            apiUrl = `${this.site}/api/new/v2/chapters/${targetId}`;
            res = await fetchApi(apiUrl, {
              headers: this.buildChapterHeaders(chapterPageUrl),
            });
          }
        }
      } catch {
        // Fall back to original res
      }
    }

    if (res.status === 429) {
      throw this.createRateLimitedError();
    }

    this.captureReadTokenHeader(res);

    if (res.status === 403) {
      if (!initialMintRefused403 && Date.now() >= this.mintCooldownUntil) {
        const retryRes = await this.remintAndRefetch(
          apiUrl,
          chapterId || null,
          chapterPageUrl,
        );
        if (retryRes) {
          res = retryRes;
        }
      }
      if (!res.ok && res.status === 403) {
        const mintRefusal = this.getLastMintRefusal();
        return this.fetchViaWebviewOrThrow(
          chapterPath,
          mintRefusal?.status === 403 ? mintRefusal : res,
        );
      }
    }

    if (res.status === 401 || res.status === 503) {
      return this.fetchViaWebviewOrThrow(chapterPath, res);
    }

    if (res.ok) {
      let json: APIChapterData = await res.json();
      this.captureReadTokenHeader(res);

      if (json.content_format === 'locked') {
        if (
          json.locked?.price &&
          json.locked.price > 0 &&
          !json.bought?.bought_at &&
          !json.bypass
        ) {
          throw new Error(
            'This chapter is locked (paid). Please unlock it on Fenrir Realm first.',
          );
        }

        const remintTarget = this.resolveRemintTarget(json, chapterId);
        if (
          this.canAttemptMint(
            remintTarget,
            attemptedMintTarget,
            initialMintRefused403,
          )
        ) {
          const retryRes = await this.remintAndRefetch(
            apiUrl,
            remintTarget,
            chapterPageUrl,
          );
          if (retryRes?.ok) {
            json = await retryRes.json();
          }
        }
      }

      if (json.content_format === 'encrypted') {
        const tokenCid = this.getChapterCid(json);
        const token = await this.getReadToken(tokenCid);
        let decrypted = token ? this.decryptWithToken(json, token) : null;

        if (!decrypted) {
          const remintTarget = this.resolveRemintTarget(json, chapterId);
          if (
            this.canAttemptMint(
              remintTarget,
              attemptedMintTarget,
              initialMintRefused403,
            )
          ) {
            const retryRes = await this.remintAndRefetch(
              apiUrl,
              remintTarget,
              chapterPageUrl,
            );
            if (retryRes?.ok) {
              const retryJson: APIChapterData = await retryRes.json();
              const retryCid = this.getChapterCid(retryJson);
              if (retryJson.content_format === 'encrypted') {
                const freshToken = await this.getReadToken(retryCid);
                decrypted = freshToken
                  ? this.decryptWithToken(retryJson, freshToken)
                  : null;
              } else if (
                retryJson.content_format !== 'locked' &&
                typeof retryJson.content === 'string' &&
                retryJson.content
              ) {
                decrypted = retryJson.content;
              }
            }
          }
        }

        if (decrypted) {
          return this.formatChapterContent(decrypted);
        }
        json = { ...json, content: '', content_format: 'locked' };
      }

      if (json.content_format === 'locked') {
        this.cachedReadToken = null;
        return this.fetchViaWebviewOrThrow(
          chapterPath,
          this.getLastMintRefusal(),
        );
      }

      if (typeof json.content === 'string' && json.content) {
        return this.formatChapterContent(json.content);
      }
    }

    // Fallback or old method
    const url = this.resolveUrl(chapterPath);
    const result = await fetchApi(url);
    const body = await result.text();

    const chapterText = this.extractChapterHtml(body);
    if (chapterText) {
      return chapterText;
    }

    const webviewContent = await this.fetchChapterViaWebview(chapterPath);
    if (webviewContent) {
      return webviewContent;
    }

    // Fallback to SvelteKit JSON if HTML parsing fails or is empty
    try {
      const jsonUrl = `${this.resolveUrl(chapterPath)}/__data.json?x-sveltekit-invalidated=001`;
      const jsonRes = await fetchApi(jsonUrl);
      const json: Nodes = await jsonRes.json();

      const nodes = json.nodes;
      const data = nodes?.find(n => n.type === 'data')?.data;
      if (data) {
        const contentStr = data.find(
          d => typeof d === 'string' && d.includes('{"type":"doc"'),
        );

        if (contentStr) {
          return this.formatChapterContent(contentStr);
        }
      }
    } catch {
      // ignore
    }

    throw this.verifyInWebViewError(this.getLastMintRefusal());
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    let url = `${this.site}/api/series/filter?page=${pageNo}&per_page=20&search=${encodeURIComponent(
      searchTerm,
    )}`;
    let res = await fetchApi(url).then(r => r.json());

    if (pageNo === 1 && (!res.data || res.data.length === 0)) {
      const words = searchTerm.split(' ');
      const fallbackTerm = words.find(w => w.length > 3) || words[0];
      if (fallbackTerm && fallbackTerm !== searchTerm) {
        url = `${this.site}/api/series/filter?page=${pageNo}&per_page=20&search=${encodeURIComponent(
          fallbackTerm,
        )}`;
        res = await fetchApi(url).then(r => r.json());
      }
    }

    return (res.data || []).map((novel: APINovel) =>
      this.parseNovelFromApi(novel),
    );
  }

  parseNovelFromApi(apiData: APINovel) {
    return {
      name: apiData.title,
      path: apiData.slug,
      cover: this.site + '/' + apiData.cover,
      summary: apiData.description,
      status: apiData.status,
      genres: apiData.genres.map(g => g.name).join(','),
    };
  }

  resolveUrl(path: string): string {
    const chapterPath = normalizeSlugPath(path.split('~~')[0]);
    return `${this.site}/series/${chapterPath}`;
  }

  filters = {
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'on-going' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
        { label: 'On Hold', value: 'on-hold' },
        { label: 'Dropped', value: 'dropped' },
      ],
    },
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'popular',
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Latest', value: 'latest' },
        { label: 'Updated', value: 'updated' },
      ],
    },
    genres: {
      type: FilterTypes.CheckboxGroup,
      label: 'Genres',
      value: [],
      options: [
        { 'label': 'Action', 'value': '1' },
        { 'label': 'Adult', 'value': '2' },
        {
          'label': 'Adventure',
          'value': '3',
        },
        { 'label': 'Comedy', 'value': '4' },
        { 'label': 'Drama', 'value': '5' },
        {
          'label': 'Ecchi',
          'value': '6',
        },
        { 'label': 'Fantasy', 'value': '7' },
        { 'label': 'Gender Bender', 'value': '8' },
        {
          'label': 'Harem',
          'value': '9',
        },
        { 'label': 'Historical', 'value': '10' },
        { 'label': 'Horror', 'value': '11' },
        {
          'label': 'Josei',
          'value': '12',
        },
        { 'label': 'Martial Arts', 'value': '13' },
        { 'label': 'Mature', 'value': '14' },
        {
          'label': 'Mecha',
          'value': '15',
        },
        { 'label': 'Mystery', 'value': '16' },
        { 'label': 'Psychological', 'value': '17' },
        {
          'label': 'Romance',
          'value': '18',
        },
        { 'label': 'School Life', 'value': '19' },
        { 'label': 'Sci-fi', 'value': '20' },
        {
          'label': 'Seinen',
          'value': '21',
        },
        { 'label': 'Shoujo', 'value': '22' },
        { 'label': 'Shoujo Ai', 'value': '23' },
        {
          'label': 'Shounen',
          'value': '24',
        },
        { 'label': 'Shounen Ai', 'value': '25' },
        { 'label': 'Slice of Life', 'value': '26' },
        {
          'label': 'Smut',
          'value': '27',
        },
        { 'label': 'Sports', 'value': '28' },
        { 'label': 'Supernatural', 'value': '29' },
        {
          'label': 'Tragedy',
          'value': '30',
        },
        { 'label': 'Wuxia', 'value': '31' },
        { 'label': 'Xianxia', 'value': '32' },
        {
          'label': 'Xuanhuan',
          'value': '33',
        },
        { 'label': 'Yaoi', 'value': '34' },
        { 'label': 'Yuri', 'value': '35' },
      ],
    },
  } satisfies Filters;
}

export default new FenrirRealmPlugin();
