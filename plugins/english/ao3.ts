import { CheerioAPI, load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { FilterOption, Filters, FilterTypes } from '@libs/filterInputs';
import {
  PluginError,
  createPluginError,
  isChallengeHtml,
} from '@libs/pluginError';

const tagAutocompletePaths: Record<string, string> = {
  fandoms: 'fandom',
  characters: 'character',
  relationships: 'relationship',
  additionalTags: 'freeform',
  // The exclude box accepts any tag type; autocomplete searches freeform only.
  excludedTags: 'freeform',
};

function setTagNames(
  params: URLSearchParams,
  parameter: string,
  values: string[],
) {
  const tagNames = (values || []).map(value => value.trim()).filter(Boolean);
  if (tagNames.length > 0) {
    params.set(`work_search[${parameter}]`, tagNames.join(','));
  }
}

// AO3 shows its adult-content interstitial unless this cookie is sent.
// `?view_adult=true` covers one URL; the cookie covers every request.
const REQUEST_HEADERS = { Cookie: 'view_adult=true' };

/**
 * AO3 renders most failures with HTTP 200, so the body decides what a response
 * actually is. A restricted work, for instance, is a 200 login page with no
 * `#chapters`; parsing it silently produces an empty novel instead of an error.
 */
type Ao3Page =
  | { kind: 'ok'; html: string }
  | { kind: 'adult-gate'; html: string }
  | { kind: 'login-required'; html: string }
  | { kind: 'challenge'; html: string }
  | { kind: 'rate-limited'; html: string }
  | { kind: 'http-error'; status: number; html: string }
  | { kind: 'not-found'; html: string };

type PageContext = 'work' | 'chapter' | 'listing';

function classifyPage(res: Response, html: string): Ao3Page {
  const url = res.url || '';

  if (res.status === 404) {
    return { kind: 'not-found', html };
  }
  if (res.status === 429 || /Retry later/i.test(html)) {
    return { kind: 'rate-limited', html };
  }
  if (
    res.status === 403 ||
    res.status === 503 ||
    isChallengeHtml(html, url, url)
  ) {
    return { kind: 'challenge', html };
  }

  // Requires both signals: a normal page always has `#chapters`, so a stray
  // `restricted=true` link (related works, return_to) cannot reject a work
  // that actually loaded.
  const hasChapters = html.includes('id="chapters"');
  if (
    !hasChapters &&
    (/restricted=true/i.test(html) || /\/users\/login/i.test(url))
  ) {
    return { kind: 'login-required', html };
  }
  if (!hasChapters && html.includes('could have adult content')) {
    return { kind: 'adult-gate', html };
  }

  // Everything above is a page AO3 meant us to read. Anything else that is not
  // a success is a failure: a 502 with an unremarkable body has no markers, so
  // without this it would parse as `ok` and read as an empty chapter.
  if (res.status < 200 || res.status >= 300) {
    return { kind: 'http-error', status: res.status, html };
  }

  return { kind: 'ok', html };
}

async function fetchPage(url: string): Promise<Ao3Page> {
  const res = await fetchApi(url, { headers: REQUEST_HEADERS });
  return classifyPage(res, await res.text());
}

// Turns a page state into the code the app and `check:plugin` expect. The
// message is what the reader shows; the novel screen uses its own string.
function pageError(
  page: Exclude<Ao3Page, { kind: 'ok' }>,
  context: PageContext,
): Error {
  switch (page.kind) {
    case 'not-found':
      return createPluginError(
        context === 'listing'
          ? PluginError.InvalidResponse
          : context === 'chapter'
            ? PluginError.ChapterNotFound
            : PluginError.NovelNotFound,
        { status: 404 },
      );
    case 'login-required':
      return createPluginError(PluginError.AuthRequired, {
        status: 401,
        message:
          'This work is restricted to registered AO3 users. Open it in the WebView, log in to AO3, then try again.',
      });
    case 'adult-gate':
      return createPluginError(PluginError.InvalidResponse, {
        status: 200,
        message:
          'AO3 asked for adult-content confirmation. Open this work once in the WebView, then try again.',
      });
    case 'challenge':
      return createPluginError(PluginError.Captcha, {
        status: 403,
        message:
          'AO3 is showing a bot check. Open the work in the WebView, then try again.',
      });
    case 'rate-limited':
      return createPluginError(PluginError.RateLimited, { status: 429 });
    case 'http-error':
      return createPluginError(PluginError.InvalidResponse, {
        status: page.status,
        message: `AO3 answered HTTP ${page.status}.`,
      });
  }
}

class ArchiveOfOurOwn implements Plugin.PluginBase {
  id = 'archiveofourown';
  name = 'Archive Of Our Own';
  version = '1.3.0';
  icon = 'src/en/ao3/icon.png';
  site = 'https://archiveofourown.org/';

  parseNovels(loadedCheerio: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('li.work').each((idx, ele) => {
      const novelName = loadedCheerio(ele)
        .find('h4.heading > a')
        .first()
        .text()
        .trim();
      const novelUrl = loadedCheerio(ele)
        .find('h4.heading > a')
        .first()
        .attr('href')
        ?.trim();

      if (!novelUrl) return;

      const novel = {
        name: novelName,
        path: novelUrl.slice(1),
      };

      novels.push(novel);
    });

    return novels;
  }

  async popularNovels(
    page: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    // `filters` is optional in the plugin API, so a caller that omits it still
    // gets a working search instead of crashing on `filters.language`.
    if (!filters) filters = this.filters;

    const params = new URLSearchParams({
      commit: 'Search',
      page: page.toString(),
      'work_search[language_id]': filters.language.value,
    });

    if (showLatestNovels) {
      params.set('work_search[sort_column]', 'revised_at');
    } else {
      params.set('work_search[sort_column]', filters.sort.value);
    }
    params.set('work_search[sort_direction]', filters.sortdir.value);

    // `rating_ids` is a single-value select on AO3, not a `[]` checkbox group.
    if (filters.ratings.value !== '') {
      params.set('work_search[rating_ids]', filters.ratings.value);
    }
    if (filters.completion.value !== '') {
      params.set('work_search[complete]', filters.completion.value);
    }
    if (filters.crossover.value !== '') {
      params.set('work_search[crossover]', filters.crossover.value);
    }
    if (filters.categories.value.length > 0) {
      filters.categories.value.forEach((category: string) => {
        params.append('work_search[category_ids][]', category);
      });
    }
    if (filters.warningsFilter.value.length > 0) {
      filters.warningsFilter.value.forEach((warning: string) => {
        params.append('work_search[archive_warning_ids][]', warning);
      });
    }
    setTagNames(params, 'fandom_names', filters.fandoms.value);
    setTagNames(params, 'character_names', filters.characters.value);
    setTagNames(params, 'relationship_names', filters.relationships.value);
    setTagNames(params, 'freeform_names', filters.additionalTags.value);
    // AO3's search form has an exclude box next to every tag field; the plugin
    // only ever sent the include half.
    setTagNames(params, 'excluded_tag_names', filters.excludedTags.value);
    if (filters.singlechap.value) {
      params.set('work_search[single_chapter]', '1');
    }
    if (filters.author.value !== '') {
      params.set('work_search[creators]', filters.author.value);
    }
    if (
      filters.dateFilter.value !== '' &&
      filters.dateIncrements.value !== ''
    ) {
      params.set(
        'work_search[revised_at]',
        `${filters.dateFilter.value} ${filters.dateIncrements.value}`,
      );
    }
    if (filters.words.value !== '') {
      params.set('work_search[word_count]', filters.words.value);
    }
    if (filters.hits.value !== '') {
      params.set('work_search[hits]', filters.hits.value);
    }
    if (filters.bookmarks.value !== '') {
      params.set('work_search[bookmarks_count]', filters.bookmarks.value);
    }
    if (filters.comments.value !== '') {
      params.set('work_search[comments_count]', filters.comments.value);
    }
    if (filters.kudos.value !== '') {
      params.set('work_search[kudos_count]', filters.kudos.value);
    }

    const link = `${this.site}works/search?${params.toString()}`;
    const result = await fetchPage(link);
    if (result.kind !== 'ok') {
      throw pageError(result, 'listing');
    }
    return this.parseNovels(parseHTML(result.html));
  }

  async parseNovel(novelUrl: string): Promise<Plugin.SourceNovel> {
    const novelHttpUrl = new URL(novelUrl, this.site);
    novelHttpUrl.searchParams.set('view_adult', 'true');
    const navHttpUrl = new URL(
      novelHttpUrl.pathname.replace(/\/$/, '') + '/navigate',
      this.site,
    );
    navHttpUrl.searchParams.set('view_adult', 'true');
    const [page, chapterPage] = await Promise.all([
      fetchPage(novelHttpUrl.toString()),
      fetchPage(navHttpUrl.toString()),
    ]);
    if (page.kind !== 'ok') {
      throw pageError(page, 'work');
    }
    if (chapterPage.kind !== 'ok') {
      throw pageError(chapterPage, 'work');
    }
    const chapterlistload = parseHTML(chapterPage.html);
    const loadedCheerio = parseHTML(page.html);

    const novel: Plugin.SourceNovel = {
      path: novelUrl,
      name: loadedCheerio('h2.title').text().trim() || 'Untitled',
      status: loadedCheerio('dt.status').text().includes('Updated')
        ? 'Ongoing'
        : 'Completed',
      chapters: [],
    };

    const byline = loadedCheerio('.byline');
    const authors = byline
      .find('a[rel="author"]')
      .map((_, el) => loadedCheerio(el).text().trim())
      .get()
      .filter(Boolean);
    // Unscoped `a[rel="author"]` also matches the translations/related-works
    // list in the notes (up to 58 names), so the byline is the only safe scope.
    // Anonymous works have no author link at all; their byline text is
    // "Anonymous", which is the only thing left to read.
    novel.author =
      authors.join(', ') || byline.first().text().trim() || undefined;
    const tagText = (selector: string) =>
      Array.from(loadedCheerio(selector))
        .map(el => loadedCheerio(el).text().trim())
        .filter(Boolean);

    // The library filters by genre, and on AO3 the fandom is the axis people
    // actually browse by, so fandoms and categories count as genres too.
    // De-duped with indexOf rather than a Set: the plugin compiles at ES5
    // without downlevelIteration, where spreading a Set is a type error.
    novel.genres = [
      ...tagText('dd.fandom.tags li a.tag'),
      ...tagText('dd.category.tags li a.tag'),
      ...tagText('dd.freeform.tags li a.tag'),
    ]
      .filter((tag, index, all) => all.indexOf(tag) === index)
      .join(',');
    // The blockquote is HTML: `.text()` flattens its <p> paragraphs and <br>
    // breaks, which runs separate sentences together. Turn both into newlines
    // but read the whole block, so lists, headings and loose text inside a
    // summary are kept too instead of being dropped with the paragraphs.
    const summaryBlock = loadedCheerio('.summary blockquote.userstuff');
    summaryBlock.find('br').replaceWith('\n');
    summaryBlock.find('p').each((_, el) => {
      loadedCheerio(el).append('\n\n');
    });
    const summary = summaryBlock
      .text()
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    // AO3's tag lists are labels, not sentences: one category per line, a blank
    // line between categories, and " · " between the items themselves. Commas
    // are part of the values ("past X/Y", "526,969"), so a comma-joined list
    // reads as one run-on line.
    const tagList = (selector: string) => tagText(selector).join(' · ');
    const fandom = tagList('dd.fandom.tags li a.tag');
    const rating = tagList('dd.rating.tags li a.tag');
    const warning = tagList('dd.warning.tags li a.tag');
    const series = tagList('dd.series li a.tag');
    const relation = tagList('dd.relationship.tags li a.tag');
    const character = tagList('dd.character.tags li a.tag');
    // Stats are `dt`/`dd` pairs in `dl.stats`; the old `dd.stats li a.tag`
    // selector no longer exists anywhere on a work page.
    const stats = loadedCheerio('dl.stats dt')
      .map((_, dt) => {
        const label = loadedCheerio(dt).text().trim().replace(/:$/, '');
        const value = loadedCheerio(dt).next('dd').text().trim();
        return value ? `${label} ${value}` : '';
      })
      .get()
      .filter(Boolean)
      .join(' · ');
    // The description goes first: the novel screen shows only the first three
    // lines until it is expanded, and the tags used to fill all of them.
    // A dotted rule keeps the author's text and AO3's metadata from reading as
    // one paragraph.
    const details = [
      ['Fandom', fandom],
      ['Rating', rating],
      ['Warnings', warning],
      ['Series', series],
      ['Relationships', relation],
      ['Characters', character],
      ['Stats', stats],
    ]
      .filter(([, value]) => value)
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n\n');
    novel.summary = summary
      ? details
        ? `${summary}\n\n· · ·\n\n${details}`
        : summary
      : details;

    const chapterItems: Plugin.ChapterItem[] = [];
    chapterlistload('ol.index li').each((i, el) => {
      const a = chapterlistload(el).find('a');
      const href = a.attr('href')?.trim();
      if (!href) return;
      const releaseTimeText = chapterlistload(el)
        .find('span.datetime')
        .text()
        .replace(/[()]/g, '')
        .trim();
      chapterItems.push({
        name: a.text().trim() || `Chapter ${i + 1}`,
        path: href.replace(/^\//, ''),
        releaseTime: releaseTimeText
          ? new Date(releaseTimeText).toISOString()
          : null,
      });
    });

    if (chapterItems.length === 0) {
      // Anything without a work title is not a work page. AO3 serves the adult
      // interstitial, a login notice and a rate-limit notice with HTTP 200, and
      // the app stores whatever a parser returns: a novel saved with no
      // chapters can never be opened again, because the stored row stops the
      // novel screen from fetching. A real one-shot keeps its work title, so it
      // still gets the single-chapter fallback below.
      if (!loadedCheerio('h2.title').length) {
        throw createPluginError(PluginError.InvalidResponse, {
          status: 200,
          message: 'AO3 returned a page with no work title or chapter list',
        });
      }
      const releaseTimeText = loadedCheerio('.wrapper dd.published')
        .text()
        .trim();
      chapterItems.push({
        name: novel.name,
        path: novelUrl,
        releaseTime: releaseTimeText
          ? new Date(releaseTimeText).toISOString()
          : null,
      });
    }

    novel.chapters = chapterItems;
    return novel;
  }

  /**
   * AO3 has no paged chapter list, so any page is the whole list. The app asks
   * for a page when a novel it already knows about has no chapters stored (for
   * example a row written by an older plugin version from an interstitial or a
   * rate-limit page); answering with the real chapters repairs that novel on
   * the next open instead of failing with "Could not fetch chapters".
   */
  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    void page;
    const novel = await this.parseNovel(novelPath);
    return { chapters: novel.chapters || [] };
  }

  async parseChapter(chapterUrl: string): Promise<string> {
    const chapterHttpUrl = new URL(chapterUrl, this.site);
    chapterHttpUrl.searchParams.set('view_adult', 'true');
    const page = await fetchPage(chapterHttpUrl.toString());
    if (page.kind !== 'ok') {
      throw pageError(page, 'chapter');
    }

    const loadedCheerio = parseHTML(page.html);

    loadedCheerio('h3.title').each((i, el) => {
      const $h3 = loadedCheerio(el);
      const $a = $h3.find('a');
      $a.removeAttr('href');
      const aText = $a.text().trim();
      const nextSiblingText = $h3
        .contents()
        .filter((_, node) => node.nodeType === 3)
        .text()
        .trim();
      $h3.html(`${aText}<br>${nextSiblingText}`);
    });
    loadedCheerio('h3.landmark.heading#work').remove();

    const chapterText =
      loadedCheerio('div#chapters > div').html() ||
      loadedCheerio('div#chapters').html() ||
      '';

    return chapterText;
  }

  async searchNovels(
    searchTerm: string,
    page: number,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams({
      commit: 'Search',
      page: page.toString(),
      'work_search[language_id]': 'en',
      'work_search[query]': searchTerm,
    });
    const searchUrl = `${this.site}works/search?${params.toString()}`;

    const result = await fetchPage(searchUrl);
    if (result.kind !== 'ok') {
      throw pageError(result, 'listing');
    }
    return this.parseNovels(parseHTML(result.html));
  }

  async getFilterSuggestions(
    filterKey: string,
    query: string,
  ): Promise<FilterOption[]> {
    const path = tagAutocompletePaths[filterKey];
    const term = query.trim();
    if (!path || !term) {
      return [];
    }

    const params = new URLSearchParams({ term });
    const url = `${this.site}autocomplete/${path}?${params.toString()}`;
    const page = await fetchPage(url);
    if (page.kind !== 'ok') {
      throw pageError(page, 'listing');
    }
    const body = page.html;

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Failed to parse AO3 filter suggestions');
    }

    if (
      !Array.isArray(parsed) ||
      !parsed.every(
        suggestion =>
          suggestion !== null &&
          typeof suggestion === 'object' &&
          !Array.isArray(suggestion),
      )
    ) {
      throw new Error('Unexpected AO3 filter suggestions response');
    }

    return parsed
      .map(
        (suggestion: { id?: string; name?: string }) =>
          suggestion.name || suggestion.id,
      )
      .filter((name): name is string => Boolean(name))
      .map(name => ({ label: name, value: name }));
  }

  filters = {
    sort: {
      value: 'hits',
      label: 'Sort by',
      options: [
        { label: 'Best Match', value: '_score' },
        { label: 'Hits', value: 'hits' },
        { label: 'Kudos', value: 'kudos' },
        { label: 'Comments', value: 'comments' },
        { label: 'Bookmarks', value: 'bookmarks' },
        { label: 'Word Count', value: 'word_count' },
        { label: 'Date Updated', value: 'revised_at' },
        { label: 'Date Posted', value: 'created_at' },
        { label: 'Author', value: 'authors_to_sort_on' },
        { label: 'Title', value: 'title_to_sort_on' },
      ],
      type: FilterTypes.Picker,
    },
    sortdir: {
      value: 'desc',
      label: 'Sort direction',
      options: [
        { label: 'Descending', value: 'desc' },
        { label: 'Ascending', value: 'asc' },
      ],
      type: FilterTypes.Picker,
    },
    ratings: {
      value: '',
      label: 'Ratings',
      options: [
        // A picker can only clear a choice through an option, and AO3's select
        // starts at "Any": without this entry a chosen rating is permanent.
        { label: 'Any rating', value: '' },
        { label: 'Not Rated', value: '9' },
        { label: 'General Audiences', value: '10' },
        { label: 'Teen And Up Audiences', value: '11' },
        { label: 'Mature', value: '12' },
        { label: 'Explicit', value: '13' },
      ],
      type: FilterTypes.Picker,
    },
    language: {
      value: 'en',
      label: 'Language',
      // Mirrors `select[name="work_search[language_id]"]` on /works/search.
      options: [
        { label: 'None', value: '' },
        { label: 'af Soomaali', value: 'so' },
        { label: 'Afrikaans', value: 'afr' },
        { label: '𒀝𒅗𒁺𒌑', value: 'akk' },
        { label: 'العربية', value: 'ar' },
        { label: 'American Sign Language', value: 'ase' },
        { label: '𓂋𓏺𓈖 𓆎𓅓𓏏𓊖', value: 'egy' },
        { label: 'Ἑλληνικὴ φωνή', value: 'grc' },
        { label: 'Anishinaabemowin', value: 'oji' },
        { label: 'ܐܪܡܝܐ | ארמיא', value: 'arc' },
        { label: 'հայերեն', value: 'hy' },
        { label: 'asturianu', value: 'ast' },
        { label: 'Aynu itak | アイヌ イタㇰ', value: 'ain' },
        { label: 'Azərbaycan dili | آذربایجان دیلی', value: 'azj' },
        { label: 'Bahasa Indonesia', value: 'id' },
        { label: 'Bahasa Malaysia', value: 'ms' },
        { label: 'Български', value: 'bg' },
        { label: 'বাংলা', value: 'bn' },
        { label: 'Basa Jawa', value: 'jv' },
        { label: 'ᮘᮞ ᮞᮥᮔ᮪ᮓ | Basa Sunda', value: 'sun' },
        { label: 'Башҡорт теле', value: 'ba' },
        { label: 'беларуская', value: 'be' },
        { label: 'Boarisch', value: 'bar' },
        { label: 'Bosanski', value: 'bos' },
        { label: 'Brezhoneg', value: 'br' },
        { label: 'British Sign Language', value: 'bfi' },
        { label: 'Буряад хэлэн | ᠪᠤᠷᠢᠶᠠᠳ ᠮᠣᠩᠭᠣᠯ ᠬᠡᠯᠡ', value: 'bua' },
        { label: 'Català', value: 'ca' },
        { label: 'Cebuano', value: 'ceb' },
        { label: 'Čeština', value: 'cs' },
        { label: 'Chinuk Wawa', value: 'chn' },
        { label: 'Чӑваш чӗлхи', value: 'chv' },
        { label: 'Creolese', value: 'gyn' },
        { label: 'Cymraeg', value: 'cy' },
        { label: 'Dansk', value: 'da' },
        { label: 'Deutsch', value: 'de' },
        { label: 'ދިވެހި,', value: 'div' },
        { label: 'eesti keel', value: 'et' },
        { label: 'Ελληνικά', value: 'el' },
        { label: '𒅴𒂠', value: 'sux' },
        { label: 'Eald Englisċ', value: 'ang' },
        { label: 'English', value: 'en' },
        { label: 'Español', value: 'es' },
        { label: 'Esperanto', value: 'eo' },
        { label: 'Euskara', value: 'eu' },
        { label: 'فارسی', value: 'fa' },
        { label: 'Filipino', value: 'fil' },
        { label: 'Finuʼ Chamorro', value: 'cha' },
        { label: 'Vlaams Nederlands', value: 'nld' },
        { label: 'Français', value: 'fr' },
        { label: 'Friisk', value: 'frr' },
        { label: 'Frysk', value: 'fry' },
        { label: 'Furlan', value: 'fur' },
        { label: 'Gaeilge', value: 'ga' },
        { label: 'Gàidhlig', value: 'gd' },
        { label: 'Galego', value: 'gl' },
        { label: '𐌲𐌿𐍄𐌹𐍃𐌺𐌰', value: 'got' },
        { label: '한국어', value: 'ko' },
        { label: 'Hausa | هَرْشَن هَوْسَ', value: 'hau' },
        { label: 'हिन्दी', value: 'hi' },
        { label: 'Hmoob dawb', value: 'mww' },
        { label: 'Hrvatski', value: 'hr' },
        { label: 'ʻŌlelo Hawaiʻi', value: 'haw' },
        { label: 'Interlingua', value: 'ia' },
        { label: 'isiZulu', value: 'zu' },
        { label: 'Íslenska', value: 'is' },
        { label: 'Italiano', value: 'it' },
        { label: 'עברית', value: 'he' },
        { label: 'Kalaallisut', value: 'kal' },
        { label: 'Хальмг Өөрдин келн', value: 'xal' },
        { label: 'Kanienʼkéha', value: 'moh' },
        { label: 'ಕನ್ನಡ', value: 'kan' },
        { label: 'ქართული', value: 'kat' },
        { label: 'Kernewek', value: 'cor' },
        { label: 'ភាសាខ្មែរ', value: 'khm' },
        { label: 'Khuzdul', value: 'qkz' },
        { label: 'Kiswahili', value: 'sw' },
        { label: 'kreyòl ayisyen', value: 'ht' },
        { label: 'Kurdî | کوردی', value: 'ku' },
        { label: 'Кыргызча', value: 'kir' },
        { label: 'Ladino / לאדינו', value: 'lad' },
        { label: 'Langue des signes québécoise', value: 'fcs' },
        { label: 'Latviešu valoda', value: 'lv' },
        { label: 'Lëtzebuergesch', value: 'lb' },
        { label: 'Lietuvių kalba', value: 'lt' },
        { label: 'Lingua latina', value: 'la' },
        { label: 'Magyar', value: 'hu' },
        { label: 'македонски', value: 'mk' },
        { label: 'മലയാളം', value: 'ml' },
        { label: 'Malti', value: 'mt' },
        { label: 'ᠮᠠᠨᠵᡠ ᡤᡳᠰᡠᠨ', value: 'mnc' },
        { label: "Mando'a", value: 'qmd' },
        { label: 'मराठी', value: 'mr' },
        { label: "Mi'kmaq", value: 'mic' },
        { label: 'Middel Englisch', value: 'enm' },
        { label: 'Mikisúkî', value: 'mik' },
        { label: 'Moob leeg', value: 'hnj' },
        { label: 'ᠮᠣᠩᠭᠣᠯ ᠪᠢᠴᠢᠭ᠌ | Монгол Кирилл үсэг', value: 'mon' },
        { label: 'မြန်မာဘာသာ', value: 'my' },
        { label: 'Lìʼfya leNaʼvi', value: 'qnv' },
        { label: 'Nāhuatl', value: 'nah' },
        { label: 'Nawat', value: 'ppl' },
        { label: 'Nederlands', value: 'nl' },
        { label: '日本語', value: 'ja' },
        { label: 'Norsk', value: 'no' },
        { label: 'Нохчийн мотт', value: 'ce' },
        { label: 'O’odham Ñiok', value: 'ood' },
        { label: 'لسان عثمانى', value: 'ota' },
        { label: 'پښتو', value: 'ps' },
        { label: 'Pennsilfaanisch Deitsch', value: 'pdc' },
        { label: 'Plattdüütsch', value: 'nds' },
        { label: 'Polski', value: 'pl' },
        { label: 'Português brasileiro', value: 'ptBR' },
        { label: 'Português europeu', value: 'ptPT' },
        { label: 'Pulaar', value: 'fuc' },
        { label: 'ਪੰਜਾਬੀ', value: 'pa' },
        { label: 'qazaqşa | қазақша', value: 'kaz' },
        { label: 'Quenya', value: 'qya' },
        { label: 'Română', value: 'ro' },
        { label: 'RRomani Ćhib', value: 'rom' },
        { label: 'Русский', value: 'ru' },
        { label: 'Sámi', value: 'smi' },
        { label: 'саха тыла', value: 'sah' },
        { label: 'Scots', value: 'sco' },
        { label: 'Shqip', value: 'sq' },
        { label: 'Sindarin', value: 'sjn' },
        { label: 'සිංහල', value: 'si' },
        { label: 'Slovenčina', value: 'sk' },
        { label: 'Slovenščina', value: 'slv' },
        { label: 'Slověnьskъ Językъ', value: 'sla' },
        { label: 'Sprēkō Þiudiskō', value: 'gem' },
        { label: 'Српски', value: 'sr' },
        { label: 'suomi', value: 'fi' },
        { label: 'Svenska', value: 'sv' },
        { label: 'தமிழ்', value: 'ta' },
        { label: 'te reo Māori', value: 'mri' },
        { label: 'తెలుగు', value: 'tel' },
        { label: 'ትግርኛ', value: 'tir' },
        { label: 'ไทย', value: 'th' },
        { label: 'Thermian', value: 'tqx' },
        { label: 'བོད་སྐད་', value: 'bod' },
        { label: 'Tiếng Việt', value: 'vi' },
        { label: 'ϯⲙⲉⲧⲣⲉⲙⲛ̀ⲭⲏⲙⲓ', value: 'cop' },
        { label: 'tlhIngan-Hol', value: 'tlh' },
        { label: 'Tok Pisin', value: 'tpi' },
        { label: 'toki pona', value: 'tok' },
        { label: 'Trinidadian Creole', value: 'trf' },
        { label: 'τσακώνικα', value: 'tsd' },
        { label: 'ᏣᎳᎩ ᎦᏬᏂᎯᏍᏗ', value: 'chr' },
        { label: 'Türkçe', value: 'tr' },
        { label: 'Українська', value: 'uk' },
        { label: 'Unangam Tunuu', value: 'ale' },
        { label: 'Uncategorized Constructed Languages', value: 'qlq' },
        { label: 'اُردُو', value: 'urd' },
        { label: 'ئۇيغۇر تىلى', value: 'uig' },
        { label: "O'zbekcha", value: 'uzb' },
        { label: 'Volapük', value: 'vol' },
        { label: 'Walon', value: 'wln' },
        { label: 'יידיש', value: 'yi' },
        { label: 'maayaʼ tʼàan', value: 'yua' },
        { label: 'къырымтатар тили | qırımtatar tili', value: 'crh' },
        { label: 'татар теле', value: 'tat' },
        { label: 'Эрзянь кель', value: 'myv' },
        { label: 'አማርኛ', value: 'amh' },
        { label: '中文-吴语', value: 'wuu' },
        { label: '中文-客家话', value: 'hak' },
        { label: '中文-广东话 粵語', value: 'yue' },
        { label: '中文-普通话 國語', value: 'zh' },
        { label: '中文-闽南话 臺語', value: 'nan' },
      ],
      type: FilterTypes.Picker,
    },
    completion: {
      value: '',
      label: 'Completion Status',
      options: [
        { label: 'All works', value: '' },
        { label: 'Complete works only', value: 'T' },
        { label: 'Works in progress only', value: 'F' },
      ],
      type: FilterTypes.Picker,
    },
    crossover: {
      value: '',
      label: 'Crossover Status',
      options: [
        { label: 'Include crossovers', value: '' },
        { label: 'Exclude crossovers', value: 'F' },
        { label: 'Only crossovers', value: 'T' },
      ],
      type: FilterTypes.Picker,
    },
    categories: {
      value: [],
      label: 'Categories',
      options: [
        { label: 'F/F', value: '116' },
        { label: 'F/M', value: '22' },
        { label: 'Gen', value: '21' },
        { label: 'M/M', value: '23' },
        { label: 'Multi', value: '2246' },
        { label: 'Other', value: '24' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
    warningsFilter: {
      value: [],
      label: 'Warnings',
      options: [
        { label: 'Creator Chose Not To Use Archive Warnings', value: '14' },
        { label: 'Graphic Depictions Of Violence', value: '17' },
        { label: 'Major Character Death', value: '18' },
        { label: 'No Archive Warnings Apply', value: '16' },
        { label: 'Rape/Non-Con', value: '19' },
        { label: 'Underage', value: '20' },
      ],
      type: FilterTypes.CheckboxGroup,
    },
    fandoms: {
      value: [],
      label: 'Fandoms',
      type: FilterTypes.MultiText,
      autocomplete: true,
    },
    characters: {
      value: [],
      label: 'Characters',
      type: FilterTypes.MultiText,
      autocomplete: true,
    },
    relationships: {
      value: [],
      label: 'Relationships',
      type: FilterTypes.MultiText,
      autocomplete: true,
    },
    additionalTags: {
      value: [],
      label: 'Additional Tags',
      type: FilterTypes.MultiText,
      autocomplete: true,
    },
    excludedTags: {
      value: [],
      label: 'Exclude Tags',
      type: FilterTypes.MultiText,
      autocomplete: true,
    },
    singlechap: {
      value: false,
      label: 'Single Chapter Stories',
      type: FilterTypes.Switch,
    },
    author: {
      value: '',
      label: 'Author/Artist',
      type: FilterTypes.TextInput,
    },
    dateFilter: {
      value: '',
      label: 'Enter single Number only Date',
      type: FilterTypes.TextInput,
    },
    dateIncrements: {
      value: 'days+ago',
      label: 'Must choose date type',
      options: [
        { label: 'Days', value: 'days+ago' },
        { label: 'Weeks', value: 'weeks+ago' },
        { label: 'Months', value: 'months+ago' },
        { label: 'Years', value: 'years+ago' },
      ],
      type: FilterTypes.Picker,
    },
    words: {
      value: '',
      label:
        'Word Count, exact number eg. 40 or  less than eg. <40 or greater than eg. >40 or range eg. 10-100',
      type: FilterTypes.TextInput,
    },
    hits: {
      value: '',
      label: 'Hits',
      type: FilterTypes.TextInput,
    },
    bookmarks: {
      value: '',
      label: 'Bookmarks',
      type: FilterTypes.TextInput,
    },
    comments: {
      value: '',
      label: 'Comments',
      type: FilterTypes.TextInput,
    },
    kudos: {
      value: '',
      label: 'Kudos',
      type: FilterTypes.TextInput,
    },
  } satisfies Filters;
}

export default new ArchiveOfOurOwn();
