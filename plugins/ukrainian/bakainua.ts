import { load as parseHTML, CheerioAPI } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';
import { Filters, FilterTypes } from '@libs/filterInputs';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';

class BakaInUa implements Plugin.PluginBase {
  id = 'bakainua';
  name = 'BakaInUA';
  icon = 'src/uk/bakainua/icon.png';
  site = 'https://baka.in.ua';
  version = '3.2.0';

  // A path has a slash at its start or not: both are in the libraries.
  resolveUrl = (path: string) => `${this.site}/${path.replace(/^\/+/, '')}`;

  private async page(path: string): Promise<CheerioAPI> {
    const url = this.resolveUrl(path);
    const html = await checkResponse(await fetchApi(url)).text();
    assertNoChallenge(html, url);
    return parseHTML(html);
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    // Cloudflare checks this page when it has a query. After the reader opened
    // such a page in the WebView once, the app has the cookie for the others.
    const query: string[] = [];
    if (pageNo > 1) query.push(`page=${pageNo}`);
    if (showLatestNovels || filters?.only_new.value) query.push('only_new=1');
    if (filters?.longreads.value) query.push('longreads=1');
    if (filters?.finished.value) query.push('finished=1');
    if (filters?.genre.value) query.push(`genre=${filters.genre.value}`);
    const $ = await this.page(
      'fictions/alphabetical' + (query.length ? `?${query.join('&')}` : ''),
    );

    const novels: Plugin.NovelItem[] = [];
    $('article').each((_, elem) => {
      const link = $(elem).find('h2 a[href^="/fictions/"]');
      const path = link.attr('href')?.slice(1);
      if (!path) return;
      novels.push({
        name: link.text().trim(),
        path,
        cover: $(elem).find('img').attr('src'),
      });
    });
    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const $ = await this.page(novelPath);
    const title = $('#fiction-title');
    const author = $('a[rel="author"]').first().text().trim() || 'Невідомо';

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: title.text().trim(),
      author,
      artist: author,
      cover: $('meta[property="og:image"]').attr('content'),
      summary: $('#fiction-description').text().trim(),
      genres: $('ul[aria-label="Жанри"] a')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(', '),
      status: NovelStatus.Unknown,
    };

    const statusText = title.parent().prev().text();
    if (statusText.includes('Заверш')) {
      novel.status = NovelStatus.Completed;
    } else if (statusText.includes('Видаєт')) {
      novel.status = NovelStatus.Ongoing;
    } else if (statusText.includes('Покину')) {
      novel.status = NovelStatus.OnHiatus;
    }

    // The page has only the newest 20 chapters. Each section (a volume `v-2.0`
    // or a range `r-101-200`) has an address that gives all of its chapters.
    const sections = $('[data-section-key]')
      .map((_, el) => $(el).attr('data-section-key'))
      .get();
    const volumes = sections.filter(key => key.startsWith('v-'));
    const lists = await Promise.all(
      sections.map(key =>
        this.sectionChapters(novelPath, key, volumes.length > 1),
      ),
    );

    // The site shows the newest chapter first. A second translation of a
    // volume has its own section, so order by number, but only when no other
    // volume can use the same numbers.
    novel.chapters = lists.flat().reverse();
    if (volumes.length < 2) {
      novel.chapters.sort(
        (a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0),
      );
    }

    return novel;
  }

  private async sectionChapters(
    novelPath: string,
    key: string,
    showVolume: boolean,
  ) {
    const $ = await this.page(
      `${novelPath}/chapter_section?order=desc&section=${key}&offset=0&limit=all`,
    );
    const volume = key.match(/^v-(\d+(?:\.[1-9])?)/)?.[1];
    const prefix = showVolume && volume ? `Том ${volume} · ` : '';

    const chapters: Plugin.ChapterItem[] = [];
    $('li').each((_, elem) => {
      const link = $(elem).find('a[href^="/chapters/"]').first();
      const path = link.attr('href');
      if (!path) return;
      const number = link.parent().prev().text().trim();
      const date = $(elem)
        .text()
        .match(/(\d{2})\.(\d{2})\.(\d{4})/);
      chapters.push({
        name:
          prefix +
          (link.find('span').last().text().trim() || `Розділ ${number}`),
        path,
        chapterNumber: parseFloat(number.replace(',', '.')) || 0,
        releaseTime: date && `${date[3]}-${date[2]}-${date[1]}`,
        scanlator: $(elem).find('a[href^="/scanlators/"]').first().text(),
      });
    });
    return chapters;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.page(chapterPath);
    const content = $('#user-content');
    content.find('script, style, button, form, .ads').remove();
    if (!content.text().trim() && !content.find('img').length) {
      throw createPluginError(PluginError.EmptyContent);
    }
    return content.html() || '';
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];

    // The search box of the site: the best results, without the check that
    // Cloudflare has for a search in the list.
    const $ = await this.page(
      `search/suggestions?q=${encodeURIComponent(searchTerm)}`,
    );
    const novels: Plugin.NovelItem[] = [];
    $('a[data-result-type="fiction"]').each((_, elem) => {
      const path = $(elem).attr('href')?.slice(1);
      if (!path) return;
      novels.push({
        name: $(elem).find('p').first().text().trim(),
        path,
        cover: $(elem).find('img').attr('src'),
      });
    });
    return novels;
  }

  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Жанр',
      value: '',
      options: [
        { label: 'Всі жанри', value: '' },
        { label: 'BL', value: '19' },
        { label: 'GL', value: '20' },
        { label: 'Авторське', value: '32' },
        { label: 'Бойовик', value: '2' },
        { label: 'Вуся', value: '16' },
        { label: 'Гарем', value: '5' },
        { label: 'Детектив', value: '22' },
        { label: 'Драма', value: '12' },
        { label: 'Жахи', value: '10' },
        { label: 'Ісекай', value: '13' },
        { label: 'Історичне', value: '15' },
        { label: 'Комедія', value: '11' },
        { label: 'ЛГБТ', value: '3' },
        { label: 'Містика', value: '18' },
        { label: 'Омегаверс', value: '30' },
        { label: 'Повсякденність', value: '17' },
        { label: 'Пригоди', value: '7' },
        { label: 'Психологія', value: '28' },
        { label: 'Романтика', value: '1' },
        { label: 'Спорт', value: '9' },
        { label: 'Сюаньхвань', value: '27' },
        { label: 'Сянься', value: '26' },
        { label: 'Трагедія', value: '24' },
        { label: 'Трилер', value: '21' },
        { label: 'Фантастика', value: '8' },
        { label: 'Фанфік', value: '23' },
        { label: 'Фентезі', value: '4' },
        { label: 'Школа', value: '6' },
      ],
    },
    only_new: { type: FilterTypes.Switch, label: 'Новинки', value: false },
    longreads: { type: FilterTypes.Switch, label: 'Довгочити', value: false },
    finished: { type: FilterTypes.Switch, label: 'Завершене', value: false },
  } satisfies Filters;
}

export default new BakaInUa();
