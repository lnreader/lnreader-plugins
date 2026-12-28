import { CheerioAPI, load } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@libs/types';

const BASE_URL = 'https://truyen.moe';

class MoeTruyenPlugin implements Plugin.PluginBase {
  id = 'moetruyen';
  name = 'MoeTruyen';
  icon = 'src/vi/moetruyen/icon.png'; // Đổi hoặc bỏ nếu repo fork của bạn không dùng icon riêng
  site = BASE_URL;
  version = '1.0.0';
  lang = 'vi';

  private resolveUrl(path?: string): string {
    if (!path) return BASE_URL;
    if (path.startsWith('http')) return path;
    return `${BASE_URL}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    const url = `${BASE_URL}/novel?page=${pageNo}`;
    const res = await fetchApi(url);
    const html = await res.text();
    const $: CheerioAPI = load(html);

    const novels: Plugin.NovelItem[] = [];
    // TODO: Sửa selector theo thẻ bọc từng truyện trên trang danh sách
    $('a[href*="/novel/"]').each((_, el) => {
      const href = $(el).attr('href');
      const name = $(el).text().trim();
      if (!href || !name) return;
      const path = href.replace(BASE_URL, '');
      if (novels.some(n => n.path === path)) return;

      novels.push({
        name,
        path,
        cover: $(el).find('img').attr('src') || undefined,
      });
    });

    return novels;
  }

  async parseNovelAndChapters(novelPath: string): Promise<Plugin.SourceNovel> {
    const novelUrl = this.resolveUrl(novelPath);
    const res = await fetchApi(novelUrl);
    const html = await res.text();
    const $: CheerioAPI = load(html);

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: $('h1').first().text().trim() || 'MoeTruyen Novel',
      cover: $('img').first().attr('src'),
      summary: $('meta[name="description"]').attr('content')?.trim() || '',
      chapters: [],
    };

    const chapters: Plugin.ChapterItem[] = [];

    // Lưu ý: truyen.moe có phân trang (1..13) và thu gọn theo VOL.
    // Nếu trang render sẵn link chương trong HTML, phần này sẽ gom được trang đầu.
    // Nếu chương tải qua API/JSON, cần thay đoạn này bằng lời gọi endpoint của site.
    $('a[href*="/chapter"], a[href*="/chuong"]').each((idx, el) => {
      const href = $(el).attr('href');
      const name = $(el).text().trim();
      if (!href || !name) return;
      const path = href.replace(BASE_URL, '');
      if (chapters.some(c => c.path === path)) return;

      chapters.push({
        name,
        path,
        chapterNumber: idx + 1,
      });
    });

    novel.chapters = chapters;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.resolveUrl(chapterPath);
    const res = await fetchApi(url);
    const html = await res.text();
    const $: CheerioAPI = load(html);

    // TODO: Sửa selector theo vùng chứa chữ của trang đọc chương
    const content =
      $('#chapter-content').html() ||
      $('.chapter-content').html() ||
      $('article').html() ||
      $('main').html() ||
      '';

    return content.trim();
  }

  async searchNovels(searchTerm: string, pageNo: number): Promise<Plugin.NovelItem[]> {
    const url = `${BASE_URL}/search?q=${encodeURIComponent(searchTerm)}&page=${pageNo}`;
    const res = await fetchApi(url);
    const html = await res.text();
    const $: CheerioAPI = load(html);

    const results: Plugin.NovelItem[] = [];
    $('a[href*="/novel/"]').each((_, el) => {
      const href = $(el).attr('href');
      const name = $(el).text().trim();
      if (!href || !name) return;
      const path = href.replace(BASE_URL, '');
      if (results.some(n => n.path === path)) return;

      results.push({
        name,
        path,
        cover: $(el).find('img').attr('src') || undefined,
      });
    });

    return results;
  }
}

export default new MoeTruyenPlugin();
