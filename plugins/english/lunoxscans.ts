import { fetchApi } from '@libs/fetch';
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
 * lunoxscans.com runs the Madara theme, but lists chapters in its own
 * `a.lunox-chapter-item` list instead of Madara's, so the madara template
 * finds none. Paid chapters there link to `#` and are left out. Paths are the
 * site's own: `series/<slug>/` and `series/<slug>/chapter-<n>/`.
 */
const GENRES = [
  'Action',
  'Adult',
  'Adventure',
  'Chaebol',
  'Comedy',
  'Drama',
  'Fantasy',
  'Genius',
  'Growth',
  'Harem',
  'Historical',
  'Horror',
  'Isekai',
  'Josei',
  'Magic',
  'Martial Arts',
  'Mature',
  'Mecha',
  'Modern',
  'Mystery',
  'Possession',
  'Progression',
  'Psychological',
  'Regression',
  'Reincarnation',
  'Revenge',
  'Romance',
  'Royalty',
  'School Life',
  'Sci-fi',
  'Seinen',
  'Shoujo',
  'Shounen',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Tragedy',
  'Warrior',
  'Wuxia',
];

const slugOf = (label: string) => label.toLowerCase().replace(/\s+/g, '-');

class LunoxScansPlugin implements Plugin.PluginBase {
  id = 'lunoxscans';
  name = 'Lunox Scans';
  icon = 'src/en/lunoxscans/icon.png';
  site = 'https://lunoxscans.com/';
  version = '1.0.0';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: '',
      options: [
        { label: 'Default', value: '' },
        { label: 'Latest update', value: 'latest' },
        { label: 'Newest', value: 'new-manga' },
        { label: 'Most views', value: 'views' },
        { label: 'Trending', value: 'trending' },
        { label: 'Rating', value: 'rating' },
        { label: 'A-Z', value: 'alphabet' },
      ],
    },
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
      options: [
        { label: 'All', value: '' },
        ...GENRES.map(label => ({ label, value: slugOf(label) })),
      ],
    },
  } satisfies Filters;

  private async page(url: string): Promise<CheerioAPI> {
    const response = await fetchApi(url);
    checkResponse(response);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return parseHTML(html);
  }

  private toPath(href: string | undefined): string | undefined {
    if (!href || !href.startsWith(this.site)) return undefined;
    return href.slice(this.site.length);
  }

  private novelsFrom($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('div.page-item-detail, div.c-tabs-item__content').each((_, el) => {
      const link = $(el).find('h3 a, .post-title a').first();
      const path = this.toPath(link.attr('href'));
      const name = link.text().trim();
      if (!path || !name) return;
      const img = $(el).find('img').first();
      novels.push({
        name,
        path,
        cover:
          img.attr('data-src') || img.attr('src') || img.attr('data-lazy-src'),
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
    const genre = filters?.genre?.value || '';
    const sort = showLatestNovels ? 'latest' : filters?.sort?.value || '';
    const base = genre ? `series-genre/${genre}/` : 'all-series/';
    const query = sort ? `?m_orderby=${sort}` : '';
    return this.novelsFrom(
      await this.page(`${this.site}${base}page/${pageNo}/${query}`),
    );
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const term = encodeURIComponent(searchTerm.trim());
    return this.novelsFrom(
      await this.page(
        `${this.site}page/${pageNo}/?s=${term}&post_type=wp-manga`,
      ),
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const $ = await this.page(this.site + novelPath);

    const field = (heading: string) =>
      $('.post-content_item')
        .filter(
          (_, el) =>
            $(el).find('.summary-heading').text().trim().toLowerCase() ===
            heading,
        )
        .find('.summary-content')
        .text()
        .trim();

    const status = field('status').toLowerCase();
    const summary = $('.summary__content').first();
    summary.find('script, style, .breadcrumb_nu').remove();
    // Paragraphs: the title line, then the synopsis in a nested block.
    const summaryText = summary
      .find('p')
      .map((_, p) =>
        $(p)
          .text()
          .replace(/\u00a0/g, ' ')
          .trim(),
      )
      .get()
      .filter(Boolean)
      .join('\n\n');

    const chapters: Plugin.ChapterItem[] = [];
    $('a.lunox-chapter-item').each((_, el) => {
      const path = this.toPath($(el).attr('href'));
      if (!path) return;
      chapters.push({
        name: ($(el).attr('data-name') || $(el).text()).trim(),
        path,
      });
    });
    chapters.reverse();
    chapters.forEach((chapter, i) => (chapter.chapterNumber = i + 1));

    const img = $('.summary_image img').first();
    return {
      path: novelPath,
      name: $('.post-title h1, h1').first().text().trim(),
      cover: img.attr('data-src') || img.attr('src'),
      author: $('.author-content a')
        .map((_, a) => $(a).text().trim())
        .get()
        .join(', '),
      genres: $('.genres-content a')
        .map((_, a) => $(a).text().trim())
        .get()
        .join(', '),
      status: status.includes('ongoing')
        ? NovelStatus.Ongoing
        : status.includes('complete')
          ? NovelStatus.Completed
          : status.includes('hiatus')
            ? NovelStatus.OnHiatus
            : NovelStatus.Unknown,
      summary: summaryText,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.page(this.site + chapterPath);
    const body = $('.reading-content .text-left').first();
    body.find('script, style, ins, iframe, noscript').remove();
    const html = body.html()?.trim();
    if (!html || (!body.text().trim() && !body.find('img').length)) {
      throw createPluginError(PluginError.EmptyContent, {
        url: this.site + chapterPath,
      });
    }
    return html;
  }
}

export default new LunoxScansPlugin();
