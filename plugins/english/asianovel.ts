import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

/**
 * asianovel.net: a WordPress site (Fictioneer theme). Cloudflare answers
 * plain requests with a check but lets a browser through, so pages are read
 * in the app's hidden WebView when the app has one (`fetchViaWebview`) and
 * fetched directly otherwise. Lists: `stories/page/<n>/?orderby=<sort>`,
 * `genre/<slug>/page/<n>/` (genre pages cannot be sorted) and
 * `page/<n>/?s=<query>&post_type=fcn_story`. Paths: `story/<id>/` and
 * `chapter/<slug>/`.
 */
const WEBVIEW_TIMEOUT_MS = 45000;
const LIST_READY = 'article.fcv3-card .fcv3-card__title, .fcv3-listing__empty';
const NOVEL_READY = 'h1.story__identity-title';
const CHAPTER_READY = 'section#chapter-content p';

class AsianovelPlugin implements Plugin.PluginBase {
  id = 'asianovel';
  name = 'Asianovel';
  icon = 'src/en/asianovel/icon.png';
  site = 'https://www.asianovel.net/';
  version = '1.0.0';

  /**
   * The page at `url` once `ready` matches, read the way the app allows. An
   * empty answer that is not ok means there is no WebView to read it with
   * (outside the app), so the page is fetched directly instead.
   */
  private async page(url: string, ready: string): Promise<CheerioAPI> {
    const res =
      typeof fetchViaWebview === 'function'
        ? await fetchViaWebview(url, {
            waitForSelector: ready,
            timeoutMs: WEBVIEW_TIMEOUT_MS,
            settleMs: 300,
          })
        : undefined;
    if (res && (res.ok || res.html)) {
      assertNoChallenge(res.html, url, url);
      const $ = parseHTML(res.html);
      if (!$(ready).length) {
        throw createPluginError(PluginError.InvalidResponse, {
          message: `Asianovel did not show its page in time: ${url}`,
          url,
        });
      }
      return $;
    }
    const response = await fetchApi(url);
    checkResponse(response);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return parseHTML(html);
  }

  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const url = new URL(href, this.site);
    if (url.origin + '/' !== this.site) return undefined;
    return url.pathname.replace(/^\/+/, '');
  }

  private cards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $('article.fcv3-card').each((_, card) => {
      const link = $(card).find('a.fcv3-card__link').first();
      const path = this.toPath(link.attr('href'));
      if (!path || !path.startsWith('story/') || seen.has(path)) return;
      const name = (
        $(card).find('.fcv3-card__title').first().text() ||
        link.attr('aria-label') ||
        ''
      ).trim();
      if (!name) return;
      seen.add(path);
      novels.push({
        name,
        path,
        cover: $(card).find('img').first().attr('src') || undefined,
      });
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
    const genre = showLatestNovels ? '' : filters?.genre?.value || '';
    const sort = showLatestNovels ? 'updated' : filters?.sort?.value || 'likes';
    const pagePart = pageNo > 1 ? `page/${pageNo}/` : '';
    const url = genre
      ? `${this.site}genre/${genre}/${pagePart}`
      : `${this.site}stories/${pagePart}?orderby=${sort}`;
    return this.cards(await this.page(url, LIST_READY));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const pagePart = pageNo > 1 ? `page/${pageNo}/` : '';
    const query = encodeURIComponent(searchTerm.trim());
    return this.cards(
      await this.page(
        `${this.site}${pagePart}?s=${query}&post_type=fcn_story`,
        LIST_READY,
      ),
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const url = this.site + novelPath;
    const $ = await this.page(url, NOVEL_READY);
    const name = $('h1.story__identity-title').first().text().trim();
    if (!name) {
      throw createPluginError(PluginError.NovelNotFound, { url });
    }

    const statusClass = $('.story__status').attr('class') || '';
    const status = /_completed/.test(statusClass)
      ? NovelStatus.Completed
      : /_ongoing/.test(statusClass)
        ? NovelStatus.Ongoing
        : /_hiatus/.test(statusClass)
          ? NovelStatus.OnHiatus
          : /_cancel/.test(statusClass)
            ? NovelStatus.Cancelled
            : NovelStatus.Unknown;

    // The summary section also holds the site's related-posts block.
    $('section.story__summary .yarpp').remove();
    const summary = $('section.story__summary p')
      .toArray()
      .map(p => $(p).text().trim())
      .filter(Boolean)
      .join('\n\n');

    const genres = $('a[href*="/genre/"]')
      .toArray()
      .map(a => $(a).text().trim())
      .filter((g, i, all) => g && all.indexOf(g) === i);

    const chapters: Plugin.ChapterItem[] = [];
    $('li.chapter-group__list-item').each((_, li) => {
      const a = $(li).find('a.chapter-group__list-item-link').first();
      const path = this.toPath(a.attr('href'));
      // Some titles keep a Markdown heading mark ("### Chapter 1 ...").
      const chapterName = a
        .text()
        .trim()
        .replace(/^#+\s*/, '');
      if (!path || !path.startsWith('chapter/') || !chapterName) return;
      const seconds = Number($(li).find('time').attr('datetime'));
      chapters.push({
        name: chapterName,
        path,
        releaseTime:
          Number.isFinite(seconds) && seconds > 0
            ? new Date(seconds * 1000).toISOString()
            : undefined,
        chapterNumber: chapters.length + 1,
      });
    });

    return {
      path: novelPath,
      name,
      cover:
        $('img.story__thumbnail-image').attr('src') ||
        $('img.wp-post-image').first().attr('src') ||
        undefined,
      author: $('.story__identity-meta a.author').first().text().trim(),
      summary,
      genres: genres.join(', '),
      status,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.site + chapterPath;
    const $ = await this.page(url, CHAPTER_READY);
    const box = $('section#chapter-content').first();
    if (!box.length) {
      throw createPluginError(PluginError.ChapterNotFound, { url });
    }
    // Affiliate cards (`.asku-slot`) sit between paragraphs, hidden on the page.
    box
      .find('script, style, noscript, iframe, button, form, aside, [hidden]')
      .remove();
    box.find('[class*="asku-"], [data-asku-slot]').remove();
    const content = box.find('div.chapter-formatting').first();
    const html = (content.length ? content : box).html() || '';
    if (!parseHTML(html).text().trim()) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return html;
  }

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort (not with a genre)',
      value: 'likes',
      options: [
        { label: 'Most liked', value: 'likes' },
        { label: 'Recently updated', value: 'updated' },
        { label: 'Newest', value: 'newest' },
        { label: 'Title A-Z', value: 'title' },
      ],
    },
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Action', value: 'action' },
        { label: 'Adult', value: 'adult' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'BL', value: 'boylove' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Drama', value: 'drama' },
        { label: 'Ecchi', value: 'ecchi' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'GL', value: 'girllove' },
        { label: 'Harem', value: 'harem' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Josei', value: 'josei' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Mature', value: 'mature' },
        { label: 'Mecha', value: 'mecha' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Post-Editing', value: 'post-editing' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Romance', value: 'romance' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Seinen', value: 'seinen' },
        { label: 'Shoujo Ai', value: 'shoujo-ai' },
        { label: 'Shounen', value: 'shounen' },
        { label: 'Shounen Ai', value: 'shounen-ai' },
        { label: 'Slice of Life', value: 'slice-of-life' },
        { label: 'Smut', value: 'smut' },
        { label: 'Sports', value: 'sports' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Tragedy', value: 'tragedy' },
        { label: 'Wuxia', value: 'wuxia' },
        { label: 'Xianxia', value: 'xianxia' },
        { label: 'Xuanhuan', value: 'xuanhuan' },
        { label: 'Yaoi', value: 'yaoi' },
        { label: 'Yuri', value: 'yuri' },
      ],
    },
  } satisfies Filters;
}

export default new AsianovelPlugin();
