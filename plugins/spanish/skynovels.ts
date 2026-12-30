import { fetchApi, FetchInit } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { gcm } from '@libs/aes';
import {
  PluginError,
  checkResponse,
  createPluginError,
  assertNoChallenge,
  isPluginError,
  CheckResponseOptions,
} from '@libs/pluginError';

const htmlTag =
  /<!--[\s\S]*?-->|<\/?(?:a|b|blockquote|br|code|del|div|em|h[1-6]|hr|i|img|li|mark|ol|p|pre|s|small|span|strike|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul)(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/gi;

class SkyNovels implements Plugin.PluginBase {
  id = 'skynovels';
  name = 'SkyNovels';
  site = 'https://www.skynovels.net/';
  apiSite = 'https://api.skynovels.net/v1/';
  version = '2.0.0';
  icon = 'src/es/skynovels/icon.png';
  session?: Promise<Session>;
  filters = {
    order: {
      type: FilterTypes.Picker,
      label: 'Ordenar por',
      value: 'views',
      options: [
        { label: 'Vistas', value: 'views' },
        { label: 'Actualización', value: 'updated' },
      ],
    },
    direction: {
      type: FilterTypes.Picker,
      label: 'Dirección',
      value: 'desc',
      options: [
        { label: 'Descendente', value: 'desc' },
        { label: 'Ascendente', value: 'asc' },
      ],
    },
    status: {
      type: FilterTypes.CheckboxGroup,
      label: 'Estado',
      value: [],
      options: [
        { label: 'Finalizada', value: 'finished' },
        { label: 'Activa', value: 'active' },
        { label: 'Inactiva', value: 'inactive' },
      ],
    },
    origin: {
      type: FilterTypes.Picker,
      label: 'Origen',
      value: '',
      options: [
        { label: 'Todos', value: '' },
        { label: 'Originales', value: 'originales' },
        { label: 'Inglesas', value: 'inglesas' },
        { label: 'Coreanas', value: 'coreanas' },
        { label: 'Chinas', value: 'chinas' },
        { label: 'Japonesas', value: 'japonesas' },
      ],
    },
    genres: {
      type: FilterTypes.CheckboxGroup,
      label: 'Generos',
      value: [],
      options: [
        { label: '+18', value: '44' },
        { label: 'Acción', value: '9' },
        { label: 'Adulto', value: '38' },
        { label: 'Artes marciales', value: '3' },
        { label: 'Aventura', value: '2' },
        { label: 'BL', value: '40' },
        { label: 'Comedia', value: '7' },
        { label: 'Cosas de la Vida', value: '26' },
        { label: 'Cultivación', value: '19' },
        { label: 'Drama', value: '8' },
        { label: 'Ecchi', value: '21' },
        { label: 'Fantasia', value: '4' },
        { label: 'Gender Bender', value: '10' },
        { label: 'GL', value: '41' },
        { label: 'Harem', value: '12' },
        { label: 'Histórico', value: '32' },
        { label: 'Horror', value: '39' },
        { label: 'LitRPG', value: '31' },
        { label: 'Maduro', value: '1' },
        { label: 'Magia', value: '16' },
        { label: 'Misterio', value: '22' },
        { label: 'Mundo Moderno', value: '34' },
        { label: 'Musical', value: '42' },
        { label: 'Psicológico', value: '27' },
        { label: 'Recuentos de la vida', value: '36' },
        { label: 'Reencarnación', value: '23' },
        { label: 'Regresión', value: '43' },
        { label: 'Romance', value: '5' },
        { label: 'Sci-Fi', value: '17' },
        { label: 'Seinen', value: '18' },
        { label: 'Shoujo', value: '33' },
        { label: 'Shounen', value: '13' },
        { label: 'Sobrenatural', value: '20' },
        { label: 'Supervivencia', value: '25' },
        { label: 'Suspenso', value: '35' },
        { label: 'Tragedia', value: '14' },
        { label: 'Transmigración', value: '24' },
        { label: 'Vida Escolar', value: '29' },
        { label: 'Xianxia', value: '6' },
        { label: 'Xuanhuan', value: '11' },
        { label: 'Yaoi', value: '30' },
        { label: 'Sin genero indicado', value: '37' },
      ],
    },
  } satisfies Filters;

  async request(
    path: string,
    init?: FetchInit,
    options?: CheckResponseOptions,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchApi(this.apiSite + path, init);
    } catch {
      throw createPluginError(PluginError.NetworkError);
    }
    return checkResponse(response, options);
  }

  async parseJson<T>(response: Response): Promise<T> {
    const body = await response.text();
    assertNoChallenge(body, this.apiSite, response.url);
    try {
      return JSON.parse(body) as T;
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
  }

  async getJson<T>(
    path: string,
    init?: FetchInit,
    options?: CheckResponseOptions,
  ): Promise<T> {
    return this.parseJson<T>(await this.request(path, init, options));
  }

  getImage(image?: string | null): string | undefined {
    if (!image) return undefined;
    const imageId = image.replace(/\.\w+$/, '');
    return `${this.apiSite}media/a/${imageId}/w900.webp`;
  }

  async getNovels(
    query: string,
    options?: CheckResponseOptions,
  ): Promise<Plugin.NovelItem[]> {
    const response = await this.request(`novels?${query}`, undefined, options);
    if (response.status === 404) return [];

    const body = await this.parseJson<NovelList>(response);
    if (!body.items) throw createPluginError(PluginError.InvalidResponse);

    return body.items.map(novel => ({
      name: novel.title,
      cover: this.getImage(novel.image),
      path: `novelas/${novel.id}/${novel.slug}/`,
    }));
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const order = showLatestNovels
      ? 'updated'
      : filters?.order?.value || 'views';
    const direction = filters?.direction?.value || 'desc';
    let query = `page=${pageNo}&limit=20&order=${order}&direction=${direction}`;

    const status = filters?.status?.value;
    if (status?.length) {
      query += `&status=${encodeURIComponent(status.join(','))}`;
    }
    if (filters?.origin?.value) query += `&origin=${filters.origin.value}`;
    const genres = filters?.genres?.value;
    if (genres?.length) {
      query += `&genres=${encodeURIComponent(genres.join(','))}`;
    }

    return this.getNovels(query);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const novelId = novelPath.split('/')[1];
    const item = await this.getJson<NovelDetail>(
      `novels/${novelId}?include=${encodeURIComponent('stats,volumes')}`,
      undefined,
      { notFoundCode: PluginError.NovelNotFound },
    );

    const statuses: Record<string, string> = {
      finished: NovelStatus.Completed,
      active: NovelStatus.Ongoing,
      inactive: NovelStatus.Inactive,
    };

    let summary = this.formatMarkdown(item.synopsis || '')
      .replace(htmlTag, '')
      .replace(/&lt;/g, '<')
      .replace(/\*/g, '');
    if (item.alternative_titles) {
      summary += `\n\nTítulos alternativos: ${item.alternative_titles}`;
    }

    const info = [
      { label: 'Traductor', value: item.translator },
      { label: 'Origen', value: item.origin },
      { label: 'Vistas', value: item.total_views },
      { label: 'Palabras', value: item.word_count },
      { label: 'Marcadores', value: item.stats?.bookmarks },
    ]
      .filter(entry => entry.value)
      .map(entry => ({ label: entry.label, value: String(entry.value) }));

    return {
      path: novelPath,
      name: item.title,
      cover: this.getImage(item.image),
      author: item.writer || undefined,
      summary,
      genres: item.genres?.map(genre => genre.name).join(','),
      status: statuses[item.status?.toLowerCase()] || NovelStatus.Unknown,
      rating: item.stats?.ratings ? item.stats.rating : undefined,
      ratingCount: item.stats?.ratings,
      info,
      chapters: await this.getChapters(novelPath, novelId, item.volumes),
    };
  }

  async getChapters(
    novelPath: string,
    novelId: string,
    volumes: Volume[] = [],
  ): Promise<Plugin.ChapterItem[]> {
    const volumeNumbers: Record<number, string> = {};
    volumes.forEach((volume, index) => {
      volumeNumbers[volume.id] =
        volume.title?.match(/volumen\s*(\d+)/i)?.[1] || String(index + 1);
    });

    const chapters = await this.getJson<Chapter[]>(
      `novels/${novelId}/chapters`,
    );
    if (!Array.isArray(chapters)) {
      throw createPluginError(PluginError.InvalidResponse);
    }

    return chapters.map(chapter => {
      const volumeNumber = volumeNumbers[chapter.volume_id];
      const title = chapter.title || chapter.index_title || chapter.slug;
      const name = volumeNumber ? `Volumen ${volumeNumber}: ${title}` : title;
      return {
        name: chapter.is_vip ? `🔒 ${name}` : name,
        path: `${novelPath}${chapter.id}/${chapter.slug}`,
        releaseTime: chapter.created_at,
        chapterNumber: chapter.number,
      };
    });
  }

  async startSession(): Promise<Session> {
    const session = await this.getJson<ReadSession>('chapters/key/session', {
      method: 'POST',
    });
    return {
      id: session.session_id,
      keys: { [session.secret_id]: session.key },
    };
  }

  getSession(): Promise<Session> {
    if (!this.session) {
      this.session = this.startSession().catch(error => {
        this.session = undefined;
        throw error;
      });
    }
    return this.session;
  }

  async getKey(session: Session, secretId: string): Promise<string> {
    if (!session.keys[secretId]) {
      const body = await this.getJson<ReadKey>(
        `chapters/key?secret_id=${encodeURIComponent(secretId)}`,
        { headers: { 'X-Sky-Read-Session': session.id } },
      );
      session.keys[body.secret_id] = body.key;
    }
    return session.keys[secretId];
  }

  decodeBase64(value: string): Uint8Array {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
  }

  async openChapter(
    chapterId: string,
    session: Session,
  ): Promise<ChapterDetail> {
    const chapter = await this.getJson<ChapterDetail>(
      `chapters/${chapterId}`,
      {
        headers: {
          'X-Sky-Content': 'a256gcm.1',
          'X-Sky-Read-Session': session.id,
        },
      },
      { notFoundCode: PluginError.ChapterNotFound },
    );
    const sealed = chapter.sealed;
    if (!sealed) return chapter;

    const key = await this.getKey(session, sealed.secret_id);
    const aad = `sky:rd:v1:s${session.id}:${chapterId}:${sealed.key_version}`;
    try {
      const decrypted = gcm(
        this.decodeBase64(key),
        this.decodeBase64(sealed.nonce),
        new TextEncoder().encode(aad),
      ).decrypt(this.decodeBase64(sealed.ct));
      const { content } = JSON.parse(new TextDecoder().decode(decrypted));

      return { ...chapter, content };
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
  }

  canRetry(error: unknown): boolean {
    return (
      isPluginError(error) &&
      (error.status === 401 ||
        error.status === 409 ||
        error.code === PluginError.InvalidResponse)
    );
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const chapterId = chapterPath.split('/')[3];

    const session = this.getSession();
    let chapter: ChapterDetail | undefined;
    try {
      chapter = await this.openChapter(chapterId, await session);
    } catch (error) {
      if (!this.canRetry(error)) throw error;
    }
    if (!chapter || chapter.withheld === 'key_required') {
      if (this.session === session) this.session = undefined;
      chapter = await this.openChapter(chapterId, await this.getSession());
    }

    if (!chapter.content?.paragraphs.length) {
      if (chapter.locked) {
        throw createPluginError(PluginError.AuthRequired, {
          message: 'Este capítulo es VIP y está bloqueado.',
        });
      }
      throw createPluginError(PluginError.EmptyContent);
    }

    const { format, paragraphs } = chapter.content;
    let text =
      format === 'html'
        ? paragraphs.join('\n')
        : paragraphs
            .join('\n')
            .split(/\n+/)
            .map(line => `<p>${line}</p>`)
            .join('\n');

    if (chapter.title) {
      text = `<h1>${chapter.title}</h1>\n${text}`;
    }

    if (chapter.author_note) {
      text += `<hr><p>${chapter.author_note.replace(/\n/g, '<br>')}</p>`;
    }

    return this.formatMarkdown(text);
  }

  formatMarkdown(html: string): string {
    const kept: string[] = [];
    const keep = (value: string) => `\uE000${kept.push(value) - 1}\uE000`;
    return html
      .replace(/<p\b[^>]*>\s*(?:(?:\\+\*\s*)+|(?:\*\s*){3,})<\/p>/gi, '<hr>')
      .replace(
        /<p\b[^>]*>\s*(#{1,6})\s+([\s\S]*?)<\/p>/gi,
        (_, marks, title) => `<h${marks.length}>${title}</h${marks.length}>`,
      )
      .replace(/!\[([^\]]*)\]\(([^)\s"]+)\)/g, (_, alt, url) => {
        const id = url.match(/^\/v1\/media\/a\/([^/]+)\/?$/)?.[1];
        const src = id ? this.getImage(id) : url;
        return `<img src="${src}" alt="${alt.replace(/"/g, '&quot;')}">`;
      })
      .replace(
        /\[([^[\]\n]+)\]\((https?:\/\/[^)\s"]+)\)/g,
        '<a href="$2">$1</a>',
      )
      .replace(htmlTag, keep)
      .replace(/</g, '&lt;')
      .replace(/\\+([*#[\]])/g, (_, char) => keep(char))
      .replace(/\*\*\*\s*([^*\n]+?)\s*\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*\s*((?:[^*\n]|\*(?!\*))+?)\s*\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*(?!\s)([^*\n]*[^\s*])\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/\uE000(\d+)\uE000/g, (_, index) => kept[Number(index)]);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.getNovels(
      `page=${pageNo}&limit=20&q=${encodeURIComponent(searchTerm)}`,
      { search: true },
    );
  }
}

export default new SkyNovels();

type NovelList = {
  items: {
    id: number;
    title: string;
    slug: string;
    image?: string | null;
  }[];
};

type Volume = {
  id: number;
  title?: string | null;
};

type NovelDetail = {
  title: string;
  synopsis?: string | null;
  image?: string | null;
  status: string;
  writer?: string | null;
  origin?: string | null;
  translator?: string | null;
  alternative_titles?: string | null;
  total_views?: number;
  word_count?: number;
  genres?: { id: number; name: string }[];
  stats?: {
    bookmarks: number;
    rating: number;
    ratings: number;
  };
  volumes?: Volume[];
};

type Chapter = {
  id: number;
  index_title?: string | null;
  title?: string | null;
  slug: string;
  number: number;
  volume_id: number;
  created_at?: string | null;
  is_vip: boolean;
};

type ReadKey = {
  secret_id: string;
  key: string;
};

type ReadSession = ReadKey & {
  session_id: string;
};

type Session = {
  id: string;
  keys: Record<string, string>;
};

type ChapterDetail = {
  title?: string | null;
  locked: boolean;
  withheld?: string | null;
  author_note?: string | null;
  content?: {
    format: 'html' | 'text';
    paragraphs: string[];
  } | null;
  sealed?: {
    key_version: number;
    secret_id: string;
    nonce: string;
    ct: string;
  } | null;
};
