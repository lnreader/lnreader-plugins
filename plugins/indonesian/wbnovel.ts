import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { sanitizeContent } from '@libs/sanitize';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { Plugin } from '@/types/plugin';
import { Cheerio, CheerioAPI, load as parseHTML } from 'cheerio';
import { AnyNode, Element } from 'domhandler';
import { NovelStatus } from '@libs/novelStatus';
import dayjs from 'dayjs';
import {
  PluginError,
  assertNoChallenge,
  checkResponse,
  createPluginError,
  isChallengeHtml,
  type PluginErrorCode,
} from '@libs/pluginError';

const SECOND_REGEX = /detik|second/i;
const MINUTE_REGEX = /menit|min|minute/i;
const HOUR_REGEX = /jam|hour/i;
const DAY_REGEX = /hari|day/i;
const WEEK_REGEX = /minggu|week/i;
const MONTH_REGEX = /bulan|month/i;
const YEAR_REGEX = /tahun|year/i;

// Cloudflare treats the app's default WebView UA more harshly than a
// regular Chrome Android UA, so the hidden WebView presents the latter.
const WEBVIEW_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

class WBNovelPlugin implements Plugin.PluginBase {
  id = 'wbnovel';
  name = 'WBNovel';
  icon = 'src/id/wbnovel/icon.png?v=4';
  site = 'https://wbnovel.com/';
  version = '2.6.0';

  private dateCache = new Map<string, string>();

  private async getCheerio(
    url: string,
    options?: { search?: boolean; notFoundCode?: PluginErrorCode },
  ): Promise<CheerioAPI> {
    try {
      const res = await fetchApi(url);
      const text = await res.text();
      assertNoChallenge(text, url, res.url);
      checkResponse(res, options);
      return parseHTML(text);
    } catch (error) {
      const code = (error as { code?: PluginErrorCode }).code;
      if (code === PluginError.Captcha || code === PluginError.Cloudflare) {
        const html = await this.fetchViaWebview(url);
        if (html) {
          assertNoChallenge(html, url, url);
          return parseHTML(html);
        }
      }
      throw error;
    }
  }

  /**
   * The hidden WebView never completes an interactive challenge on its own;
   * once the user passes it once, the app shares those cookies with fetchApi.
   */
  private async fetchViaWebview(url: string): Promise<string | undefined> {
    try {
      const result = await fetchViaWebview(url, {
        waitForSelector:
          '.page-item-detail, .post-title, .wp-manga-chapter, .text-left, .entry-content',
        timeoutMs: 45000,
        settleMs: 2500,
        userAgent: WEBVIEW_USER_AGENT,
      });
      if (result.html && !isChallengeHtml(result.html)) return result.html;
      return undefined;
    } catch {
      return undefined;
    }
  }

  private extractCover(image: Cheerio<AnyNode>): string | undefined {
    const candidates = [
      image.attr('data-lazy-src'),
      image.attr('data-src'),
      image.attr('data-cfsrc'),
      image.attr('data-srcset')?.split(' ')[0],
      image.attr('data-lazy-srcset')?.split(' ')[0],
      image.attr('srcset')?.split(' ')[0],
      image.attr('src'),
    ];

    for (const candidate of candidates) {
      if (candidate && !candidate.includes('dflazy')) {
        return candidate;
      }
    }

    return undefined;
  }

  private parseNovels($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];

    $('.manga-title-badges').remove();

    $('.page-item-detail, .c-tabs-item__content').each((_, element) => {
      const $el = $(element);
      const $title = $el.find('.post-title');
      const novelName = $title.text().trim();
      const novelUrl = $title.find('a').attr('href') || '';
      if (!novelName || !novelUrl) return;

      novels.push({
        name: novelName,
        cover: this.extractCover($el.find('img')),
        path: novelUrl.replace(/https?:\/\/.*?\//, ''),
      });
    });

    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const baseUrl = this.site.replace(/\/+$/, '');
    let url = `${baseUrl}/page/${pageNo}/?s=&post_type=wp-manga`;
    const activeFilters = filters ?? this.filters;
    if (showLatestNovels) url += '&m_orderby=latest';

    for (const [key, filter] of Object.entries(activeFilters)) {
      if (Array.isArray(filter.value)) {
        for (const value of filter.value) {
          if (value) url += `&${key}=${encodeURIComponent(value)}`;
        }
      } else if (filter.value) {
        url += `&${key}=${encodeURIComponent(String(filter.value))}`;
      }
    }

    const $ = await this.getCheerio(url, { search: pageNo !== 1 });
    return this.parseNovels($);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const baseUrl = this.site.replace(/\/+$/, '');
    const cleanPath = novelPath.replace(/^\/+/, '');
    const novelUrl = novelPath.startsWith('http')
      ? novelPath
      : `${baseUrl}/${cleanPath}`;

    let $ = await this.getCheerio(novelUrl, {
      notFoundCode: PluginError.NovelNotFound,
    });

    $('.manga-title-badges, #manga-title span').remove();
    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name:
        $('.post-title h1').text().trim() ||
        $('#manga-title h1').text().trim() ||
        $('.manga-title').text().trim() ||
        'Untitled',
      cover: this.extractCover($('.summary_image > a > img')),
    };

    $('.post-content_item, .post-content').each((_, el) => {
      const detailName = $(el).find('h5').text().trim();
      const detail = $(el).find('.summary-content').length
        ? $(el).find('.summary-content')
        : $(el).find('.summary_content');

      switch (detailName) {
        case 'Genre(s)':
        case 'Genre':
        case 'Tags(s)':
        case 'Tag(s)':
        case 'Tags':
        case 'Kategori': {
          const parsed = detail
            .find('a')
            .map((__, a) => $(a).text().trim())
            .get()
            .filter(Boolean)
            .join(', ');
          if (parsed) {
            novel.genres = novel.genres ? `${novel.genres}, ${parsed}` : parsed;
          }
          break;
        }
        case 'Author(s)':
        case 'Author':
          novel.author = detail.text().trim();
          break;
        case 'Translator(s)':
        case 'Translator':
        case 'Translators':
          if (!novel.author) novel.author = detail.text().trim();
          break;
        case 'Status':
        case 'Novel': {
          const statusText = detail.text().trim().toLowerCase();
          novel.status =
            statusText.includes('ongoing') || statusText.includes('on going')
              ? NovelStatus.Ongoing
              : statusText.includes('completed') || statusText.includes('tamat')
                ? NovelStatus.Completed
                : statusText.includes('hiatus') ||
                    statusText.includes('on hold')
                  ? NovelStatus.OnHiatus
                  : statusText.includes('canceled')
                    ? NovelStatus.Cancelled
                    : NovelStatus.Unknown;
          break;
        }
        case 'Artist(s)':
          novel.artist = detail.text().trim();
          break;
      }
    });

    if (!novel.genres) novel.genres = $('.genres-content').text().trim();
    if (!novel.author) novel.author = $('.manga-author a').text().trim();
    if (!novel.author) novel.author = $('.manga-authors').text().trim();
    if (!novel.rating) {
      const r = parseFloat($('.post-rating span').text().trim());
      if (Number.isFinite(r) && r > 0) novel.rating = r;
    }

    $('div.summary__content .code-block, script, noscript').remove();
    novel.summary =
      $('div.summary__content').text().trim() ||
      $('#tab-manga-about').text().trim() ||
      $('.manga-summary p')
        .map((_, el) => $(el).text())
        .get()
        .join('\n\n')
        .trim();

    const novelId =
      $('.rating-post-id').attr('value') ||
      $('#manga-chapters-holder').attr('data-id') ||
      '';

    let chapterHtml = '';
    if (novelId) {
      const formData = new FormData();
      formData.append('action', 'manga_get_chapters');
      formData.append('manga', novelId);
      chapterHtml = await fetchApi(`${baseUrl}/wp-admin/admin-ajax.php`, {
        method: 'POST',
        body: formData,
      })
        .then(res => res.text())
        .catch(() => '');
    }

    if (!chapterHtml || chapterHtml === '0') {
      chapterHtml = await fetchApi(
        `${novelUrl.replace(/\/+$/, '')}/ajax/chapters/`,
        {
          method: 'POST',
          headers: { Referer: novelUrl },
        },
      )
        .then(res => res.text())
        .catch(() => '');
    }

    if (chapterHtml && chapterHtml !== '0') {
      $ = parseHTML(chapterHtml);
    }

    const parseChapterEl = (element: AnyNode): Plugin.ChapterItem | null => {
      const $el = $(element);
      const $a = $el.find('a');
      const chapterUrl = $a.attr('href') || '';
      if (!chapterUrl || chapterUrl === '#') return null;

      const elementClass = (element as Element).attribs?.class || '';
      const locked = elementClass.includes('premium-block');
      let chapterName = $a.text().trim();
      if (locked) {
        chapterName = '🔒 ' + chapterName;
      }

      const rawDate = $el.find('span.chapter-release-date').text().trim();
      const releaseDate = rawDate ? this.parseDate(rawDate) : null;

      return {
        name: chapterName,
        path: chapterUrl.replace(/https?:\/\/.*?\//, ''),
        releaseTime: releaseDate || null,
      };
    };

    const chapters: Plugin.ChapterItem[] = [];
    const volumeElements = $('li.parent.has-child');
    if (volumeElements.length > 0) {
      volumeElements.each((_, volEl) => {
        const volChapters: Plugin.ChapterItem[] = [];
        $(volEl)
          .find('.wp-manga-chapter')
          .each((__, element) => {
            const chap = parseChapterEl(element);
            if (chap) volChapters.push(chap);
          });
        chapters.push(...volChapters.reverse());
      });

      const outsideChapters: Plugin.ChapterItem[] = [];
      $('.wp-manga-chapter').each((_, element) => {
        if (!$(element).parents('li.parent.has-child').length) {
          const chap = parseChapterEl(element);
          if (chap) outsideChapters.push(chap);
        }
      });
      if (outsideChapters.length > 0) {
        chapters.push(...outsideChapters.reverse());
      }
    } else {
      const flatChapters: Plugin.ChapterItem[] = [];
      $('.wp-manga-chapter').each((_, element) => {
        const chap = parseChapterEl(element);
        if (chap) flatChapters.push(chap);
      });
      chapters.push(...flatChapters.reverse());
    }

    chapters.forEach((chapter, index) => {
      chapter.chapterNumber = index + 1;
    });

    novel.chapters = chapters;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const baseUrl = this.site.replace(/\/+$/, '');
    const cleanPath = chapterPath.replace(/^\/+/, '');
    const url = `${baseUrl}/${cleanPath}`;
    const $ = await this.getCheerio(url, {
      notFoundCode: PluginError.ChapterNotFound,
    });

    let content = $('.text-left');
    if (!content.length) content = $('.text-right');
    if (!content.length) content = $('.entry-content');
    if (!content.length) {
      content = $('.c-blog-post > div > div:nth-child(2)');
    }

    const html = sanitizeContent($, content, {
      baseUrl: url,
      remove: '.code-block, .ads',
    });
    if (!html) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return html;
  }

  async searchNovels(
    searchTerm: string,
    pageNo = 1,
  ): Promise<Plugin.NovelItem[]> {
    const baseUrl = this.site.replace(/\/+$/, '');
    const url = `${baseUrl}/page/${pageNo}/?s=${encodeURIComponent(searchTerm)}&post_type=wp-manga`;
    const $ = await this.getCheerio(url, { search: true });
    return this.parseNovels($);
  }

  private parseDate(date: string): string {
    const cached = this.dateCache.get(date);
    if (cached !== undefined) return cached;
    if (this.dateCache.size > 2000) this.dateCache.clear();

    const dayJSDate = dayjs();
    const timeAgo = date.match(/\d+/)?.[0] || '';
    const timeAgoInt = parseInt(timeAgo, 10);

    if (!timeAgo) {
      this.dateCache.set(date, '');
      return '';
    }

    let result: string;
    if (SECOND_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'second').format('YYYY-MM-DD');
    } else if (MINUTE_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'minute').format('YYYY-MM-DD');
    } else if (HOUR_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'hour').format('YYYY-MM-DD');
    } else if (DAY_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'day').format('YYYY-MM-DD');
    } else if (WEEK_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'week').format('YYYY-MM-DD');
    } else if (MONTH_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'month').format('YYYY-MM-DD');
    } else if (YEAR_REGEX.test(date)) {
      result = dayJSDate.subtract(timeAgoInt, 'year').format('YYYY-MM-DD');
    } else {
      const parsed = dayjs(date);
      result = parsed.isValid() ? parsed.format('YYYY-MM-DD') : '';
    }

    this.dateCache.set(date, result);
    return result;
  }

  filters = {
    'genre[]': {
      type: FilterTypes.CheckboxGroup,
      label: 'Genre',
      value: [],
      options: [
        { label: 'Action', value: 'action' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Alchemy', value: 'alchemy' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Crafting', value: 'crafting' },
        { label: 'Cultivation', value: 'cultivation' },
        { label: 'Drama', value: 'drama' },
        { label: 'Dungeon Crawling', value: 'dungeon-crawling' },
        { label: 'Eci', value: 'eci' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Game', value: 'game' },
        { label: 'Harem', value: 'harem' },
        { label: 'Horror', value: 'horror' },
        { label: 'Josei', value: 'josei' },
        { label: 'Kingdom Building', value: 'kingdom-building' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Modern Setting', value: 'modern-setting' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Pets', value: 'pets' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Reincarnator', value: 'reincarnator' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Transmigration', value: 'transmigration' },
        { label: 'Virtual Reality', value: 'virtual-reality' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
      ],
    },
    op: {
      type: FilterTypes.Switch,
      label: 'Having all selected genres',
      value: false,
    },
    author: {
      type: FilterTypes.TextInput,
      label: 'Author',
      value: '',
    },
    artist: {
      type: FilterTypes.TextInput,
      label: 'Artist',
      value: '',
    },
    release: {
      type: FilterTypes.TextInput,
      label: 'Year of Released',
      value: '',
    },
    adult: {
      type: FilterTypes.Picker,
      label: 'Adult content',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'None adult content', value: '0' },
        { label: 'Only adult content', value: '1' },
      ],
    },
    'status[]': {
      type: FilterTypes.CheckboxGroup,
      label: 'Status',
      value: [],
      options: [
        { label: 'Completed', value: 'end' },
        { label: 'Ongoing', value: 'on-going' },
        { label: 'Canceled', value: 'canceled' },
        { label: 'On Hold', value: 'on-hold' },
      ],
    },
    m_orderby: {
      type: FilterTypes.Picker,
      label: 'Order by',
      value: '',
      options: [
        { label: 'Relevance', value: '' },
        { label: 'Latest', value: 'latest' },
        { label: 'A-Z', value: 'alphabet' },
        { label: 'Rating', value: 'rating' },
        { label: 'Trending', value: 'trending' },
        { label: 'Most Views', value: 'views' },
        { label: 'New', value: 'new-manga' },
      ],
    },
  } satisfies Filters;
}

export default new WBNovelPlugin();
