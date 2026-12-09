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
 * nobadnovel.com is a server-rendered Astro site. A novel page carries the
 * whole chapter list, grouped by volume. Paths: `series/<slug>` and
 * `series/<slug>/<chapter slug>`.
 */
class NoBadNovelPlugin implements Plugin.PluginBase {
  id = 'nobadnovel';
  name = 'NoBadNovel';
  icon = 'src/en/nobadnovel/icon.png';
  site = 'https://www.nobadnovel.com/';
  version = '1.0.0';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'popularity',
      options: [
        { label: 'Popular', value: 'popularity' },
        { label: 'Recently updated', value: 'updatedAt' },
        { label: 'Newest', value: 'createdAt' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'OnGoing' },
        { label: 'Completed', value: 'Completed' },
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
    if (!href) return undefined;
    const url = new URL(href, this.site);
    if (url.origin + '/' !== this.site) return undefined;
    return url.pathname.replace(/^\/+/, '');
  }

  private novelsFrom($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('.grid > div').each((_, card) => {
      const link = $(card).find('h4 a').first();
      const path = this.toPath(link.attr('href'));
      const name = link.text().trim();
      if (!path || !name || !path.startsWith('series/')) return;
      novels.push({ name, path, cover: $(card).find('img').attr('src') });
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
    const params = new URLSearchParams();
    params.set(
      'sort',
      showLatestNovels ? 'updatedAt' : filters?.sort?.value || 'popularity',
    );
    if (filters?.status?.value) params.set('status', filters.status.value);
    return this.novelsFrom(
      await this.page(`${this.site}series/page/${pageNo}?${params}`),
    );
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const keyword = encodeURIComponent(searchTerm.trim());
    return this.novelsFrom(
      await this.page(`${this.site}series/page/${pageNo}?keyword=${keyword}`),
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const $ = await this.page(this.site + novelPath);
    const heading = $('h1').first();
    const status = heading.nextAll('.badge').first().text().toLowerCase();

    const intro = $('#intro .content').first();
    intro.find('br').replaceWith('\n');

    const chapters: Plugin.ChapterItem[] = [];
    $('#chapter-list ol.chapter-list a[href]').each((_, a) => {
      const path = this.toPath($(a).attr('href'));
      const name = $(a).text().trim();
      if (!path || !name) return;
      chapters.push({ name, path, chapterNumber: chapters.length + 1 });
    });

    return {
      path: novelPath,
      name: heading.text().trim(),
      cover: $('img.object-cover').first().attr('src'),
      author: $('a[href*="author="]').first().text().replace(/"/g, '').trim(),
      genres: $('a[href*="genre"], a[href*="tag="]')
        .map((_, a) => $(a).text().trim())
        .get()
        .filter(Boolean)
        .join(', '),
      status: status.includes('ongoing')
        ? NovelStatus.Ongoing
        : status.includes('complete')
          ? NovelStatus.Completed
          : NovelStatus.Unknown,
      summary: intro.text().trim(),
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.page(this.site + chapterPath);
    const body = $('h1').first().nextAll('div.text-base').first();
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

export default new NoBadNovelPlugin();
