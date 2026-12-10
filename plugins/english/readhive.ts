import { fetchApi } from '@libs/fetch';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

/**
 * readhive.org: server-rendered pages, search through its `ajax` endpoint.
 * The front page lists series by latest release; the site's genre links lead
 * to 404 pages, so there are no filters. Paid chapters carry a coin badge
 * and are left out. Paths: `series/<id>/` and `series/<id>/<number>`.
 */
type SearchResult = { title: string; url: string; thumb?: string };

class ReadhivePlugin implements Plugin.PluginBase {
  id = 'readhive';
  name = 'Readhive';
  icon = 'src/en/readhive/icon.png';
  site = 'https://readhive.org/';
  version = '1.0.0';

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

  private absolute(src: string | undefined): string | undefined {
    return src ? new URL(src, this.site).href : undefined;
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    const $ = await this.page(
      pageNo > 1 ? `${this.site}page/${pageNo}/` : this.site,
    );
    const seen = new Set<string>();
    const novels: Plugin.NovelItem[] = [];
    $('a.peer[href*="/series/"]').each((_, a) => {
      const path = this.toPath($(a).attr('href'));
      if (!path || seen.has(path)) return;
      seen.add(path);
      const img = $(a).find('img').first();
      const name =
        $(a).next().find('a').first().text().trim() ||
        (img.attr('alt') || '').replace(/\s+thumbnail$/i, '').trim();
      if (!name) return;
      novels.push({ name, path, cover: this.absolute(img.attr('src')) });
    });
    return novels;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const url = this.site + 'ajax';
    const response = await fetchApi(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: new URLSearchParams({
        action: 'search',
        query: searchTerm.trim(),
      }).toString(),
    });
    checkResponse(response);
    let json: { success?: boolean; data?: SearchResult[] };
    try {
      json = await response.json();
    } catch {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    if (!json.success || !Array.isArray(json.data)) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    const novels: Plugin.NovelItem[] = [];
    for (const result of json.data) {
      const path = this.toPath(result.url);
      if (!path || !result.title) continue;
      novels.push({
        name: parseHTML(result.title).root().text().trim(),
        path,
        cover: this.absolute(result.thumb),
      });
    }
    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = novelPath.replace(/^\/+/, '').replace(/\/?$/, '/');
    const $ = await this.page(this.site + path);
    const main = $('main').first();

    const synopsis = main.find('[x-show="tab === \'about\'"] div.mb-4').first();
    synopsis.find('.code-block, script, style').remove();

    const chapters: Plugin.ChapterItem[] = [];
    main
      .find('[x-show="tab === \'releases\'"] a[href*="/series/"]')
      .each((_, a) => {
        // A paid chapter starts with a coin badge before its title.
        if ($(a).children('span').length) return;
        const chapterPath = this.toPath($(a).attr('href'));
        if (!chapterPath || chapterPath === path) return;
        const name = $(a).find('div span').first().text().trim();
        chapters.push({ name: name || chapterPath, path: chapterPath });
      });
    chapters.reverse();
    chapters.forEach((chapter, i) => (chapter.chapterNumber = i + 1));

    return {
      path,
      name: main.find('h1').first().text().trim(),
      cover: this.absolute(main.find('img').first().attr('src')),
      author: main.find('h1').first().nextAll('span').first().text().trim(),
      genres: main
        .find('a[href^="/genre/"]')
        .map((_, a) => $(a).text().trim())
        .get()
        .join(', '),
      summary: synopsis
        .find('p')
        .map((_, p) => $(p).text().trim())
        .get()
        .filter(Boolean)
        .join('\n\n'),
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.page(this.site + chapterPath.replace(/^\/+/, ''));
    const body = $('main div.prose > div.mb-4').first();
    body.find('.code-block, script, style, ins, iframe, noscript').remove();
    body.children('div.flex-col').first().remove();
    const html = body.html()?.trim();
    if (!html || (!body.text().trim() && !body.find('img').length)) {
      throw createPluginError(PluginError.EmptyContent, {
        url: this.site + chapterPath,
      });
    }
    return html;
  }
}

export default new ReadhivePlugin();
