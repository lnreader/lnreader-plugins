import { fetchApi } from '@libs/fetch';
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
 * devilnovels.com, a WordPress site. Its whole catalogue (about 130 series)
 * is one page; search and the chapter list come from `admin-ajax.php`
 * (`pvc_live_search`, and `dv_load_chapters` at 100 a page). Chapters the
 * site sells (`LOCKED_IDS`) are left out.
 */
type AjaxResponse<T> = { success?: boolean; data?: T };
type ChapterPage = {
  pages?: number;
  chapters?: { id: number; title?: string; link?: string }[];
};

class DevilNovelsPlugin implements Plugin.PluginBase {
  id = 'devilnovels';
  name = 'DevilNovels';
  icon = 'src/es/devilnovels/icon.png';
  site = 'https://devilnovels.com/';
  version = '1.0.0';

  private ajaxUrl = this.site + 'wp-admin/admin-ajax.php';

  private async page(url: string): Promise<CheerioAPI> {
    const response = await fetchApi(url);
    checkResponse(response);
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return parseHTML(html);
  }

  private async ajax<T>(params: Record<string, string>): Promise<T> {
    const response = await fetchApi(this.ajaxUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: this.site,
      },
      body: new URLSearchParams(params).toString(),
    });
    checkResponse(response);
    let json: AjaxResponse<T>;
    try {
      json = await response.json();
    } catch {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.ajaxUrl,
      });
    }
    if (!json?.success || json.data === undefined) {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.ajaxUrl,
      });
    }
    return json.data;
  }

  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const url = new URL(href, this.site);
    if (url.hostname.replace(/^www\./, '') !== 'devilnovels.com') {
      return undefined;
    }
    const path = url.pathname.replace(/^\/+/, '');
    return path || undefined;
  }

  /** Series titles carry their status: "A Will Eternal – Finalizada". */
  private cleanTitle(title: string): string {
    return title
      .replace(/\s+[–-]\s+(Finalizada|En curso|En emisi[oó]n|Pausada)\s*$/i, '')
      .trim();
  }

  async popularNovels(pageNo: number): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const $ = await this.page(this.site + 'listado-de-novelas/');
    const novels: Plugin.NovelItem[] = [];
    $('div.pvc-featured-page-item').each((_, item) => {
      const link = $(item).find('a[href]').first();
      const path = this.toPath(link.attr('href'));
      const name = this.cleanTitle($(item).find('p').first().text());
      if (!path || !name) return;
      novels.push({
        name,
        path,
        cover: $(item).find('img').first().attr('src'),
      });
    });
    return novels;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) return [];
    const results = await this.ajax<
      { title?: string; link?: string; thumbnail?: string }[]
    >({ action: 'pvc_live_search', s: searchTerm.trim() });
    if (!Array.isArray(results)) {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.ajaxUrl,
      });
    }
    const novels: Plugin.NovelItem[] = [];
    for (const result of results) {
      const path = this.toPath(result.link);
      if (!path || !result.title) continue;
      novels.push({
        name: this.cleanTitle(parseHTML(result.title).root().text()),
        path,
        cover: result.thumbnail || undefined,
      });
    }
    return novels;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const url = this.site + novelPath.replace(/^\/+/, '');
    const $ = await this.page(url);

    const scripts = $('script')
      .map((_, s) => $(s).html() || '')
      .get()
      .join('\n');
    const catId = scripts.match(/var\s+CAT_ID\s*=\s*(\d+)\s*;/)?.[1];
    if (!catId) {
      throw createPluginError(PluginError.InvalidResponse, { url });
    }
    let locked = new Set<number>();
    const lockedJson = scripts.match(
      /var\s+LOCKED_IDS\s*=\s*(\[[^\]]*\])/,
    )?.[1];
    if (lockedJson) {
      try {
        locked = new Set((JSON.parse(lockedJson) as unknown[]).map(Number));
      } catch {
        // An unreadable list locks nothing; a paid chapter then reports
        // empty content when opened.
      }
    }

    const chapters: Plugin.ChapterItem[] = [];
    let pages = 1;
    for (let page = 1; page <= pages && page <= 500; page++) {
      const data = await this.ajax<ChapterPage>({
        action: 'dv_load_chapters',
        cat_id: catId,
        page: String(page),
        search: '',
      });
      if (!Array.isArray(data.chapters)) {
        throw createPluginError(PluginError.InvalidResponse, {
          url: this.ajaxUrl,
        });
      }
      pages = Number(data.pages) || 1;
      for (const chapter of data.chapters) {
        if (locked.has(Number(chapter.id))) continue;
        const path = this.toPath(chapter.link);
        if (!path) continue;
        chapters.push({
          name: chapter.title?.trim() || path,
          path,
          chapterNumber: chapters.length + 1,
        });
      }
    }

    const synopsis = $('#nvt-sinopsis .nv-synopsis').first();
    synopsis.find('style, script, figure').remove();
    const meta = (label: RegExp) => {
      const p = synopsis
        .find('p')
        .filter((_, el) => label.test($(el).find('strong').first().text()))
        .first();
      return p.length
        ? p
            .text()
            .replace(/^[^:]*:\s*/, '')
            .replace(/\.\s*$/, '')
            .trim()
        : undefined;
    };
    const summary = synopsis
      .find('p')
      .filter((_, el) => !$(el).find('strong').length)
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(
        (text, i, all) =>
          !!text && !/^sinopsis:?$/i.test(text) && all.indexOf(text) === i,
      )
      .join('\n\n');

    const status = $('.nv-status-inner').first().text().toLowerCase();
    return {
      path: novelPath.replace(/^\/+/, ''),
      name: this.cleanTitle($('h1.nv-title').first().text()),
      cover: $('.nv-cover img').first().attr('src'),
      author: meta(/autor/i),
      genres: meta(/g[ée]neros/i),
      summary: summary || undefined,
      status: status.includes('finalizad')
        ? NovelStatus.Completed
        : status.includes('pausad')
          ? NovelStatus.OnHiatus
          : status.includes('curso') || status.includes('emisi')
            ? NovelStatus.Ongoing
            : NovelStatus.Unknown,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const url = this.site + chapterPath.replace(/^\/+/, '');
    const $ = await this.page(url);
    const article = $('article.dv-post-article').first();
    article
      .find('script, style, iframe, ins, noscript, [class^="dvam-"]')
      .remove();
    // The donation box some chapters end with.
    article
      .children('div')
      .filter(
        (_, div) =>
          $(div).find('a[href*="paypal."], a[href*="patreon."], #randomGif')
            .length > 0,
      )
      .remove();
    const html = article.html()?.trim();
    if (!html || (!article.text().trim() && !article.find('img').length)) {
      throw createPluginError(PluginError.EmptyContent, { url });
    }
    return html;
  }
}

export default new DevilNovelsPlugin();
