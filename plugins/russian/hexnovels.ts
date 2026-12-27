import { load as parseHTML } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { Plugin } from '@/types/plugin';
import { NovelStatus } from '@libs/novelStatus';

type ChapterData = {
  id: string;
  title: string;
  number: number;
  volume: number;
  branchId: string;
  createdAt: string;
};

class HexNovels implements Plugin.PluginBase {
  id = 'hexnovels';
  name = 'HexNovels';
  icon = 'src/ru/hexnovels/icon.png';
  site = 'https://hexnovels.me';
  version = '1.1.1';

  // Paths are site-relative with a leading slash. Library entries saved by
  // 1.0.0 lack it, so accept both forms.
  private normalizePath(path: string): string {
    return '/' + path.replace(this.site, '').replace(/^\/+/, '');
  }

  resolveUrl = (path: string) => this.site + this.normalizePath(path);

  private async fetchHtml(url: string): Promise<string> {
    const res = await fetchApi(url);
    if (!res.ok) throw new Error(`Could not reach site (${res.status})`);
    // The app runtime truncates `res.text()` at the first NUL byte, and the
    // site's Next.js router payload embeds NUL-separated keys. Read the body
    // as raw bytes and decode UTF-8 manually so the chapter data survives.
    const bytes = new Uint8Array(await res.arrayBuffer());
    return this.decodeUtf8(bytes);
  }

  private decodeUtf8(bytes: Uint8Array): string {
    const parts: string[] = [];
    let codes: number[] = [];
    let i = 0;
    while (i < bytes.length) {
      const b = bytes[i];
      // NUL bytes only appear inside the serialized router state; dropping
      // them keeps the surrounding HTML and JSON intact.
      if (b === 0) {
        i++;
        continue;
      }
      if (b < 0x80) {
        codes.push(b);
        i++;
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
        const code =
          ((b & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f);
        const surrogate = code - 0x10000;
        codes.push(0xd800 + (surrogate >> 10), 0xdc00 + (surrogate & 0x3ff));
        i += 4;
      }
      if (codes.length >= 1024) {
        parts.push(String.fromCharCode.apply(undefined, codes));
        codes = [];
      }
    }
    if (codes.length) {
      parts.push(String.fromCharCode.apply(undefined, codes));
    }
    return parts.join('');
  }

  private parseNovels(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $('a[href^="/content/"]').each((_, el) => {
      const a = $(el);
      const path = a.attr('href');
      const name = a.find('p.line-clamp-2').text().trim();
      const cover = a.find('img').attr('src');
      if (!path || !name || !cover || path.split('/').length !== 3) return;
      if (seen.has(path)) return;
      seen.add(path);
      novels.push({ name, path, cover });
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
    const params = new URLSearchParams({
      page: String(pageNo - 1),
      sort: showLatestNovels ? 'latestChapterAt' : filters.sort.value,
      orderBy: showLatestNovels ? 'desc' : filters.orderBy.value,
    });
    for (const key of ['country', 'status', 'formats'] as const) {
      const values = filters[key].value;
      if (values.length) params.set(key, JSON.stringify(values));
    }
    // HexNovels uses a shared list of label IDs for genres and tags.
    for (const mode of ['include', 'exclude'] as const) {
      const ids = [
        ...(filters.genres.value[mode] || []),
        ...(filters.tags.value[mode] || []),
      ];
      if (ids.length) {
        params.set(
          mode === 'include' ? 'labelsInclude' : 'labelsExclude',
          JSON.stringify(ids),
        );
      }
    }
    if (filters.strictLabelEqual.value) params.set('strictLabelEqual', 'true');
    for (const key of [
      'yearMin',
      'yearMax',
      'chaptersCountMin',
      'chaptersCountMax',
      'averageRatingMin',
      'averageRatingMax',
    ] as const) {
      const value = filters[key].value.trim().replace(',', '.');
      if (/^\d+(?:\.\d+)?$/.test(value)) params.set(key, value);
    }
    return this.parseNovels(
      await this.fetchHtml(`${this.site}/content?${params.toString()}`),
    );
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams({
      search: searchTerm,
      page: (pageNo - 1).toString(),
    });
    return this.parseNovels(
      await this.fetchHtml(`${this.site}/content?${params.toString()}`),
    );
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const novelPath = this.normalizePath(path);
    const html = await this.fetchHtml(this.resolveUrl(novelPath));
    const $ = parseHTML(html);
    const slug = novelPath.split('/')[2];

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: $('h1').first().text().trim(),
      cover: $('meta[property="og:image"]').attr('content'),
      summary: $('meta[name="description"]').attr('content')?.trim(),
      genres: $('a[href^="/genres/"], a[href^="/tags/"]')
        .map((_, el) => $(el).text().trim())
        .get()
        .join(', '),
      author: $('span')
        .filter((_, el) => /^Авторы?:/.test($(el).text()))
        .next()
        .text()
        .trim(),
      status: NovelStatus.Unknown,
      chapters: [],
    };

    // Book data is embedded in the page's serialized router state
    const bookStart = html.indexOf(`slug:"${slug}",type:`);
    if (bookStart !== -1) {
      const status = html
        .substring(bookStart, bookStart + 4000)
        .match(/status:"(\w+)"/)?.[1];
      const rating = html
        .substring(bookStart)
        .match(/averageRating:([0-9.]+)/)?.[1];
      if (rating) novel.rating = Number(rating) / 2;
      novel.status =
        status === 'ONGOING'
          ? NovelStatus.Ongoing
          : status === 'DONE'
            ? NovelStatus.Completed
            : status === 'FROZEN'
              ? NovelStatus.OnHiatus
              : NovelStatus.Unknown;
    }

    // All chapters (for every translation branch) are embedded in the chapters page
    const chaptersHtml = await this.fetchHtml(
      `${this.resolveUrl(novelPath)}/chapters`,
    );
    // Match flat router records, keeping quoted titles intact even with braces.
    const records = /\{(?:[^{}"\\]|"(?:[^"\\]|\\.)*")*\}/g;
    const field = /([a-zA-Z]+):("(?:[^"\\]|\\.)*"|[0-9.]+)/g;
    const byId = new Map<string, ChapterData>();
    for (const [record] of Array.from(chaptersHtml.matchAll(records))) {
      if (!record.includes('branchId:')) continue;
      const fields: Record<string, string> = {};
      for (const [, key, value] of Array.from(record.matchAll(field))) {
        fields[key] = value;
      }
      const { id, title, number, volume, branchId, createdAt } = fields;
      if (!id || !title || !number || !volume || !branchId || !createdAt)
        continue;
      // Router strings use JavaScript hex escapes (e.g. \x3C for "<").
      // Preserve escaped backslashes so literal text like "\\x3C" stays intact.
      const jsonTitle = title.replace(
        /\\\\|\\x([\da-fA-F]{2})/g,
        (match, hex) => (hex ? '\\u00' + hex : match),
      );
      const chapterId = JSON.parse(id) as string;
      byId.set(chapterId, {
        id: chapterId,
        title: JSON.parse(jsonTitle),
        number: parseFloat(number),
        volume: parseInt(volume, 10),
        branchId: JSON.parse(branchId),
        createdAt: JSON.parse(createdAt),
      });
    }

    // Several translation branches can exist; use the one with the most chapters
    const branches = new Map<string, ChapterData[]>();
    for (const ch of Array.from(byId.values())) {
      const list = branches.get(ch.branchId) || [];
      list.push(ch);
      branches.set(ch.branchId, list);
    }
    const chapters = Array.from(branches.values()).sort(
      (a, b) => b.length - a.length,
    )[0];

    novel.chapters = (chapters || [])
      .sort((a, b) => a.volume - b.volume || a.number - b.number)
      .map((ch, i) => ({
        name: `Том ${ch.volume}. ${ch.title}`,
        path: `${novelPath}/${ch.id}`,
        releaseTime: ch.createdAt,
        chapterNumber: i + 1,
      }));

    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = parseHTML(await this.fetchHtml(this.resolveUrl(chapterPath)));
    const content = $('.typeset-content').first();
    if (!content.length) throw new Error('Chapter content not found');
    // Illustration-only chapters load their (encrypted) images client-side
    if (!content.text().trim() && !content.find('img').length) {
      return '<p>Эта глава содержит только иллюстрации. Сайт загружает и расшифровывает изображения на стороне клиента, поэтому LNReader не может их показать. Откройте главу через WebView, чтобы увидеть изображения.</p>';
    }
    return content.html() || '';
  }

  filters = {
    sort: {
      label: 'Сортировка',
      type: FilterTypes.Picker,
      value: 'viewsCount',
      options: [
        { label: 'Просмотры', value: 'viewsCount' },
        { label: 'Лайки', value: 'likesCount' },
        { label: 'Количество глав', value: 'chaptersCount' },
        { label: 'Закладки', value: 'bookmarksCount' },
        { label: 'Рейтинг', value: 'averageRating' },
        { label: 'Дата добавления', value: 'createdAt' },
        { label: 'Дата последней главы', value: 'latestChapterAt' },
      ],
    },
    orderBy: {
      label: 'Порядок',
      type: FilterTypes.Picker,
      value: 'desc',
      options: [
        { label: 'По убыванию', value: 'desc' },
        { label: 'По возрастанию', value: 'asc' },
      ],
    },
    country: {
      label: 'Страна',
      type: FilterTypes.CheckboxGroup,
      value: [],
      options: [
        { label: 'Япония', value: 'JAPAN' },
        { label: 'Китай', value: 'CHINA' },
        { label: 'Корея', value: 'KOREA' },
        { label: 'Россия', value: 'RUSSIA' },
        { label: 'Другая', value: 'OTHER' },
      ],
    },
    status: {
      label: 'Статус оригинала',
      type: FilterTypes.CheckboxGroup,
      value: [],
      options: [
        { label: 'Анонс', value: 'ANNOUNCE' },
        { label: 'Онгоинг', value: 'ONGOING' },
        { label: 'Завершён', value: 'DONE' },
        { label: 'Заморожен', value: 'FROZEN' },
      ],
    },
    formats: {
      label: 'Формат',
      type: FilterTypes.CheckboxGroup,
      value: [],
      options: [
        { label: 'Ранобэ', value: 'LIGHT' },
        { label: 'Веб-новелла', value: 'WEB' },
        { label: 'Ваншот', value: 'SINGLE' },
        { label: 'Сборник', value: 'COMPILATION' },
        { label: 'Додзинси', value: 'DOUJINSHI' },
        { label: 'Артбук', value: 'ARTBOOK' },
        { label: 'В цвете', value: 'COLORED' },
        { label: 'Вебтун', value: 'WEBTOON' },
        { label: 'Ёнкома', value: 'FOURTH_KOMA' },
      ],
    },
    genres: {
      label: 'Жанры',
      type: FilterTypes.ExcludableCheckboxGroup,
      value: { include: [], exclude: [] },
      options: [
        { label: 'Арт', value: '68115df4-34eb-4caf-a8d7-1ebb9369524f' },
        { label: 'Боевик', value: '34d5cae6-2032-463c-9e5f-04471a82b6de' },
        {
          label: 'Боевые искусства',
          value: '00f2e548-d068-485e-b894-e85690edca93',
        },
        { label: 'Детектив', value: '7306c932-2358-4b76-a7d7-c9e24b27abad' },
        { label: 'Дзёсэй', value: 'ed6f7754-fe54-4903-89b2-d66a83d6c5c6' },
        { label: 'Драма', value: 'c2a732f0-1ee9-4c6a-be16-86adb0dcfc3f' },
        { label: 'Игра', value: '028b558b-22dd-4da6-b711-490a6819b85e' },
        { label: 'Исекай', value: 'a1c23d50-1898-4dad-ba72-ab00bedab8f5' },
        { label: 'История', value: '001744a9-e6fd-44c3-bc9b-6f061603d45d' },
        { label: 'Киберпанк', value: '1315ce38-8228-461e-8864-87ed6df5c29e' },
        { label: 'Кодомо', value: '166658fc-6137-4bed-9aba-8c3e73d02d39' },
        { label: 'Комедия', value: '4b46ca01-3033-4a40-a1b9-44c2c76c565a' },
        { label: 'Махо-сёдзё', value: '662d64da-124a-4697-afd8-c5aaacd0b66c' },
        { label: 'Меха', value: '5908dc4b-a355-48bd-a0a2-976b768b314e' },
        { label: 'Мистика', value: 'd11bcfe3-c70d-495d-b4e0-e226f5f3ab33' },
        {
          label: 'Научная фантастика',
          value: '0b20f6d0-c94f-4386-af45-50b0424a9afd',
        },
        {
          label: 'Повседневность',
          value: '8d75883c-1035-4949-ac3f-f0efc065b06c',
        },
        {
          label: 'Постапокалиптика',
          value: '8028b2b1-cee4-4245-ac8a-f577b50f24ce',
        },
        { label: 'Приключения', value: '64b7a6b2-a73f-4a87-9441-9846f9a56c3f' },
        { label: 'Психология', value: '636a3e16-bcd0-4b38-b391-5a98e068afc0' },
        { label: 'Романтика', value: '84a7f746-b4cf-4084-a51e-4852a08f987e' },
        {
          label: 'Самурайский боевик',
          value: '5c20e299-4272-4c61-a315-b7ba8505b226',
        },
        {
          label: 'Сверхъестественное',
          value: 'c45fb1a5-ae12-4015-9309-d9cf3deb7ee5',
        },
        { label: 'Сэйнэн', value: '1be499cb-3370-40c4-ae98-8880deb8739c' },
        { label: 'Сёдзё', value: 'b8be60b5-9ce3-400a-aa64-04dfb0795c0f' },
        { label: 'Сёнэн', value: '31463804-e27a-4ca8-a95d-97bba67b636f' },
        { label: 'Трагедия', value: '304b7713-56ce-4ddc-8050-63d33cd70eb3' },
        { label: 'Триллер', value: 'c2bf2ed3-6da8-4918-b957-95f9265d9bac' },
        { label: 'Ужасы', value: '49d53565-bf12-43b2-b6d0-0b0928739a4e' },
        { label: 'Фантастика', value: 'e6901e36-6811-4f32-994a-5dd7215fdc9b' },
        { label: 'Фэнтези', value: '99e47bd7-e801-48e4-9751-2a0ee25845e8' },
        { label: 'Эротика', value: 'fe27c405-2da8-412d-a2c1-44c97ee67a4d' },
        { label: 'Этти', value: '1eb10cea-3d04-4767-958b-ec14bbd01754' },
      ],
    },
    tags: {
      label: 'Теги',
      type: FilterTypes.ExcludableCheckboxGroup,
      value: { include: [], exclude: [] },
      options: [
        { label: 'VR', value: 'cd54186b-d3c0-4981-8e4e-2557396d422a' },
        { label: 'Ёкаи', value: '912b6656-568d-4e27-a94b-cc5b2c10f7af' },
        { label: 'Айдолы', value: '183f55fc-687d-4dd1-bca6-b127904270cf' },
        { label: 'Амнезия', value: 'd0ce2c1f-21dc-4986-b9ef-00c3ebbf7fcd' },
        { label: 'Ангелы', value: '5f5772b2-ced7-4496-9228-a5d89b6e1459' },
        { label: 'Антигерой', value: 'ed45af8c-a928-4558-b454-91ba0078744c' },
        { label: 'Апокалипсис', value: 'aee2fffd-a088-46c2-9d5c-72635a315313' },
        {
          label: 'Аристократия',
          value: 'd497ecd9-fc98-435d-ad92-a7f3b331a344',
        },
        {
          label: 'Безответная любовь',
          value: '45d83287-a96a-496b-b651-a0cdbc22e42b',
        },
        { label: 'Боги', value: '20f0410e-bccc-4696-af4d-226aae6182b3' },
        { label: 'В прошлое', value: '88e88b51-928a-43b4-ab1d-ae0a8ce52309' },
        { label: 'Вампиры', value: '97dffc48-6c9f-4236-9b67-8f86c5bb5e17' },
        { label: 'Ведьмы', value: 'f7e2a671-26d7-4a85-8d80-4245f4203e75' },
        {
          label: 'Взрослая романтика',
          value: 'd3fd1dfd-a6ec-4754-b2ad-86b615a26661',
        },
        { label: 'Взросление', value: 'a5b5d289-e08f-4493-9e62-316def0fb6e9' },
        { label: 'Видеоигры', value: '5215e9fa-f48f-463e-a45f-7f7a9b07a8e7' },
        { label: 'Военные', value: '7192052e-b83e-436e-9361-dc7d25be6994' },
        { label: 'Война', value: '45516be8-b693-4bfc-851b-004b583f525f' },
        {
          label: 'Воспитание детей',
          value: '5a38a0e1-5269-42c8-9b0d-09ddb7847126',
        },
        { label: 'Врачи', value: '76c34b12-70b2-48dd-a67a-cf201856f70f' },
        { label: 'Второй шанс', value: '88375901-b992-49d0-9fbe-f1e9dc48365f' },
        { label: 'Выживание', value: '8e56a85a-2582-4fe0-82ae-bc95624b79c1' },
        { label: 'ГГ женщина', value: '6d96dd78-5543-4b11-85db-4060c86a402e' },
        { label: 'ГГ мужчина', value: '0bf5be28-b73c-4638-90ec-57c98f21afdc' },
        { label: 'Гарем', value: 'e387b177-d0bf-4e16-bccf-d86ac960065f' },
        {
          label: 'Герой не человек',
          value: 'fc8a3103-aa81-4dd5-a3ae-08c4a06bed96',
        },
        { label: 'Горничные', value: '970194ce-d6b4-487b-af61-503035ce03c1' },
        {
          label: 'Городское фэнтези',
          value: '2694aff6-8bb9-4478-98ac-439fb18507df',
        },
        { label: 'Гяру', value: 'e2823469-1792-42c3-8f3e-97d85aec094b' },
        {
          label: 'Девушки-монстры',
          value: '3fecad55-149f-4f53-acc1-ca168b8af300',
        },
        { label: 'Демоны', value: '52d7e654-d509-4154-98a8-f8552cd3712f' },
        {
          label: 'Директор компании',
          value: '7cb5718b-6b0d-47b6-8cac-5b0cc2e762f7',
        },
        { label: 'Драконы', value: '88cfe721-a70f-418f-b305-c506693da35e' },
        {
          label: 'Друзья детства',
          value: '1c9151c9-2061-49c0-b75a-83b57faad5cd',
        },
        { label: 'Животные', value: '81b17348-36ab-47a9-9686-810899d7d698' },
        {
          label: 'Запущённая любовь',
          value: '5faf6dbd-89f7-4399-824d-cdedc4c7815f',
        },
        { label: 'Злодейка', value: 'c75fca1d-b1a3-4951-83db-d5454c2a1b2c' },
        { label: 'Зомби', value: 'd225a093-70ab-4e3e-a44c-8dfc152d2a8b' },
        {
          label: 'Игра на выживание',
          value: '478f8d63-5a94-44b8-b9e5-95eed87c0f3b',
        },
        {
          label: 'Игровые элементы',
          value: '95b7fe82-b955-4ba8-9af9-56674d14ce5b',
        },
        { label: 'Измена', value: 'a8ab1656-ca4a-4524-8cc2-b930ad535516' },
        { label: 'Кемономими', value: '32a8b93a-b1e1-4bb9-94c1-78aa1bacb589' },
        {
          label: 'Королевская семья',
          value: 'a6cf2cda-3b57-423c-b7da-9b41ba7c8e3b',
        },
        {
          label: 'Король демонов',
          value: '5f2f1f96-6c3c-48f2-983d-0e2bd1d96fc9',
        },
        { label: 'Космос', value: 'fa99a02b-ac18-459a-9444-525aa7192101' },
        {
          label: 'Криминальный мир',
          value: 'a855f871-1a87-43b3-a07a-65fa9d225a91',
        },
        { label: 'Кулинария', value: 'd45d155c-d9e7-4f50-bfb7-191a9561b2c6' },
        { label: 'Культивация', value: '594b841f-34ea-43d3-ae93-b7deb5b3e39b' },
        {
          label: 'Любовный треугольник',
          value: '1a1a7d58-2f30-4b28-98af-12b1052af797',
        },
        {
          label: 'Магическая академия',
          value: 'c86bb2da-0a59-465d-af83-158fff92531c',
        },
        { label: 'Магия', value: 'c7fce62a-ae66-4e41-9f02-5087b730b181' },
        { label: 'Медицина', value: '3ae33ec6-e69a-46a3-be54-ebb755bd785d' },
        { label: 'Месть', value: '032755c6-deca-4b2c-a5a1-3689756a3510' },
        { label: 'Мифология', value: '889c6096-618d-498d-b85c-d36b82fecd57' },
        {
          label: 'Мрачная атмосфера',
          value: 'dc0ed2d2-31d2-4f23-baeb-a43203e7cf0d',
        },
        { label: 'Музыка', value: 'ba15d80e-9799-4952-adf3-7a9028e261a8' },
        { label: 'Мурим', value: 'a71fd046-87b7-46d8-b230-68c3a09ea2eb' },
        { label: 'Ниндзя', value: 'd57bcf04-8216-4387-8dad-b5762bcebf9d' },
        {
          label: 'Обратный гарем',
          value: '5c8e37df-50e3-4bb3-9e91-cd38a63ae4c6',
        },
        { label: 'Одержимость', value: 'd0176685-03e7-4dec-8111-df0721fa99a5' },
        {
          label: 'От дружбы к любви',
          value: '5753162f-a061-432e-98a4-c5829adb5b62',
        },
        {
          label: 'От ненависти к любви',
          value: '4081b2f4-5c2d-47ea-903f-66f1c8e9d4a2',
        },
        { label: 'Отаку', value: '204c00fb-3698-4e24-a98f-a86ae049fcff' },
        { label: 'Отомэ-игра', value: '2fc46ec1-9894-45fd-92a7-91267844b4df' },
        {
          label: 'Офисные работники',
          value: '501a4c4f-4292-4c84-8bb7-6c3cdaa57bf1',
        },
        { label: 'Охотники', value: 'b3896681-7125-40d5-8f7b-785f453a23b7' },
        {
          label: 'Переселение души',
          value: 'bcf51625-e465-4c49-aaf8-c326fddf8e24',
        },
        { label: 'Подземелья', value: '45b05fc9-303f-4d65-8c22-6edf934d1c39' },
        { label: 'Полиция', value: 'fec6facd-e307-45d6-9232-1220006f370e' },
        {
          label: 'Попадание в книгу',
          value: 'e3941c77-6d8c-4e3b-b8a0-95a65662c419',
        },
        {
          label: 'Постапокалипсис',
          value: 'c51ad3b6-ab1b-45b6-bf2b-899a587087b6',
        },
        {
          label: 'Преступления',
          value: 'ad86620a-fbba-454b-803c-7162dcca695d',
        },
        { label: 'Призраки', value: 'c26c83d7-5ff5-4b9e-96d1-5ed4643436c3' },
        { label: 'Пришельцы', value: '033d6838-bb82-462c-aafd-4123ead4e044' },
        {
          label: 'Разница в возрасте',
          value: '990c18b6-71a4-4781-a228-859a46d747e5',
        },
        {
          label: 'Реинкарнация',
          value: 'b6535092-5ff3-48f8-8b63-ba98e3461648',
        },
        { label: 'Роботы', value: '16302201-3ef0-4616-b139-d9a846ce0efe' },
        { label: 'Рыцари', value: '695eb4a0-4233-4c22-a111-bea767ad5aae' },
        { label: 'Самураи', value: 'd3eee950-9989-4730-a67b-a80a18f5e6e1' },
        { label: 'Семья', value: '79fe2bc8-7a39-4eff-8dcb-3afe93e22649' },
        {
          label: 'Сильная героиня',
          value: '49697a37-a187-4981-a05a-6192afb8304a',
        },
        {
          label: 'Сильнейший герой',
          value: '278a738a-3968-4e3b-b1c8-5417afb55cd1',
        },
        {
          label: 'Сильный герой',
          value: 'f9f72ee0-578e-402a-8682-980f2858ee33',
        },
        { label: 'Система', value: '1445cb4f-aac4-44f9-93a4-4366f12d9552' },
        { label: 'Спорт', value: '46b11758-8056-44d2-93e2-b515ee49df92' },
        { label: 'Суперсилы', value: 'c6bd8f32-fdce-441d-896d-a98fcaf3c730' },
        { label: 'Сянься', value: 'e1165bd9-8910-4ba7-bb54-6855bbda85aa' },
        {
          label: 'Тайная личность',
          value: 'bb62bede-a2c4-44ae-b5b1-b5d9de66e6dc',
        },
        { label: 'Травля', value: 'e767ace5-5c16-4134-bc9d-10f74e1ce777' },
        {
          label: 'Трагическое прошлое',
          value: 'a52d6a5c-231d-44e1-a444-64800fc7fc2e',
        },
        {
          label: 'Трогательное',
          value: '048c0824-89f4-4507-9a75-e8aac7ec6a29',
        },
        {
          label: 'Тёмное фэнтези',
          value: '27ecc49f-de8c-4792-b532-079bdc0f54ff',
        },
        { label: 'Убийцы', value: 'dc1cf0bb-e1f9-4f40-9e11-3f6f340ad0bf' },
        { label: 'Университет', value: 'e412ad8a-d7d5-419a-b371-f32f8c6572ed' },
        { label: 'Уся', value: '6b098b92-d2d8-441c-92d5-b641c72e3ee6' },
        { label: 'Хулиганы', value: '6b2edc1d-b332-4d45-8f57-396cf07dc4ec' },
        { label: 'Цундэрэ', value: '24a0cafe-06b5-48c6-95f9-da2493f1df14' },
        {
          label: 'Школьная жизнь',
          value: 'e96eb0a0-15c8-4330-9503-6569f28c452f',
        },
        { label: 'Экзорцизм', value: '9ac23a35-2632-485a-b61b-ec606ceae728' },
        { label: 'Экзорцисты', value: '45927f62-0211-4a28-ba65-d5c0aeaac1b6' },
        { label: 'Эльфы', value: '72149574-8f0b-47f7-9037-57ab66231d9c' },
        { label: 'Яндэрэ', value: '2a3ff1bb-3053-472e-9ea1-5fc131a6f050' },
      ],
    },
    strictLabelEqual: {
      label: 'Требовать все выбранные жанры и теги',
      type: FilterTypes.Switch,
      value: false,
    },
    yearMin: {
      label: 'Год выпуска от',
      type: FilterTypes.TextInput,
      value: '',
    },
    yearMax: {
      label: 'Год выпуска до',
      type: FilterTypes.TextInput,
      value: '',
    },
    chaptersCountMin: {
      label: 'Количество глав от',
      type: FilterTypes.TextInput,
      value: '',
    },
    chaptersCountMax: {
      label: 'Количество глав до',
      type: FilterTypes.TextInput,
      value: '',
    },
    averageRatingMin: {
      label: 'Рейтинг (0–10) от',
      type: FilterTypes.TextInput,
      value: '',
    },
    averageRatingMax: {
      label: 'Рейтинг (0–10) до',
      type: FilterTypes.TextInput,
      value: '',
    },
  } satisfies Filters;
}

export default new HexNovels();
