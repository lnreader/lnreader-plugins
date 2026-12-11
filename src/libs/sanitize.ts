import { Cheerio, CheerioAPI, load as parseHTML } from 'cheerio';
import type { AnyNode } from 'domhandler';

/**
 * Content tags allowed to survive chapter sanitization. Everything else is
 * unwrapped (its text is kept) because unknown tags are either the site's
 * anti-scrape wrappers or invalid XHTML for the app's EPUB export.
 */
const CONTENT_TAGS =
  'a, abbr, b, big, blockquote, br, center, cite, code, dd, del, dfn, ' +
  'div, dl, dt, em, figcaption, figure, font, h1, h2, h3, h4, h5, h6, hr, ' +
  'i, img, ins, kbd, li, mark, ol, p, pre, q, s, samp, small, source, ' +
  'span, strike, strong, sub, sup, table, tbody, td, tfoot, th, thead, ' +
  'tr, tt, u, ul, var, wbr';

export type SanitizeOptions = {
  /** Base URL used to absolutize relative image sources. */
  baseUrl?: string;
  /** Extra selector of site-specific junk to drop (e.g. '.code-block, .ads'). */
  remove?: string;
};

const stripControlChars = (html: string) =>
  // XML 1.0 forbids C0 control characters other than tab, LF and CR; one
  // stray control character makes the whole chapter invalid XHTML for EPUB.
  // eslint-disable-next-line no-control-regex
  html.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '');

const isHiddenStyle = (style: string) =>
  /display\s*:\s*none|visibility\s*:\s*hidden|(?:opacity|font-size)\s*:\s*0*\.?0+(?:[a-z]+|%)?(?=\s*(?:;|$|!))/i.test(
    style,
  );

/**
 * Cleans a chapter content node in place and returns its sanitized HTML.
 * Applies the same cleanup every plugin needs before handing text to the
 * reader: ad/script removal, image URL absolutization, hidden-element and
 * decoy removal, unknown-tag unwrapping, attribute hardening and control
 * character stripping.
 */
export function sanitizeContent(
  $: CheerioAPI,
  content: Cheerio<AnyNode>,
  options?: SanitizeOptions,
): string {
  if (options?.remove) {
    content.find(options.remove).remove();
  }
  content.find('script, style, ins, noscript, iframe').remove();

  if (options?.baseUrl) {
    content.find('img').each((_, el) => {
      const img = $(el);
      // Copy lazy-load attribute to src before absolutizing.
      const dataSrc = img.attr('data-src');
      if (dataSrc && !img.attr('src')) img.attr('src', dataSrc);
      const src = img.attr('src');
      if (!src || src.startsWith('data:')) return;
      if (src.startsWith('//')) {
        img.attr('src', `https:${src}`);
        return;
      }
      if (/^[a-z][a-z\d+.-]*:/i.test(src)) return;
      try {
        img.attr('src', new URL(src, options.baseUrl).href);
      } catch {
        // Leave broken sources as they are rather than dropping the image.
      }
    });
  }

  // Hidden elements are never visible story content in a static reader.
  content.find('[hidden]').remove();
  content.find('[style]').each((_, el) => {
    const node = $(el);
    if (isHiddenStyle(node.attr('style') || '')) node.remove();
  });

  // Unwrap elements that are not genuine content tags, keeping their text.
  let rogue = content.find('*').not(CONTENT_TAGS);
  while (rogue.length) {
    rogue.each((_, el) => {
      const node = $(el);
      node.replaceWith(node.html() || '');
    });
    rogue = content.find('*').not(CONTENT_TAGS);
  }

  // Drop empty decoy divs, innermost-first so emptied parents go too.
  const divs = content.find('div').toArray().reverse();
  for (const div of divs) {
    const node = $(div);
    if (!node.children().length && !node.text().trim()) node.remove();
  }

  content.find('*').each((_, el) => {
    const node = $(el);
    for (const name of Object.keys(el.attribs || {})) {
      if (/^on/i.test(name)) {
        node.removeAttr(name);
        continue;
      }
      if (name === 'href' || name === 'src') {
        // Strip control characters first to prevent U+FFFE bypass (e.g. java\uFFFEscript)
        const value = stripControlChars(el.attribs[name] || '')
          .split('')
          .filter(c => c.charCodeAt(0) > 32)
          .join('')
          .toLowerCase();
        if (
          /^(javascript|vbscript):/.test(value) ||
          (value.startsWith('data:') && !value.startsWith('data:image/'))
        ) {
          node.removeAttr(name);
          continue;
        }
      }
      // Attributes with invalid XML names or empty values serialize bare,
      // which is not well-formed XML.
      if (!el.attribs[name] || !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name)) {
        node.removeAttr(name);
      }
    }
  });

  return stripControlChars(content.html() || '').trim();
}

/**
 * Cleans a standalone HTML fragment (no surrounding page) and returns its
 * inner HTML.
 */
export function sanitizeHtml(html: string, options?: SanitizeOptions): string {
  const $ = parseHTML(html);
  const body = ($('body').length ? $('body') : $.root()) as Cheerio<AnyNode>;
  return sanitizeContent($, body, options);
}
