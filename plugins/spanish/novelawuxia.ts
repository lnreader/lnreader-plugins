import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { load as parseHTML } from 'cheerio';
import { Filters } from '@libs/filterInputs';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';

class ReinoWuxia implements Plugin.PluginBase {
  id = 'reinowuxia';
  name = 'ReinoWuxia';
  icon = 'src/es/reinowuxia/icon.png';
  filters?: Filters | undefined;
  version = '1.0.2';
  site = 'https://reinowuxia.blogspot.com/';
  getNovelName(y: string | undefined) {
    return y?.replace(/-/g, ' ').replace(/(?:^|\s)\S/g, a => a.toUpperCase());
  }

  /** The path of a link: the pages still use the blog's old domain. */
  private toPath(href: string | undefined) {
    return href?.replace(
      /^https?:\/\/(?:www\.reinowuxia\.com|reinowuxia\.blogspot\.com)\//,
      '',
    );
  }

  private async page(path: string) {
    const url = this.site + this.toPath(path);
    const html = await checkResponse(await fetchApi(url)).text();
    assertNoChallenge(html, url);
    return parseHTML(html);
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    // One page has all novels, and the app asks for more until a page is empty.
    if (pageNo > 1) return [];
    const loadedCheerio = await this.page('p/todas-las-novelas.html');

    const novels: Plugin.NovelItem[] = [];

    loadedCheerio('.post-body.entry-content')
      .find('a')
      .each((idx, ele) => {
        let novelName = loadedCheerio(ele)
          .attr('href')
          ?.split('/')
          .pop()
          ?.replace('.html', '');
        novelName = this.getNovelName(novelName);
        const novelCover = loadedCheerio(ele).find('img').attr('src');

        const novelPath = this.toPath(loadedCheerio(ele).attr('href'));

        if (!novelName || !novelPath) return;

        const novel = {
          name: novelName,
          cover: novelCover,
          path: novelPath,
        };

        novels.push(novel);
      });

    return novels;
  }
  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const loadedCheerio = await this.page(novelPath);

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: loadedCheerio('h1.post-title').text().trim(),
    };

    novel.cover = loadedCheerio('div.separator').find('a').attr('href');

    novel.status = '';

    loadedCheerio('div > b').each(function () {
      const detailName = loadedCheerio(this).text();
      const detail = loadedCheerio(this)[0].nextSibling;

      if (detailName && detail) {
        const text = loadedCheerio(detail).text();

        if (detailName.includes('Autor')) {
          novel.author = text.replace('Autor:', '').trim();
        }

        if (detailName.includes('Estatus')) {
          novel.status = text.replace('Estatus: ', '');
        }
        if (detailName.includes('Géneros:')) {
          novel.genres = text
            .replace('Géneros: ', '')
            .replace(/,\s/g, ',')
            .trim();
        }
      }
    });

    const novelChapters: Plugin.ChapterItem[] = [];

    loadedCheerio('div').each((idx, rootEle) => {
      const detailName = loadedCheerio(rootEle).text();
      if (detailName.includes('Sinopsis')) {
        novel.summary =
          loadedCheerio(rootEle).next().text() !== ''
            ? loadedCheerio(rootEle)
                .next()
                .text()
                .replace('Sinopsis', '')
                .trim()
            : loadedCheerio(rootEle)
                .next()
                .next()
                .text()
                .replace('Sinopsis', '')
                .trim();
      }
    });

    // The library knows the chapters of an old entry by their whole address.
    const prefix = /^https?:/.test(novelPath)
      ? 'https://www.reinowuxia.com/'
      : '';
    // Every post has a dated address; the other links are images and menus.
    loadedCheerio('.post-body a').each((idx, ele) => {
      const name = loadedCheerio(ele).text().trim();
      const post = this.toPath(loadedCheerio(ele).attr('href'));
      if (!name || !post || !/^\d{4}\/\d{2}\//.test(post)) return;
      const path = prefix + post;
      if (novelChapters.some(chapter => chapter.path === path)) return;

      novelChapters.push({ name, path });
    });

    novel.chapters = novelChapters;

    return novel;
  }
  async parseChapter(chapterPath: string): Promise<string> {
    const loadedCheerio = await this.page(chapterPath);

    const content = loadedCheerio('.post-body.entry-content');
    content.find('script, style').remove();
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
    const loadedCheerio = await this.page(
      `search?q=${encodeURIComponent(searchTerm)}`,
    );

    const novels: Plugin.NovelItem[] = [];

    // The results are chapters: the address of a chapter names its novel.
    loadedCheerio('.date-outer .post-title a').each((idx, ele) => {
      const slug = loadedCheerio(ele)
        .attr('href')
        ?.match(/([^/]+)-capitulo[^/]*\.html$/)?.[1];
      const path = `p/${slug}.html`;
      if (!slug || novels.some(novel => novel.path === path)) return;

      novels.push({ name: this.getNovelName(slug) || slug, path });
    });

    return novels;
  }
}

export default new ReinoWuxia();
