import * as fetchLib from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { FilterToValues, Filters, FilterTypes } from '@libs/filterInputs';
import { load as loadCheerio, CheerioAPI } from 'cheerio';
import { defaultCover } from '@libs/defaultCover';
import { NovelStatus } from '@libs/novelStatus';
import { storage } from '@libs/storage';

// The desktop site keeps every list (archives, search) in one format. Phone user agents are
// redirected to the mobile site, which uses different markup.
const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const GENRES = [
  'Adventure',
  'Angst',
  'Crime',
  'Drama',
  'Family',
  'Fantasy',
  'Friendship',
  'General',
  'Horror',
  'Humor',
  'Hurt/Comfort',
  'Mystery',
  'Parody',
  'Poetry',
  'Romance',
  'Sci-Fi',
  'Spiritual',
  'Supernatural',
  'Suspense',
  'Tragedy',
  'Western',
];

const GENRE_OPTIONS = [
  { label: 'Adventure', value: '6' },
  { label: 'Angst', value: '10' },
  { label: 'Crime', value: '18' },
  { label: 'Drama', value: '4' },
  { label: 'Family', value: '19' },
  { label: 'Fantasy', value: '14' },
  { label: 'Friendship', value: '21' },
  { label: 'General', value: '1' },
  { label: 'Horror', value: '8' },
  { label: 'Humor', value: '3' },
  { label: 'Hurt/Comfort', value: '20' },
  { label: 'Mystery', value: '7' },
  { label: 'Parody', value: '9' },
  { label: 'Poetry', value: '5' },
  { label: 'Romance', value: '2' },
  { label: 'Sci-Fi', value: '13' },
  { label: 'Spiritual', value: '15' },
  { label: 'Supernatural', value: '11' },
  { label: 'Suspense', value: '12' },
  { label: 'Tragedy', value: '16' },
  { label: 'Western', value: '17' },
];

const GENRE_ID_TO_NAME: Record<string, string> = Object.fromEntries(
  GENRE_OPTIONS.map(option => [option.value, option.label]),
);

const LANGUAGE_OPTIONS = [
  { label: 'Afrikaans', value: '45' },
  { label: 'Bahasa Indonesia', value: '32' },
  { label: 'Bahasa Melayu', value: '42' },
  { label: 'Català', value: '34' },
  { label: 'Dansk', value: '19' },
  { label: 'Deutsch', value: '4' },
  { label: 'Eesti', value: '41' },
  { label: 'English', value: '1' },
  { label: 'Español', value: '2' },
  { label: 'Esperanto', value: '22' },
  { label: 'Filipino', value: '21' },
  { label: 'Français', value: '3' },
  { label: 'Hrvatski jezik', value: '33' },
  { label: 'Italiano', value: '11' },
  { label: 'Język polski', value: '13' },
  { label: 'LINGUA LATINA', value: '35' },
  { label: 'Magyar', value: '14' },
  { label: 'Nederlands', value: '7' },
  { label: 'Norsk', value: '18' },
  { label: 'Português', value: '8' },
  { label: 'Română', value: '27' },
  { label: 'Shqip', value: '28' },
  { label: 'Slovenčina', value: '43' },
  { label: 'Suomi', value: '20' },
  { label: 'Svenska', value: '17' },
  { label: 'Tiếng Việt', value: '37' },
  { label: 'Türkçe', value: '30' },
  { label: 'Íslenska', value: '40' },
  { label: 'čeština', value: '31' },
  { label: 'Ελληνικά', value: '26' },
  { label: 'България', value: '12' },
  { label: 'Русский', value: '10' },
  { label: 'Українська', value: '44' },
  { label: 'српски', value: '29' },
  { label: 'עברית', value: '15' },
  { label: 'العربية', value: '16' },
  { label: 'فارسی', value: '25' },
  { label: 'देवनागरी', value: '39' },
  { label: 'हिंदी', value: '23' },
  { label: 'ภาษาไทย', value: '38' },
  { label: '中文', value: '5' },
  { label: '日本語', value: '6' },
  { label: '한국어', value: '36' },
];

const LANGUAGE_ID_TO_NAME: Record<string, string> = Object.fromEntries(
  LANGUAGE_OPTIONS.map(option => [option.value, option.label]),
);

const AUTHOR_PAGE_SIZE = 25;

const SEARCH_SORT_MAP: Record<string, string> = {
  '1': 'dateupdate',
  '2': 'datepublish',
  '3': 'reviews',
  '4': 'favs',
  '5': 'follows',
};

const SEARCH_LENGTH_MAP: Record<string, string> = {
  '11': '1',
  '51': '2',
  '1': '3',
  '5': '4',
  '10': '5',
  '20': '6',
  '40': '7',
  '60': '8',
  '100': '9',
};

const TIME_RANGE_DAYS: Record<string, number> = {
  '1': 1,
  '2': 7,
  '3': 30,
  '4': 180,
  '5': 365,
  '11': 1,
  '12': 7,
  '13': 30,
  '14': 180,
  '15': 365,
};

const ALL_FANDOMS_OPTION = {
  label: 'All fandoms (Browse: Harry Potter)',
  value: '',
};

const SECTIONS: [string, string][] = [
  ['anime', 'Anime/Manga'],
  ['book', 'Books'],
  ['cartoon', 'Cartoons'],
  ['comic', 'Comics'],
  ['game', 'Games'],
  ['misc', 'Misc'],
  ['movie', 'Movies'],
  ['play', 'Plays/Musicals'],
  ['tv', 'TV Shows'],
];
const SECTION_LABELS: Record<string, string> = Object.fromEntries(SECTIONS);
const INDEX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LIST_TTL_MS = 15 * 60 * 1000;
// Short, so library update checks still see new chapters.
const NOVEL_TTL_MS = 2 * 60 * 1000;
const INTERACTIVE_NOVEL_TTL_MS = 30 * 1000;
const BACKGROUND_FALLBACK_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const COLD_START_RECENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const BASELINE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const COMPLETED_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
const CHAPTER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHAPTER_CACHE_SIZE = 500;
const ACCOUNT_PAGE_SIZE = 50;
const ACCOUNT_PAGE_TTL_MS = 5 * 60 * 1000;
const ACCOUNT_UPDATE_PAGE_TTL_MS = 30 * 1000;
const ACCOUNT_INDEX_TTL_MS = 30 * 60 * 1000;
const ACCOUNT_STALE_MAX_AGE_MS = 30 * 60 * 1000;
const ACCOUNT_INDEX_MAX_PAGES = 40;
const ACCOUNT_MEMBERSHIP_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const WATERMARK_SAFETY_MS = 12 * 60 * 60 * 1000;
const ACCOUNT_INDEX_STORAGE_KEY = 'account-delta-index:v1';
const ACCOUNT_UNAVAILABLE_TTL_MS = 2 * 60 * 1000;
const NATIVE_ACCOUNT_PREFER_TTL_MS = 15 * 60 * 1000;
const STALE_BROWSE_TTL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 25 * 1000;
const INTERACTIVE_SPACING_MS = 300;
const BATCH_SPACING_MIN_MS = 2500;
const BATCH_SPACING_JITTER_MS = 1500;
const BATCH_DETECT_WINDOW_MS = 5000;
const STORY_BUDGET_MAX = 15;
const STORY_BUDGET_WINDOW_MS = 15 * 60 * 1000;
const MIN_PAUSE_MS = 60 * 1000;
const MAX_PAUSE_MS = 30 * 60 * 1000;
const CHALLENGE_BACKOFF_MS = [
  5 * 60 * 1000,
  15 * 60 * 1000,
  30 * 60 * 1000,
] as const;
const SOURCE_PAUSE_KEY = 'source-request-pause';
const STORY_BUDGET_KEY = 'story-fetch-budget';
const ACCOUNT_LISTS = {
  favorites: '/favorites/story.php',
  follows: '/alert/story.php',
} as const;

type AccountList = keyof typeof ACCOUNT_LISTS;
const ACCOUNT_LIST_ORDER: readonly AccountList[] = ['follows', 'favorites'];

class AccountListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountListError';
    Object.setPrototypeOf(this, AccountListError.prototype);
  }
}

class SourceUpdatePaused extends Error {
  constructor(
    message: string,
    readonly sourceId: string,
    readonly retryAt: number,
  ) {
    super(message);
    this.name = 'SourceUpdatePaused';
    Object.setPrototypeOf(this, SourceUpdatePaused.prototype);
  }
}

type PauseRecord = {
  readonly message: string;
  readonly retryAt: number;
  readonly strikes?: number;
  readonly needsVerification?: boolean;
};

type NovelBaseline = {
  readonly fetchedAt: number;
  readonly novel: Plugin.SourceNovel;
};

type NovelDeltaMarker = {
  readonly seenUpdatedBefore: number;
  readonly checkedAt: number;
  readonly name?: string;
};

type LibraryUpdateCandidate = {
  readonly path: string;
  readonly name?: string;
  readonly lastUpdatedAt?: string | null;
  readonly status?: string | null;
  readonly totalChapters?: number;
};

type ParseNovelOptions = {
  readonly isBackground?: boolean;
};

type LibraryUpdateCheckOptions = {
  readonly onProgress?: (statusText: string) => void;
};

type SearchNovelsOptions<Q extends Filters> = {
  readonly filters?: FilterToValues<Q>;
  readonly novelPath?: string;
};

type CachedStoryAuthor = {
  readonly id: string;
  readonly name: string;
};

type AuthorStoryEntry = {
  readonly item: Plugin.NovelItem;
  readonly rating?: string;
  readonly language?: string;
  readonly genres: readonly string[];
  readonly words?: number;
  readonly reviews?: number;
  readonly favs?: number;
  readonly follows?: number;
  readonly updatedAt?: number;
  readonly publishedAt?: number;
  readonly complete: boolean;
  readonly fandom?: string;
  readonly isCrossover: boolean;
};

type SearchPageResult = {
  readonly novels: Plugin.NovelItem[];
  readonly hasNext: boolean;
};

type PageTicket = { priority: Plugin.RequestPriority };

type FetchOptions = NonNullable<Parameters<typeof fetchLib.fetchApi>[1]>;
type FetchSignal = FetchOptions['signal'];

type PageRequest = {
  readonly ticket: PageTicket;
  readonly run: (signal?: FetchSignal) => Promise<string>;
  readonly resolve: (html: string) => void;
  readonly reject: (error: unknown) => void;
  readonly key: string;
};

type AccountPage = {
  readonly accountId: string | undefined;
  readonly checkedAt: number;
  readonly novels: Plugin.NovelItem[];
  readonly updateDates: ReadonlyMap<string, number>;
  readonly firstUpdatedBefore?: number;
  readonly lastUpdatedBefore?: number;
  readonly isDescendingByDate: boolean;
  readonly next: boolean;
};

type PersistedAccountIndex = {
  readonly accountId?: string;
  readonly followsMembers: string[];
  readonly favoritesMembers: string[];
  readonly fullLists: Partial<Record<AccountList, boolean>>;
  readonly listSyncedAt: Partial<Record<AccountList, number>>;
  readonly fullIndexAt?: number;
  readonly seenDates: Record<string, number>;
};

type AccountDeltaState = {
  readonly startedAt: number;
  readonly dates: Map<string, number>;
  readonly titles: Map<string, string>;
  listIndex: number;
  page: number;
  pagesScanned: number;
  done: boolean;
};

type BrowseCache<T> = {
  readonly expiresAt: number;
  readonly value: T;
};

// Every fandom of each section, "name<TAB>slug<TAB>story count" per line, most popular first.
// Generated by scripts/fanfictionnet-snapshot.py.
// SNAPSHOT:START
// prettier-ignore
const SNAPSHOT_DATE = Date.UTC(2026, 10, 20);
// prettier-ignore
const SNAPSHOT: Record<string, string> = {
  anime: "Naruto\tNaruto\t444000\nInuyasha\tInuyasha\t122000\nHetalia\tHetalia\t116000\nBleach\tBleach\t85300\nFairy Tail\tFairy-Tail\t69600\nYu-Gi-Oh\tYu-Gi-Oh\t68000\nDragon Ball Z\tDragon-Ball-Z\t54900\nFullmetal Alchemist\tFullmetal-Alchemist\t49100\nDigimon\tDigimon\t48000\nSailor Moon\tSailor-Moon\t46300\nOne Piece\tOne-Piece\t45700\nGundam Wing/AC\tGundam-Wing-AC\t41600\nRWBY\tRWBY\t35200\nDeath Note\tDeath-Note\t34700\nKatekyo Hitman Reborn!\tKatekyo-Hitman-Reborn\t34100\nMy Hero Academia\tMy-Hero-Academia\t31200\nAttack on Titan\tAttack-on-Titan\t30000\nCard Captor Sakura\tCard-Captor-Sakura\t26900\nYu Yu Hakusho\tYu-Yu-Hakusho\t25300\nKuroko's Basketball\tKuroko-s-Basketball\t24600\nPrince of Tennis\tPrince-of-Tennis\t23000\nOuran High School Host Club\tOuran-High-School-Host-Club\t21700\nBlack Butler\tBlack-Butler\t20700\nBeyblade\tBeyblade\t20600\nSoul Eater\tSoul-Eater\t20300\nD.Gray-Man\tD-Gray-Man\t19700\nSaint Seiya\tSaint-Seiya\t19500\nFruits Basket\tFruits-Basket\t18100\nRanma\tRanma\t17200\nRurouni Kenshin\tRurouni-Kenshin\t17200\nDetective Conan/Case Closed\tDetective-Conan-Case-Closed\t13800\nGakuen Alice\tGakuen-Alice\t12600\nVampire Knight\tVampire-Knight\t12000\nHaikyu\tHaikyu\t10700\nShugo Chara!\tShugo-Chara\t10500\nShaman King\tShaman-King\t10300\nEvangelion\tEvangelion\t9800\nFate/stay night\tFate-stay-night\t8700\nCode Geass\tCode-Geass\t8500\nDurarara!!\tDurarara\t8300\nGundam Seed\tGundam-Seed\t7800\nHellsing\tHellsing\t7800\nYu-Gi-Oh GX\tYu-Gi-Oh-GX\t7500\nGravitation\tGravitation\t7400\nHunter X Hunter\tHunter-X-Hunter\t7200\nFree! - Iwatobi Swim Club\tFree-Iwatobi-Swim-Club\t7100\nTsubasa Chronicle\tTsubasa-Chronicle\t7100\nSaiyuki\tSaiyuki\t6900\nInazuma Eleven/イナズマイレブン\tInazuma-Eleven-%E3%82%A4%E3%83%8A%E3%82%BA%E3%83%9E%E3%82%A4%E3%83%AC%E3%83%96%E3%83%B3\t6800\nWeiss Kreuz\tWeiss-Kreuz\t6500\nHigh School DxD\tHigh-School-DxD\t6400\nLove Live! series\tLove-Live-series\t6300\nTokyo Mew Mew\tTokyo-Mew-Mew\t6200\nYuri!!! on Ice\tYuri-on-Ice\t6200\nGintama\tGintama\t5200\nSlayers\tSlayers\t5100\nCandy Candy\tCandy-Candy\t5000\nKyo kara Maoh!\tKyo-kara-Maoh\t4900\nMysterious Play\tMysterious-Play\t4900\nSword Art Online\tSword-Art-Online\t4800\nMai HiME\tMai-HiME\t4800\nD N Angel\tD-N-Angel\t4600\nYu-Gi-Oh! 5D's\tYu-Gi-Oh-5D-s\t4500\nPandora Hearts\tPandora-Hearts\t4400\nGhost Hunt\tGhost-Hunt\t4400\nSkip Beat!\tSkip-Beat\t4400\nEscaflowne\tEscaflowne\t4300\nAssassination Classroom\tAssassination-Classroom\t4200\nEyeshield 21\tEyeshield-21\t4100\nBlue Exorcist\tBlue-Exorcist\t4000\nJunjō Romantica\tJunj%C5%8D-Romantica\t3900\nSlam Dunk\tSlam-Dunk\t3800\nTrigun\tTrigun\t3700\nCowboy Bebop\tCowboy-Bebop\t3700\nYami no Matsuei\tYami-no-Matsuei\t3400\nTokyo Ghoul\tTokyo-Ghoul\t3300\nMetal Fight Beyblade\tMetal-Fight-Beyblade\t3300\nTenchi Muyo\tTenchi-Muyo\t3200\nPuella Magi Madoka Magica\tPuella-Magi-Madoka-Magica\t3100\nBakugan Battle Brawlers\tBakugan-Battle-Brawlers\t3100\nJoJo's Bizarre Adventure\tJoJo-s-Bizarre-Adventure\t3000\nDemon Slayer: Kimetsu no Yaiba\tDemon-Slayer-Kimetsu-no-Yaiba\t2900\nMagical Girl Lyrical Nanoha\tMagical-Girl-Lyrical-Nanoha\t2900\nMagi\tMagi\t2900\nLoveless\tLoveless\t2800\nSpirited Away\tSpirited-Away\t2700\nRonin Warriors\tRonin-Warriors\t2700\nYu-Gi-Oh! ZEXAL\tYu-Gi-Oh-ZEXAL\t2600\nDemashitaa! Powerpuff Girls Z\tDemashitaa-Powerpuff-Girls-Z\t2600\nK\tK\t2500\nX/1999\tX-1999\t2500\nMaid Sama!\tMaid-Sama\t2500\nxxxHOLiC\txxxHOLiC\t2400\nBungou Stray Dogs\tBungou-Stray-Dogs\t2400\nKagerou Days\tKagerou-Days\t2400\nFAKE\tFAKE\t2300\nRe:Zero\tRe-Zero\t2300\nLove Hina\tLove-Hina\t2200\n+Anima\tAnima\t2200\nJujutsu Kaisen\tJujutsu-Kaisen\t2200\nNegima! Magister Negi Magi\tNegima-Magister-Negi-Magi\t2100\nWolf's Rain\tWolf-s-Rain\t2100\nHaruhi Suzumiya series\tHaruhi-Suzumiya-series\t2100\nGet Backers\tGet-Backers\t2000\nZoids\tZoids\t2000\nK-ON!\tK-ON\t2000\nRosario + Vampire\tRosario-Vampire\t2000\nMagic Knight Rayearth\tMagic-Knight-Rayearth\t2000\nHikaru no Go\tHikaru-no-Go\t1900\nYu-Gi-Oh! Arc-V\tYu-Gi-Oh-Arc-V\t1900\n.hack/SIGN\thack-SIGN\t1800\nA Certain Magical Index\tA-Certain-Magical-Index\t1800\nUta no Prince-sama\tUta-no-Prince-sama\t1800\nSekaiichi Hatsukoi\tSekaiichi-Hatsukoi\t1700\nMy Teen Romantic Comedy SNAFU\tMy-Teen-Romantic-Comedy-SNAFU\t1700\nDragon Ball Super\tDragon-Ball-Super\t1700\nLa Corda D'Oro\tLa-Corda-D-Oro\t1700\nSeraph of the End\tSeraph-of-the-End\t1600\nIs It Wrong to Try to Pick Up Girl...\tIs-It-Wrong-to-Try-to-Pick-Up-Girls-in-a-Dungeon\t1600\nUtena\tUtena\t1600\nYona of the Dawn\tYona-of-the-Dawn\t1600\nOverlord/オーバーロード\tOverlord-%E3%82%AA%E3%83%BC%E3%83%90%E3%83%BC%E3%83%AD%E3%83%BC%E3%83%89\t1600\nPrincess Tutu\tPrincess-Tutu\t1600\nOne Punch Man\tOne-Punch-Man\t1600\nSeven Deadly Sins/七つの大罪\tSeven-Deadly-Sins-%E4%B8%83%E3%81%A4%E3%81%AE%E5%A4%A7%E7%BD%AA\t1500\nCardfight!! Vanguard\tCardfight-Vanguard\t1500\nBlood+\tBlood\t1500\nDr. Stone\tDr-Stone\t1500\nDiabolik Lovers\tDiabolik-Lovers\t1500\nFamiliar of Zero\tFamiliar-of-Zero\t1500\nAce of Diamond\tAce-of-Diamond\t1500\n07-Ghost\t07-Ghost\t1400\nNo. 6\tNo-6\t1400\nFinder Series\tFinder-Series\t1300\nMr. Osomatsu\tMr-Osomatsu\t1300\nHakuouki\tHakuouki\t1300\nSnow White with the Red Hair\tSnow-White-with-the-Red-Hair\t1300\nFood Wars! Shokugeki no Souma\tFood-Wars-Shokugeki-no-Souma\t1300\nPretty Cure\tPretty-Cure\t1200\nNoragami\tNoragami\t1200\nSamurai Champloo\tSamurai-Champloo\t1200\nLucky Star\tLucky-Star\t1200\nHamtaro\tHamtaro\t1200\nAzumanga Daioh\tAzumanga-Daioh\t1200\nSamurai Deeper Kyo\tSamurai-Deeper-Kyo\t1200\nChrono Crusade\tChrono-Crusade\t1200\nCaptain Tsubasa\tCaptain-Tsubasa\t1100\nTiger & Bunny\tTiger-Bunny\t1100\nSengoku Basara\tSengoku-Basara\t1100\nHighschool of the Dead\tHighschool-of-the-Dead\t1100\nBlack Clover\tBlack-Clover\t1100\nLittle Witch Academia\tLittle-Witch-Academia\t1100\nAkame ga Kiru\tAkame-ga-Kiru\t1100\nTrinity Blood\tTrinity-Blood\t1100\nBlack Cat\tBlack-Cat\t1100\nHana Yori Dango\tHana-Yori-Dango\t1100\nHowl's Moving Castle\tHowl-s-Moving-Castle\t1100\nSgt. Frog\tSgt-Frog\t1000\nFlame of Recca\tFlame-of-Recca\t1000\nWitch Hunter Robin\tWitch-Hunter-Robin\t1000\nGundam 00\tGundam-00\t1000\nAngel Sanctuary\tAngel-Sanctuary\t999\n009-1\t009-1\t987\nRobotech/Macross\tRobotech-Macross\t930\nOutlaw Star\tOutlaw-Star\t909\nZatch Bell\tZatch-Bell\t894\nDragon Ball\tDragon-Ball\t888\nKill la Kill\tKill-la-Kill\t888\nAngel Beats!\tAngel-Beats\t878\nBlack Lagoon\tBlack-Lagoon\t877\nElfen Lied\tElfen-Lied\t870\nKamichama Karin\tKamichama-Karin\t869\nPsycho-Pass\tPsycho-Pass\t857\nCount Cain: God Child\tCount-Cain-God-Child\t845\nGirls und Panzer\tGirls-und-Panzer\t835\nPet Shop of Horrors\tPet-Shop-of-Horrors\t835\nStrawberry Panic!\tStrawberry-Panic\t834\nGundam UC\tGundam-UC\t826\nMaria-sama ga Miteru\tMaria-sama-ga-Miteru\t826\nClaymore\tClaymore\t816\nDragon Ball GT\tDragon-Ball-GT\t809\nFull Metal Panic\tFull-Metal-Panic\t807\nDarker than Black\tDarker-than-Black\t806\nNura: Rise of the Yokai Clan\tNura-Rise-of-the-Yokai-Clan\t804\nCyborg 009\tCyborg-009\t799\nOh My Goddess!\tOh-My-Goddess\t759\nG-Gundam\tG-Gundam\t757\nAir Gear\tAir-Gear\t755\nNatsume's Book of Friends\tNatsume-s-Book-of-Friends\t751\nDanganronpa: The Animation\tDanganronpa-The-Animation\t742\nRising of the Shield Hero\tRising-of-the-Shield-Hero\t742\nInfinite Stratos\tInfinite-Stratos\t731\nKonoSuba: God's Blessing on This W...\tKonoSuba-God-s-Blessing-on-This-Wonderful-World\t712\nRose of Versailles\tRose-of-Versailles\t706\nMatantei Loki Ragnarok\tMatantei-Loki-Ragnarok\t704\nS.A\tS-A\t681\nDate A Live\tDate-A-Live\t677\nDragon Knights\tDragon-Knights\t673\nClannad\tClannad\t672\nYuruyuri\tYuruyuri\t672\nSpiral\tSpiral\t669\nStrike Witches\tStrike-Witches\t655\nBeelzebub\tBeelzebub\t639\nNANA\tNANA\t620\nYu-Gi-Oh! VRAINS\tYu-Gi-Oh-VRAINS\t615\nSpy x Family\tSpy-x-Family\t609\nTokyo Revengers\tTokyo-Revengers\t605\nCLAMP School Detectives\tCLAMP-School-Detectives\t602\nGate - Jietai Kare no Chi nite, Ka...\tGate-Jietai-Kare-no-Chi-nite-Kaku-Tatakeri\t602\nCaptain Harlock\tCaptain-Harlock\t598\nGokusen\tGokusen\t594\nChobits\tChobits\t589\nKaleido Star\tKaleido-Star\t586\nHana-Kimi\tHana-Kimi\t584\nMermaid Melody Pichi Pichi Pitch\tMermaid-Melody-Pichi-Pichi-Pitch\t573\nFuri Kuri: FLCL\tFuri-Kuri-FLCL\t562\nFull Moon o Sagashite\tFull-Moon-o-Sagashite\t560\nPromised Neverland\tPromised-Neverland\t544\nTwin Princess of Wonder Planet\tTwin-Princess-of-Wonder-Planet\t542\nBerserk\tBerserk\t539\nPrétear\tPr%C3%A9tear\t534\nTo Love Ru\tTo-Love-Ru\t533\nDaa! Daa! Daa!\tDaa-Daa-Daa\t530\nKamisama Kiss\tKamisama-Kiss\t529\nVampire Hunter D\tVampire-Hunter-D\t525\nPrincess Mononoke\tPrincess-Mononoke\t512\nRozen Maiden\tRozen-Maiden\t512\nFuture Diary\tFuture-Diary\t512\nKannazuki no Miko\tKannazuki-no-Miko\t510\nOban Star-Racers\tOban-Star-Racers\t508\nGurren Lagann\tGurren-Lagann\t506\nCat Returns\tCat-Returns\t505\nSekirei\tSekirei\t504\nWallflower\tWallflower\t501\nBig Windup!\tBig-Windup\t500\nLupin III\tLupin-III\t496\nKarneval\tKarneval\t494\nNabari no Ou\tNabari-no-Ou\t484\nPeacemaker Kurogane\tPeacemaker-Kurogane\t476\nMagic Kaito\tMagic-Kaito\t475\nYowamushi Pedal\tYowamushi-Pedal\t474\nTyrant Falls in Love\tTyrant-Falls-in-Love\t471\nInitial D\tInitial-D\t471\nGunslinger Girl\tGunslinger-Girl\t470\nBrothers Conflict\tBrothers-Conflict\t461\nMajin Tantei Nōgami Neuro\tMajin-Tantei-N%C5%8Dgami-Neuro\t454\nItazura na Kiss\tItazura-na-Kiss\t454\nAldnoah Zero\tAldnoah-Zero\t446\nIdiots, Tests, and Summoned Beasts\tIdiots-Tests-and-Summoned-Beasts\t445\nBaccano!\tBaccano\t444\nEureka Seven\tEureka-Seven\t434\nSound! Euphonium\tSound-Euphonium\t434\nBetrayal Knows My Name\tBetrayal-Knows-My-Name\t432\nSaiunkoku Monogatari\tSaiunkoku-Monogatari\t429\nDaily Life with a Monster Girl\tDaily-Life-with-a-Monster-Girl\t428\nNoir\tNoir\t417\nBanana Fish\tBanana-Fish\t417\nKodomo No Omocha\tKodomo-No-Omocha\t412\nCitrus\tCitrus\t410\nSamurai 7\tSamurai-7\t408\nToradora!\tToradora\t400\nDemon Diary\tDemon-Diary\t397\nBeastars\tBeastars\t396\nMegami Kouhosei\tMegami-Kouhosei\t396\nRiddle Story of Devil\tRiddle-Story-of-Devil\t395\nAyashi no Ceres\tAyashi-no-Ceres\t394\nDevil is a Part-Timer\tDevil-is-a-Part-Timer\t392\nBig O\tBig-O\t389\nDream-Colored Pastry Chef\tDream-Colored-Pastry-Chef\t383\nLegal Drug\tLegal-Drug\t380\nMedabots\tMedabots\t379\nBubblegum Crisis\tBubblegum-Crisis\t378\nGatchaman\tGatchaman\t373\nLovely Complex\tLovely-Complex\t371\nQuintessential Quintuplets\tQuintessential-Quintuplets\t370\nOjamajo Doremi\tOjamajo-Doremi\t369\nGhost in the Shell\tGhost-in-the-Shell\t367\nMÄR\tM%C3%84R\t367\nSchool Rumble\tSchool-Rumble\t360\nServamp\tServamp\t355\nVandread\tVandread\t351\nHyouka\tHyouka\t347\nMaquia - When the Promised Flower ...\tMaquia-When-the-Promised-Flower-Blooms\t344\nKimi ni Todoke: From Me to You\tKimi-ni-Todoke-From-Me-to-You\t344\nBanG Dream\tBanG-Dream\t344\nYour Lie in April\tYour-Lie-in-April\t338\nStigma of the Wind\tStigma-of-the-Wind\t338\nMonthly Girls' Nozaki-kun\tMonthly-Girls-Nozaki-kun\t337\n16 Life\t16-Life\t335\nRave Master\tRave-Master\t335\nHell Girl\tHell-Girl\t333\nSorcerer Hunters\tSorcerer-Hunters\t328\nKamikaze Kaitou Jeanne\tKamikaze-Kaitou-Jeanne\t327\nMonster Girl Encyclopedia\tMonster-Girl-Encyclopedia\t326\nAstro Boy\tAstro-Boy\t325\nBlack★Rock Shooter\tBlack-Rock-Shooter\t323\nSenki Zesshou Symphogear\tSenki-Zesshou-Symphogear\t314\nGALS!\tGALS\t312\nMob Psycho 100\tMob-Psycho-100\t311\nScryed\tScryed\t310\nBattle of the Planets\tBattle-of-the-Planets\t308\nDeadman Wonderland\tDeadman-Wonderland\t305\nShiki\tShiki\t304\nClassroom of the Elite\tClassroom-of-the-Elite\t299\nAi no Kusabi\tAi-no-Kusabi\t298\nTactics\tTactics\t297\nShakugan no Shana\tShakugan-no-Shana\t296\nAngelic Layer\tAngelic-Layer\t294\nBoruto: Naruto Next Generations\tBoruto-Naruto-Next-Generations\t293\nKenichi the Mightiest Disciple\tKenichi-the-Mightiest-Disciple\t292\nIrregular at Magic High School\tIrregular-at-Magic-High-School\t291\nThat Time I Got Reincarnated as a ...\tThat-Time-I-Got-Reincarnated-as-a-Slime\t290\nDogs\tDogs\t289\nWorld God Only Knows\tWorld-God-Only-Knows\t289\nYoujo Senki: Saga of Tanya the Evi...\tYoujo-Senki-Saga-of-Tanya-the-Evil\t284\nDinosaur King\tDinosaur-King\t282\nRevue Starlight\tRevue-Starlight\t281\nSchool Days\tSchool-Days\t279\nSteins;Gate\tSteins-Gate\t277\nTokyo Babylon\tTokyo-Babylon\t267\nDoraemon\tDoraemon\t267\nSaint Tail\tSaint-Tail\t265\nDarling in the FranXX\tDarling-in-the-FranXX\t264\nFinal Fantasy: Unlimited\tFinal-Fantasy-Unlimited\t264\nFuture Card Buddyfight\tFuture-Card-Buddyfight\t260\nCute High Earth Defense Club Love\tCute-High-Earth-Defense-Club-Love\t258\nSukisho\tSukisho\t256\nNisekoi: False Love\tNisekoi-False-Love\t255\nChainsaw Man\tChainsaw-Man\t254\nRead or Die\tRead-or-Die\t254\nNodame Cantabile\tNodame-Cantabile\t254\nCity Hunter\tCity-Hunter\t252\nPanty & Stocking with Garterbelt\tPanty-Stocking-with-Garterbelt\t252\nSerial Experiments Lain\tSerial-Experiments-Lain\t252\nHayate the Combat Butler\tHayate-the-Combat-Butler\t250\nVampire Princess Miyu\tVampire-Princess-Miyu\t250\nMonochrome Factor\tMonochrome-Factor\t247\nSket Dance\tSket-Dance\t244\nMarmalade Boy\tMarmalade-Boy\t243\nTwelve Kingdoms\tTwelve-Kingdoms\t234\nDarkstalkers\tDarkstalkers\t230\nParadise Kiss\tParadise-Kiss\t229\nSakura Wars\tSakura-Wars\t225\nKekkaishi\tKekkaishi\t225\nKamigami No Asobi\tKamigami-No-Asobi\t224\nGuilty Crown\tGuilty-Crown\t224\nAnother\tAnother\t222\nFrom Eroica With Love\tFrom-Eroica-With-Love\t221\nKarin/Chibi Vampire\tKarin-Chibi-Vampire\t221\nGoblin Slayer\tGoblin-Slayer\t220\nSpice and Wolf\tSpice-and-Wolf\t219\nToriko\tToriko\t215\nWorld Trigger\tWorld-Trigger\t215\nMy Next Life as a Villainess: All ...\tMy-Next-Life-as-a-Villainess-All-Routes-Lead-to-Doom\t211\nSorceror Stabber Orphen\tSorceror-Stabber-Orphen\t209\nDisastrous Life of Saiki K.\tDisastrous-Life-of-Saiki-K\t209\nMy Little Sister Can't Be This Cut...\tMy-Little-Sister-Can-t-Be-This-Cute\t208\nPeach Girl\tPeach-Girl\t208\nTsukihime\tTsukihime\t207\nMars\tMars\t205\nTakumi-kun Series\tTakumi-kun-Series\t204\nLast Exile\tLast-Exile\t203\nHis and Her Circumstances\tHis-and-Her-Circumstances\t202\nTerror in Resonance\tTerror-in-Resonance\t202\nStarblazers\tStarblazers\t201\nDetective School Q\tDetective-School-Q\t200\nMacross Frontier\tMacross-Frontier\t198\nBeyond the Boundary\tBeyond-the-Boundary\t197\nToilet-Bound Hanako-kun\tToilet-Bound-Hanako-kun\t196\nZombie-Loan\tZombie-Loan\t196\nAmnesia\tAmnesia\t195\nPrincess Princess\tPrincess-Princess\t195\nLetter Bee\tLetter-Bee\t192\nNightwalker\tNightwalker\t191\nCells at Work\tCells-at-Work\t191\nUltra Maniac\tUltra-Maniac\t191\nSonic X\tSonic-X\t190\nUrusei Yatsura\tUrusei-Yatsura\t190\nChihayafuru\tChihayafuru\t190\nSpeed Racer\tSpeed-Racer\t190\nCrescent Moon\tCrescent-Moon\t188\nAncient Magus' Bride\tAncient-Magus-Bride\t187\nMonster\tMonster\t187\nBeauty Pop\tBeauty-Pop\t186\nWild Adapter/Executive Committee\tWild-Adapter-Executive-Committee\t185\nCode Breaker\tCode-Breaker\t184\nKuroinu: Kedakaki Seijo wa Hakudak...\tKuroinu-Kedakaki-Seijo-wa-Hakudaku-ni-Somaru\t183\nGangsta.\tGangsta\t181\nMushoku Tensei: Jobless Reincarnat...\tMushoku-Tensei-Jobless-Reincarnation\t180\nMunto\tMunto\t179\nRomeo × Juliet\tRomeo-Juliet\t179\nCase Study of Vanitas\tCase-Study-of-Vanitas\t178\nTogainu no Chi\tTogainu-no-Chi\t177\nLog Horizon\tLog-Horizon\t176\nBakuman\tBakuman\t176\nElectric Shock Daisy\tElectric-Shock-Daisy\t176\nMy Little Monster\tMy-Little-Monster\t176\nWelcome to Demon School! Iruma-kun\tWelcome-to-Demon-School-Iruma-kun\t176\nUltimate Muscle\tUltimate-Muscle\t175\nShinzo\tShinzo\t175\nBobobo-bo Bo-bobo\tBobobo-bo-Bo-bobo\t175\nGorgeous Carat\tGorgeous-Carat\t173\nYakitate! Japan\tYakitate-Japan\t170\nHarukanaru Toki no Naka De\tHarukanaru-Toki-no-Naka-De\t169\nBeyblade Burst\tBeyblade-Burst\t168\nAikatsu\tAikatsu\t166\nFreezing\tFreezing\t165\nStarmyu\tStarmyu\t165\nViolet Evergarden\tViolet-Evergarden\t161\nLaw of Ueki\tLaw-of-Ueki\t161\nNo Matter How I Look at It, It's Y...\tNo-Matter-How-I-Look-at-It-It-s-You-Guys-Fault-I-m-Not-Popular\t160\nBurst Angel\tBurst-Angel\t160\nHamatora\tHamatora\t159\nValvrave the Liberator\tValvrave-the-Liberator\t156\nVampire Game\tVampire-Game\t155\nOkane ga Nai\tOkane-ga-Nai\t155\nPita Ten\tPita-Ten\t153\nMushishi\tMushishi\t152\nBlue Lock\tBlue-Lock\t151\nBattle B-Daman\tBattle-B-Daman\t150\nHeroic Legend of Arslan\tHeroic-Legend-of-Arslan\t149\nBlack Blood Brothers\tBlack-Blood-Brothers\t148\nInu x Boku SS\tInu-x-Boku-SS\t147\nTenjho Tenge\tTenjho-Tenge\t147\nGinga series\tGinga-series\t147\nAbsolute Boyfriend\tAbsolute-Boyfriend\t147\nTsukiuta. THE ANIMATION\tTsukiuta-THE-ANIMATION\t145\nGuyver\tGuyver\t145\nYour Name.\tYour-Name\t144\nYou and Me.\tYou-and-Me\t143\nSD Gundam\tSD-Gundam\t143\nMiss Kobayashi's Dragon Maid\tMiss-Kobayashi-s-Dragon-Maid\t142\nTsuritama\tTsuritama\t142\nAnoHana\tAnoHana\t142\nEdens Zero\tEdens-Zero\t141\nSpider Riders\tSpider-Riders\t141\nI'll Generation Basket\tI-ll-Generation-Basket\t140\nHeaven's Lost Property\tHeaven-s-Lost-Property\t140\nBrave Saga\tBrave-Saga\t140\nA.I. Love You\tA-I-Love-You\t139\nA Certain Scientific Railgun\tA-Certain-Scientific-Railgun\t138\nYu-Gi-Oh! SEVENS\tYu-Gi-Oh-SEVENS\t138\nA Lull in the Sea\tA-Lull-in-the-Sea\t137\nGankutsuou: Count of Monte Cristo\tGankutsuou-Count-of-Monte-Cristo\t137\nRagnarok\tRagnarok\t136\nJuvenile Orion\tJuvenile-Orion\t136\nExcel Saga\tExcel-Saga\t135\nAkira\tAkira\t133\nKaguya-sama: Love is War\tKaguya-sama-Love-is-War\t133\nEminence in Shadow\tEminence-in-Shadow\t133\nHoney and Clover\tHoney-and-Clover\t132\nSK8 the Infinity\tSK8-the-Infinity\t131\nFrieren: Beyond Journey's End\tFrieren-Beyond-Journey-s-End\t131\nGTO\tGTO\t130\nUltimo\tUltimo\t128\nMakai Ouji: Devils and Realist\tMakai-Ouji-Devils-and-Realist\t128\nOshi no Ko\tOshi-no-Ko\t128\nGantz\tGantz\t127\nHoshin Engi\tHoshin-Engi\t127\nErgo Proxy\tErgo-Proxy\t126\nAo Haru Ride\tAo-Haru-Ride\t126\nJoker Game\tJoker-Game\t126\nBlue Seed\tBlue-Seed\t126\nBNA\tBNA\t126\nEvillious Chronicles\tEvillious-Chronicles\t123\nRoyal Tutor\tRoyal-Tutor\t123\nNo Game, No Life\tNo-Game-No-Life\t123\nBlood Blockade Battlefront\tBlood-Blockade-Battlefront\t123\nIDOLiSH7\tIDOLiSH7\t122\nSaki\tSaki\t122\nDaytime Shooting Star\tDaytime-Shooting-Star\t122\nMoriarty the Patriot\tMoriarty-the-Patriot\t122\nGakuen Heaven\tGakuen-Heaven\t120\nProblem Children Are Coming from A...\tProblem-Children-Are-Coming-from-Another-World-Aren-t-They\t119\nUma Musume Pretty Derby\tUma-Musume-Pretty-Derby\t119\nWolf Children\tWolf-Children\t117\nMobile Suit Gundam: Iron-Blooded O...\tMobile-Suit-Gundam-Iron-Blooded-Orphans\t117\nMetropolis\tMetropolis\t117\nSaber Marionette J\tSaber-Marionette-J\t117\nMirage of Blaze\tMirage-of-Blaze\t116\nAlice 19th\tAlice-19th\t116\nSimoun\tSimoun\t116\nGalaxy Angel\tGalaxy-Angel\t115\nCampione!\tCampione\t113\nWhistle!\tWhistle\t113\nRIN-NE\tRIN-NE\t113\nQueen's Blade\tQueen-s-Blade\t112\nKakegurui, Compulsive Gambler\tKakegurui-Compulsive-Gambler\t112\nAggressive Retsuko\tAggressive-Retsuko\t112\nLove, Chunibyo & Other Delusions!\tLove-Chunibyo-Other-Delusions\t111\nGatekeepers\tGatekeepers\t111\nYotsuba to!\tYotsuba-to\t110\nHot Gimmick\tHot-Gimmick\t109\nRecord of Lodoss War\tRecord-of-Lodoss-War\t109\nFafner in the Azure\tFafner-in-the-Azure\t109\nApothecary Diaries\tApothecary-Diaries\t109\nTaimanin Asagi\tTaimanin-Asagi\t108\nLibrary War\tLibrary-War\t107\nNadesico\tNadesico\t106\nZombie Land Saga\tZombie-Land-Saga\t106\nMobile Suit Gundam: The Witch from...\tMobile-Suit-Gundam-The-Witch-from-Mercury\t106\n20th Century Boys\t20th-Century-Boys\t105\nSamurai Pizza Cats\tSamurai-Pizza-Cats\t105\nGungrave\tGungrave\t105\nMoribito - Guardian of the Spirit\tMoribito-Guardian-of-the-Spirit\t105\nSayonara Zetsubo Sensei\tSayonara-Zetsubo-Sensei\t104\nLove Mode\tLove-Mode\t104\n5 Centimeters Per Second\t5-Centimeters-Per-Second\t103\nDanball Senki\tDanball-Senki\t102\nGundam Build Fighters\tGundam-Build-Fighters\t101\nAccel World\tAccel-World\t101\nBloom Into You\tBloom-Into-You\t101\nBlade of the Immortal\tBlade-of-the-Immortal\t100\nIGPX\tIGPX\t99\nShuffle!\tShuffle\t99\nMedaka Box\tMedaka-Box\t99\nGosick\tGosick\t99\nLiar Game\tLiar-Game\t99\nAKB0048\tAKB0048\t98\nRent-a-Girlfriend\tRent-a-Girlfriend\t98\nQwaser of Stigmata\tQwaser-of-Stigmata\t96\nErased\tErased\t95\nHaibane Renmei\tHaibane-Renmei\t94\nLegend of the Legendary Heroes\tLegend-of-the-Legendary-Heroes\t94\nKaikan Phrase\tKaikan-Phrase\t94\nKomi Can't Communicate\tKomi-Can-t-Communicate\t93\nDevilman\tDevilman\t92\nLegend of Galactic Heroes\tLegend-of-Galactic-Heroes\t92\nMamotte! Lollipop\tMamotte-Lollipop\t92\nKobato\tKobato\t91\nKino's Journey\tKino-s-Journey\t91\nCrush Gear Turbo\tCrush-Gear-Turbo\t90\nFlint: The Time Detective\tFlint-The-Time-Detective\t90\nAoharu x Machinegun\tAoharu-x-Machinegun\t90\nMaria Holic\tMaria-Holic\t89\nPlease don't bully me, Nagatoro\tPlease-don-t-bully-me-Nagatoro\t89\nYuki Yuna is a Hero\tYuki-Yuna-is-a-Hero\t89\nGakuen Babysitters\tGakuen-Babysitters\t89\nMawaru Penguindrum\tMawaru-Penguindrum\t89\nHaganai: I don't have many friends\tHaganai-I-don-t-have-many-friends\t87\nArcana Famiglia\tArcana-Famiglia\t86\nHere is Greenwood\tHere-is-Greenwood\t86\nBarakamon\tBarakamon\t85\nYou're Under Arrest\tYou-re-Under-Arrest\t85\nNausicaa of the Valley of the Wind\tNausicaa-of-the-Valley-of-the-Wind\t85\nImmortal Rain\tImmortal-Rain\t85\nHozuki's Coolheadedness\tHozuki-s-Coolheadedness\t84\nCrayon Shin chan\tCrayon-Shin-chan\t84\nSaber Rider and the Star Sheriffs\tSaber-Rider-and-the-Star-Sheriffs\t84\nFire Force\tFire-Force\t83\nKiss of the Rose Princess\tKiss-of-the-Rose-Princess\t83\nPonyo\tPonyo\t83\nTrapped in a Dating Sim: The World...\tTrapped-in-a-Dating-Sim-The-World-of-Otome-Games-is-Tough-for-Mobs\t83\nTwin Star Exorcists\tTwin-Star-Exorcists\t83\nGiven\tGiven\t83\nWedding Peach\tWedding-Peach\t83\nSelector Infected Wixoss\tSelector-Infected-Wixoss\t83\nOff*Beat\tOff-Beat\t83\nNobuta wo Produce\tNobuta-wo-Produce\t81\nRed River\tRed-River\t81\nPsychic Detective Yakumo\tPsychic-Detective-Yakumo\t81\nAIR\tAIR\t81\nHatsune Mix\tHatsune-Mix\t81\nGinban Kaleidoscope\tGinban-Kaleidoscope\t81\nDeath Parade\tDeath-Parade\t80\nDuel Masters\tDuel-Masters\t80\nShadowverse/シャドウバース\tShadowverse-%E3%82%B7%E3%83%A3%E3%83%89%E3%82%A6%E3%83%90%E3%83%BC%E3%82%B9\t79\nParanoia Agent\tParanoia-Agent\t79\nBakemonogatari\tBakemonogatari\t79\nGentlemen's Alliance Cross\tGentlemen-s-Alliance-Cross\t79\nSenyu\tSenyu\t79\nPretty Rhythm\tPretty-Rhythm\t78\nOresama Teacher\tOresama-Teacher\t78\nCANAAN\tCANAAN\t78\nKatana Maidens: Toji no Miko\tKatana-Maidens-Toji-no-Miko\t78\nAnime Sanjushi\tAnime-Sanjushi\t77\nBuso Renkin\tBuso-Renkin\t77\nMononoke\tMononoke\t77\nRecord of Ragnarok\tRecord-of-Ragnarok\t76\nCastle in the Sky\tCastle-in-the-Sky\t76\n86: Eighty Six\t86-Eighty-Six\t76\nBrave 10\tBrave-10\t76\nParasyte\tParasyte\t76\nTeknoman\tTeknoman\t75\nAjin: Demi-Human\tAjin-Demi-Human\t75\nPlease Save My Earth\tPlease-Save-My-Earth\t75\nHokuto No Ken\tHokuto-No-Ken\t74\nHorimiya\tHorimiya\t74\nKiddy Grade\tKiddy-Grade\t73\nWorld is Still Beautiful\tWorld-is-Still-Beautiful\t73\nArifureta: From Commonplace to Wor...\tArifureta-From-Commonplace-to-World-s-Strongest\t73\nSaint Beast\tSaint-Beast\t73\nMeruPuri\tMeruPuri\t73\nGregory Horror Show\tGregory-Horror-Show\t72\n+C: Sword and Cornett\tC-Sword-and-Cornett\t72\nArpeggio of Blue Steel\tArpeggio-of-Blue-Steel\t72\nShonen Onmyouji\tShonen-Onmyouji\t72\nHigh School\tHigh-School\t72\nPrincess Resurrection\tPrincess-Resurrection\t71\nTeasing Master Takagi-san\tTeasing-Master-Takagi-san\t71\nSamurai Flamenco\tSamurai-Flamenco\t71\nBlack Jack\tBlack-Jack\t70\nKuragehime\tKuragehime\t70\nKiba\tKiba\t70\nAlice in Borderland\tAlice-in-Borderland\t69\nNanbaka\tNanbaka\t69\nClover\tClover\t68\nNORA: The Last Chronicle of Devild...\tNORA-The-Last-Chronicle-of-Devildom\t68\nCross Ange: Rondo of Angel and Dra...\tCross-Ange-Rondo-of-Angel-and-Dragon\t68\nWish\tWish\t68\nToward the Terra\tToward-the-Terra\t68\nDandadan\tDandadan\t67\nDi Gi Charat\tDi-Gi-Charat\t67\nKikaider\tKikaider\t67\nEl Hazard\tEl-Hazard\t67\nEarthian\tEarthian\t67\nMeine Liebe\tMeine-Liebe\t67\nKizuna\tKizuna\t67\nGirl who Leapt Through Time\tGirl-who-Leapt-Through-Time\t67\nBasilisk\tBasilisk\t67\nKabaneri of the Iron Fortress\tKabaneri-of-the-Iron-Fortress\t67\nBeck\tBeck\t67\nFlower and the Demon\tFlower-and-the-Demon\t66\nCantarella\tCantarella\t66\nMujin Wakusei Survive\tMujin-Wakusei-Survive\t66\nBattle Vixens\tBattle-Vixens\t66\nBlast of Tempest\tBlast-of-Tempest\t66\nDororo\tDororo\t66\nSummer Wars\tSummer-Wars\t65\nKill Me Kiss Me\tKill-Me-Kiss-Me\t65\nLove Pistols\tLove-Pistols\t65\nOkami-San and Her Seven Companions\tOkami-San-and-Her-Seven-Companions\t65\nGunSmith Cats\tGunSmith-Cats\t65\nViolinist of Hameln\tViolinist-of-Hameln\t65\nJuuni Taisen\tJuuni-Taisen\t65\nCasshan: Robot Hunter\tCasshan-Robot-Hunter\t64\nVassalord\tVassalord\t64\n3x3 Eyes\t3x3-Eyes\t64\nEerie Queerie\tEerie-Queerie\t64\nArrietty\tArrietty\t64\nKiki's Delivery Service\tKiki-s-Delivery-Service\t63\nBlack Bullet\tBlack-Bullet\t63\nKitchen Princess\tKitchen-Princess\t63\nBlack Bird\tBlack-Bird\t63\nDirty Pair\tDirty-Pair\t63\nBlood Lad\tBlood-Lad\t63\nW Juliet\tW-Juliet\t62\nEarl and the Fairy\tEarl-and-the-Fairy\t62\nRecord of Grancrest War\tRecord-of-Grancrest-War\t61\nHigh School Debut\tHigh-School-Debut\t61\nFighter\tFighter\t61\nCharlotte\tCharlotte\t61\nEden of The East\tEden-of-The-East\t61\nIsekai Quartet\tIsekai-Quartet\t61\nTokyo Majin Gakuen Kenpucho: Tou\tTokyo-Majin-Gakuen-Kenpucho-Tou\t61\nLand of the Lustrous\tLand-of-the-Lustrous\t61\nUntil Death Do Us Part\tUntil-Death-Do-Us-Part\t60\nPrince of Stride: Alternative\tPrince-of-Stride-Alternative\t60\nGirl Got Game\tGirl-Got-Game\t59\nBastard!!\tBastard\t59\nEl Cazador de la Bruja\tEl-Cazador-de-la-Bruja\t59\nJapan Summons\tJapan-Summons\t59\nKaze Hikaru\tKaze-Hikaru\t58\nHaifuri\tHaifuri\t58\nSay I love You\tSay-I-love-You\t58\nRahXephon\tRahXephon\t57\nNichijou\tNichijou\t57\nHands Off!\tHands-Off\t57\nWhisper of the Heart\tWhisper-of-the-Heart\t57\nFighting Spirit\tFighting-Spirit\t56\nLudwig Kakumei\tLudwig-Kakumei\t56\nKirarin Revolution\tKirarin-Revolution\t55\nOrange\tOrange\t55\nChrome Shelled Regios\tChrome-Shelled-Regios\t55\nAquarion\tAquarion\t55\nGachiakuta\tGachiakuta\t55\nSchool-Live!\tSchool-Live\t55\nDemon Ororon\tDemon-Ororon\t54\nVinland Saga\tVinland-Saga\t54\nCyberpunk: Edgerunners\tCyberpunk-Edgerunners\t54\nNight School\tNight-School\t54\nPet Girl of Sakurasou\tPet-Girl-of-Sakurasou\t54\nRG Veda\tRG-Veda\t54\n11eyes\t11eyes\t54\nSasamekikoto\tSasamekikoto\t53\nInto the Forest of Fireflies' Ligh...\tInto-the-Forest-of-Fireflies-Light\t53\nHaru wo Daite Ita\tHaru-wo-Daite-Ita\t53\n9 Lives\t9-Lives\t53\nBlue Submarine No. 6\tBlue-Submarine-No-6\t53\nGunnm/Battle Angel\tGunnm-Battle-Angel\t53\nBaki the Grappler\tBaki-the-Grappler\t53\nIchigo 100%\tIchigo-100\t52\nLove Stage!!\tLove-Stage\t52\nZetsuai/Bronze\tZetsuai-Bronze\t52\nAria the Scarlet Ammo\tAria-the-Scarlet-Ammo\t52\nNoein\tNoein\t52\nGirls Bravo\tGirls-Bravo\t51\nHungry Heart\tHungry-Heart\t51\nKara no Kyōkai\tKara-no-Ky%C5%8Dkai\t51\nKanon\tKanon\t51\nMissions of Love\tMissions-of-Love\t51\nStar Driver\tStar-Driver\t51\nKiss Him, Not Me\tKiss-Him-Not-Me\t51\nFrom the New World\tFrom-the-New-World\t51\nKing of Bandit Jing\tKing-of-Bandit-Jing\t51\nNeedless\tNeedless\t50\nBocchi the Rock!\tBocchi-the-Rock\t50\nAkazukin Chacha\tAkazukin-Chacha\t50\nBlood-C\tBlood-C\t50\nMillionaire Detective\tMillionaire-Detective\t50\nGhost Stories\tGhost-Stories\t50\nPsyren\tPsyren\t50\nOnly the Ring Finger Knows\tOnly-the-Ring-Finger-Knows\t49\nRecord of a Fallen Vampire\tRecord-of-a-Fallen-Vampire\t49\nImadoki\tImadoki\t49\nAshita no Nadja\tAshita-no-Nadja\t49\nMysterious Joker\tMysterious-Joker\t48\nLe Chevalier D'Eon\tLe-Chevalier-D-Eon\t48\nGarasu no Kamen\tGarasu-no-Kamen\t48\nLycoris Recoil\tLycoris-Recoil\t48\nDance with Devils\tDance-with-Devils\t48\nGUNxSWORD\tGUNxSWORD\t47\nMy Neighbor Totoro\tMy-Neighbor-Totoro\t47\nSeto no Hanayome\tSeto-no-Hanayome\t47\nWitchblade Takeru\tWitchblade-Takeru\t47\nNightmare Inspector: Yumekui Kenbu...\tNightmare-Inspector-Yumekui-Kenbun\t47\nMy Dress-Up Darling\tMy-Dress-Up-Darling\t46\nShiritsu Horitsuba Gakuen\tShiritsu-Horitsuba-Gakuen\t46\nKemono Friends\tKemono-Friends\t46\nFaster than a Kiss\tFaster-than-a-Kiss\t46\nSugar Sugar Rune\tSugar-Sugar-Rune\t46\nSensitive Pornograph\tSensitive-Pornograph\t46\nFrom Far Away\tFrom-Far-Away\t46\nAishiteruze Baby\tAishiteruze-Baby\t46\nDaily Lives of High School Boys\tDaily-Lives-of-High-School-Boys\t46\nKaze to Ki no Uta\tKaze-to-Ki-no-Uta\t45\nIchigo Mashimaro\tIchigo-Mashimaro\t45\nShow By Rock!!\tShow-By-Rock\t45\nHeat Guy J\tHeat-Guy-J\t45\nMorose Mononokean\tMorose-Mononokean\t44\nWorking!!\tWorking\t44\nGenerator Gawl\tGenerator-Gawl\t44\nTokyo Crazy Paradise\tTokyo-Crazy-Paradise\t44\nMuhyo & Roji\tMuhyo-Roji\t44\nAcchi Kocchi\tAcchi-Kocchi\t44\nKakuriyo: Bed and Breakfast for Sp...\tKakuriyo-Bed-and-Breakfast-for-Spirits\t44\nUtawarerumono\tUtawarerumono\t44\nKaiji\tKaiji\t44\nCross Over\tCross-Over\t43\nPhantom ~Requiem for the Phantom~\tPhantom-Requiem-for-the-Phantom\t43\nAscendance of a Bookworm\tAscendance-of-a-Bookworm\t43\nMade in Abyss\tMade-in-Abyss\t43\nUshio and Tora\tUshio-and-Tora\t43\nDemon God Child Zenki\tDemon-God-Child-Zenki\t43\nMacross 7\tMacross-7\t43\nLaughing Under the Clouds\tLaughing-Under-the-Clouds\t43\nPlease Teacher!\tPlease-Teacher\t43\nB-Project: Kodo Ambitious\tB-Project-Kodo-Ambitious\t42\nTamako Market\tTamako-Market\t42\nIzetta: The Last Witch\tIzetta-The-Last-Witch\t42\nScrapped Princess\tScrapped-Princess\t42\nMaiden Rose\tMaiden-Rose\t42\n1001 Knights\t1001-Knights\t42\nPrincess Nine\tPrincess-Nine\t42\nKingdom\tKingdom\t42\nIs This a Zombie?\tIs-This-a-Zombie\t41\nIs the Order a Rabbit?\tIs-the-Order-a-Rabbit\t41\nGrand Guignol Orchestra\tGrand-Guignol-Orchestra\t41\nStrike the Blood\tStrike-the-Blood\t41\nAntique Bakery\tAntique-Bakery\t41\nAfter School Nightmare\tAfter-School-Nightmare\t41\nGegege no Kitarou\tGegege-no-Kitarou\t41\nZombie Powder\tZombie-Powder\t41\nMazinger Z\tMazinger-Z\t40\nMadlax\tMadlax\t40\nBookmark of Demise Project\tBookmark-of-Demise-Project\t40\nSilver Diamond\tSilver-Diamond\t40\nSister Princess\tSister-Princess\t39\nWolf Girl and Black Prince\tWolf-Girl-and-Black-Prince\t39\nJormungand\tJormungand\t39\nProject A-Ko\tProject-A-Ko\t39\nMagical DoReMi\tMagical-DoReMi\t39\nClassicaLoid\tClassicaLoid\t39\nHakkenden: Eight Dogs of the East\tHakkenden-Eight-Dogs-of-the-East\t39\nNobunagun\tNobunagun\t39\nVampire Doll\tVampire-Doll\t39\nSwitch\tSwitch\t38\nKyoshiro to Towa no Sora\tKyoshiro-to-Towa-no-Sora\t38\nAppleseed\tAppleseed\t38\nDrifters\tDrifters\t38\nNight Head Genesis\tNight-Head-Genesis\t38\nDance In The Vampire Bund\tDance-In-The-Vampire-Bund\t38\nMidori Days\tMidori-Days\t38\nAria\tAria\t38\nMacross Delta\tMacross-Delta\t38\nMahou Tsukai Tai\tMahou-Tsukai-Tai\t38\nAlive\tAlive\t37\nHidamari Sketch\tHidamari-Sketch\t37\nKeijo\tKeijo\t37\nGirl Friends\tGirl-Friends\t37\nKono Oto Tomare! Sounds of Life\tKono-Oto-Tomare-Sounds-of-Life\t37\n7 Seeds\t7-Seeds\t37\nWeathering with You\tWeathering-with-You\t37\nRe:Creators\tRe-Creators\t37\nMy Happy Marriage\tMy-Happy-Marriage\t37\nKocchi Muite! Miiko\tKocchi-Muite-Miiko\t37\nSpriggan\tSpriggan\t37\nGaoGaiGar\tGaoGaiGar\t36\nSpace Dandy\tSpace-Dandy\t36\nBrigadoon\tBrigadoon\t36\nMysterious Cities Of Gold\tMysterious-Cities-Of-Gold\t36\n15: Meisetsu Kougyou Koukou Rugby ...\t15-Meisetsu-Kougyou-Koukou-Rugby-Bu\t36\nRascal Does Not Dream of Bunny Gir...\tRascal-Does-Not-Dream-of-Bunny-Girl-Senpai\t36\nCandy Boy\tCandy-Boy\t36\n100 Girlfriends Who Really, Really...\t100-Girlfriends-Who-Really-Really-Really-Really-Really-Love-You\t36\nHiiro no Kakera\tHiiro-no-Kakera\t35\nPromare\tPromare\t35\nEmma: A Victorian Romance\tEmma-A-Victorian-Romance\t35\nPumpkin Scissors\tPumpkin-Scissors\t35\nA Silent Voice\tA-Silent-Voice\t35\nSaikano\tSaikano\t35\nGhost Hound\tGhost-Hound\t35\nBlue Gender\tBlue-Gender\t35\nPatlabor\tPatlabor\t34\nCrows\tCrows\t34\nKatanagatari\tKatanagatari\t34\nGa-Rei\tGa-Rei\t34\nVictory Kickoff!!\tVictory-Kickoff\t34\nPapa to Kiss in the Dark\tPapa-to-Kiss-in-the-Dark\t34\nGenshiken\tGenshiken\t34\nBeast Master\tBeast-Master\t34\nMy Love Story!!\tMy-Love-Story\t33\nHayate x Blade\tHayate-x-Blade\t33\nWe Never Learn\tWe-Never-Learn\t33\nKiss x Sis\tKiss-x-Sis\t33\nNew Game!\tNew-Game\t33\nShadow Skill\tShadow-Skill\t33\nBokurano\tBokurano\t33\nHe is My Master\tHe-is-My-Master\t33\nOne Week Friends\tOne-Week-Friends\t33\nB'tX\tB-tX\t33\nTwittering Birds Never Fly\tTwittering-Birds-Never-Fly\t33\nAre You Alice?\tAre-You-Alice\t33\nElemental Gelade\tElemental-Gelade\t33\nMaken-Ki!\tMaken-Ki\t33\nAll Out!!\tAll-Out\t33\nMirmo Zibang!\tMirmo-Zibang\t33\nKimagure Orange Road\tKimagure-Orange-Road\t33\nSilent Mobius\tSilent-Mobius\t32\nReturn to Labyrinth\tReturn-to-Labyrinth\t32\nAquarion Evol\tAquarion-Evol\t32\nShamanic Princess\tShamanic-Princess\t32\nWandering Witch: The Journey of El...\tWandering-Witch-The-Journey-of-Elaina\t32\nGatekeepers 21\tGatekeepers-21\t32\nSo I'm a Spider, So What?\tSo-I-m-a-Spider-So-What\t32\nPriPara\tPriPara\t32\nDog Days\tDog-Days\t32\nBlue Dragon\tBlue-Dragon\t32\nKiznaiver\tKiznaiver\t32\nMinami-ke\tMinami-ke\t32\nSeimaden\tSeimaden\t32\nIn Another World With My Smartphon...\tIn-Another-World-With-My-Smartphone\t31\nHitorijime My Hero\tHitorijime-My-Hero\t31\nVenus Versus Virus\tVenus-Versus-Virus\t31\nMajikoi - Oh! Samurai Girls!\tMajikoi-Oh-Samurai-Girls\t31\nWarui Koto Shitai\tWarui-Koto-Shitai\t31\nMaburaho\tMaburaho\t31\nPsychic Squad\tPsychic-Squad\t31\nMagical Girl Raising Project\tMagical-Girl-Raising-Project\t31\nDolls\tDolls\t31\nDazzle\tDazzle\t31\nDevil & Devil\tDevil-Devil\t31\nGrimgar of Fantasy and Ash\tGrimgar-of-Fantasy-and-Ash\t31\nHello Kitty\tHello-Kitty\t30\nAngel Blade\tAngel-Blade\t30\nWanna Be the Strongest in the Worl...\tWanna-Be-the-Strongest-in-the-World\t30\nLa Esperança\tLa-Esperan%C3%A7a\t30\nKaiju No. 8\tKaiju-No-8\t30\nGargantia on the Verdurous Planet\tGargantia-on-the-Verdurous-Planet\t30\nUQ Holder!\tUQ-Holder\t30\nBattle Angel\tBattle-Angel\t30\nMagical x Miracle\tMagical-x-Miracle\t30\nBakusou Kyoudai Let's & Go\tBakusou-Kyoudai-Let-s-Go\t30\nMikagura School Suite\tMikagura-School-Suite\t30\nShimoseka\tShimoseka\t30\nAi Yori Aoshi\tAi-Yori-Aoshi\t30\nSuper Lovers\tSuper-Lovers\t29\nComic Party\tComic-Party\t29\nKengan Ashura\tKengan-Ashura\t29\nRookies\tRookies\t29\nRage of Bahamut: Virgin Soul\tRage-of-Bahamut-Virgin-Soul\t29\nPrison School\tPrison-School\t29\nShitsurakuen\tShitsurakuen\t28\nCorrector Yui\tCorrector-Yui\t28\nBlade Dance of the Elementalers\tBlade-Dance-of-the-Elementalers\t28\nAAA\tAAA\t28\nJewelpet\tJewelpet\t28\nRokka: Braves of the Six Flowers\tRokka-Braves-of-the-Six-Flowers\t28\nOtoboku - maidens are falling for ...\tOtoboku-maidens-are-falling-for-me\t28\nPlastic Memories\tPlastic-Memories\t28\nHanasaku Iroha\tHanasaku-Iroha\t28\nKindaichi Case Files\tKindaichi-Case-Files\t28\nTrinity Seven\tTrinity-Seven\t28\nNobunaga The Fool\tNobunaga-The-Fool\t28\nI My Me! Strawberry Eggs\tI-My-Me-Strawberry-Eggs\t28\nKokoro Connect\tKokoro-Connect\t28\nAsterisk War\tAsterisk-War\t27\nFaeries' Landing\tFaeries-Landing\t27\nDramacon\tDramacon\t27\nChivalry of a Failed Knight\tChivalry-of-a-Failed-Knight\t27\nAmagi Brilliant Park\tAmagi-Brilliant-Park\t27\nDearS\tDearS\t27\nDakaichi: I'm Being Harassed By th...\tDakaichi-I-m-Being-Harassed-By-the-Sexiest-Man-of-the-Year\t27\nMurder Princess\tMurder-Princess\t27\nZodiac P.I.\tZodiac-P-I\t27\nSakura Trick\tSakura-Trick\t27\nNeo Angelique Abyss\tNeo-Angelique-Abyss\t27\nPrincess Ai\tPrincess-Ai\t27\nTears To Tiara\tTears-To-Tiara\t27\n91 Days\t91-Days\t27\nHi\tHi\t27\nSolo Leveling\tSolo-Leveling\t27\nReLIFE\tReLIFE\t26\nO-Parts Hunter/666 Satan\tO-Parts-Hunter-666-Satan\t26\nThunderbirds 2086\tThunderbirds-2086\t26\nGushing over Magical Girls\tGushing-over-Magical-Girls\t26\nMy Roommate is a Cat\tMy-Roommate-is-a-Cat\t26\nArea 88\tArea-88\t26\nPhi Brain: Puzzle of God\tPhi-Brain-Puzzle-of-God\t26\nBasara\tBasara\t26\nKoihime Musō\tKoihime-Mus%C5%8D\t26\nWe Were There\tWe-Were-There\t26\nGolden Kamuy\tGolden-Kamuy\t26\nTanaka-kun is Always Listless\tTanaka-kun-is-Always-Listless\t26\ngen:LOCK\tgen-LOCK\t26\nWeak Hero\tWeak-Hero\t26\nLove So Life\tLove-So-Life\t26\nNow and Then, Here and There\tNow-and-Then-Here-and-There\t25\nDevil Lady\tDevil-Lady\t25\nGrave of the Fireflies\tGrave-of-the-Fireflies\t25\nHarlem Beat\tHarlem-Beat\t25\nSquid Girl\tSquid-Girl\t25\nBloody Monday\tBloody-Monday\t25\nYosuga no Sora\tYosuga-no-Sora\t25\nLife\tLife\t25\nVideo Girl Ai\tVideo-Girl-Ai\t25\nAokana - Four Rhythms Across the B...\tAokana-Four-Rhythms-Across-the-Blue\t25\nDragon Drive\tDragon-Drive\t25\nMiyukiChan in Wonderland\tMiyukiChan-in-Wonderland\t25\nOtomen\tOtomen\t25\nSpeed Grapher\tSpeed-Grapher\t24\nGalaxy Express 999\tGalaxy-Express-999\t24\nDeltora Quest\tDeltora-Quest\t24\nCrest of the Stars\tCrest-of-the-Stars\t24\nChildren of the Whales\tChildren-of-the-Whales\t24\nTerraformars\tTerraformars\t24\nMermaid Saga\tMermaid-Saga\t24\nAfterschool Charisma\tAfterschool-Charisma\t24\nHaven't You Heard? I'm Sakamoto\tHaven-t-You-Heard-I-m-Sakamoto\t24\nWotakoi: Love is Hard for Otaku\tWotakoi-Love-is-Hard-for-Otaku\t24\nUta-kata\tUta-kata\t24\nNinja Scroll\tNinja-Scroll\t23\nCautious Hero: The Hero Is Overpow...\tCautious-Hero-The-Hero-Is-Overpowered-but-Overly-Cautious\t23\nBtooom!\tBtooom\t23\nMy Neighbor Seki\tMy-Neighbor-Seki\t23\nYellow\tYellow\t23\nDevils' Line\tDevils-Line\t23\nOmamori Himari\tOmamori-Himari\t23\nPrincess Sara\tPrincess-Sara\t23\nHeroman\tHeroman\t23\nSirius the Jaeger\tSirius-the-Jaeger\t23\nKids on the Slope\tKids-on-the-Slope\t23\nSword of the Stranger\tSword-of-the-Stranger\t23\nTrickster\tTrickster\t23\nWitch Hat Atelier\tWitch-Hat-Atelier\t23\nMaison Ikkoku\tMaison-Ikkoku\t23\nCoppelion\tCoppelion\t23\nTenshi ni Narumon\tTenshi-ni-Narumon\t22\nOnmyou Taisenki\tOnmyou-Taisenki\t22\nJyu Oh Sei\tJyu-Oh-Sei\t22\nMashle: Magic and Muscles\tMashle-Magic-and-Muscles\t22\nDelinquent-kun & Glasses-chan\tDelinquent-kun-Glasses-chan\t22\nOne Outs\tOne-Outs\t22\nScan2go\tScan2go\t22\nKodomo no Jikan\tKodomo-no-Jikan\t22\nMarch Comes in Like a Lion\tMarch-Comes-in-Like-a-Lion\t22\nMei-chan's Butler\tMei-chan-s-Butler\t22\nPetite Princess Yucie\tPetite-Princess-Yucie\t22\nTomica Hyper Rescue Drive Head\tTomica-Hyper-Rescue-Drive-Head\t22\nBOFURI: I Don't Want to Get Hurt, ...\tBOFURI-I-Don-t-Want-to-Get-Hurt-so-I-ll-Max-Out-My-Defense\t22\nMichiko & Hatchin\tMichiko-Hatchin\t22\nAlien Nine\tAlien-Nine\t22\nSarazanmai\tSarazanmai\t22\nRe:Monster\tRe-Monster\t22\nGabriel DropOut\tGabriel-DropOut\t22\nShinkalion\tShinkalion\t22\nWhen You are Troubled, Ask the Sta...\tWhen-You-are-Troubled-Ask-the-Stars\t22\nGate 7\tGate-7\t22\nNG Life\tNG-Life\t22\nItsuwaribito\tItsuwaribito\t22\nGugure! Kokkuri-san\tGugure-Kokkuri-san\t22\nKnight in the Area\tKnight-in-the-Area\t22\nFantastic Children\tFantastic-Children\t21\nDragon Quest: The Adventure of Dai\tDragon-Quest-The-Adventure-of-Dai\t21\nLet Dai\tLet-Dai\t21\nYamada and the 7 Witches\tYamada-and-the-7-Witches\t21\nYu-Gi-Oh! Go Rush!!\tYu-Gi-Oh-Go-Rush\t21\nDungeon Meshi\tDungeon-Meshi\t21\nPrincess Principal\tPrincess-Principal\t21\nYozakura Quartet\tYozakura-Quartet\t21\nAlichino\tAlichino\t21\nAmagami SS\tAmagami-SS\t21\nHappy Café\tHappy-Caf%C3%A9\t21\nMajor\tMajor\t21\nDOTA: Dragon's Blood\tDOTA-Dragon-s-Blood\t21\nOne Stormy Night: Secret Friends\tOne-Stormy-Night-Secret-Friends\t21\nHorizon in the Middle of Nowhere\tHorizon-in-the-Middle-of-Nowhere\t21\nTokyo Ravens\tTokyo-Ravens\t21\nAngels of Death/殺戮の天使\tAngels-of-Death-%E6%AE%BA%E6%88%AE%E3%81%AE%E5%A4%A9%E4%BD%BF\t21\nBeyblade X\tBeyblade-X\t20\nDr. Slump\tDr-Slump\t20\nMore Than a Married Couple, But No...\tMore-Than-a-Married-Couple-But-Not-Lovers\t20\nHis Favorite\tHis-Favorite\t20\nBikini Warriors\tBikini-Warriors\t20\nHaunted Junction\tHaunted-Junction\t20\nCap Revolution Bottleman\tCap-Revolution-Bottleman\t20\nAmatsuki\tAmatsuki\t20\nHajime no Ippo\tHajime-no-Ippo\t20\nMintna Bokura\tMintna-Bokura\t20\nMegatokyo\tMegatokyo\t20\nDear, Brother\tDear-Brother\t20\nUzaki-chan Wants to Hang Out!\tUzaki-chan-Wants-to-Hang-Out\t20\nSeven Days\tSeven-Days\t20\nUFO Robo Grendizer\tUFO-Robo-Grendizer\t20\nHareluya II Boy\tHareluya-II-Boy\t20\nＣ．Ｍ．Ｂ．森羅博物館の事件目録\t%EF%BC%A3-%EF%BC%AD-%EF%BC%A2-%E6%A3%AE%E7%BE%85%E5%8D%9A%E7%89%A9%E9%A4%A8%E3%81%AE%E4%BA%8B%E4%BB%B6%E7%9B%AE%E9%8C%B2\t20\nBattle Athletes\tBattle-Athletes\t20\nComedy\tComedy\t20\nYuru Camp\tYuru-Camp\t19\nHoney Hunt\tHoney-Hunt\t19\nRumbling Hearts\tRumbling-Hearts\t19\nD-Frag!\tD-Frag\t19\nLord Marksman and Vanadis\tLord-Marksman-and-Vanadis\t19\nDouble Arts\tDouble-Arts\t19\nTale of the Princess Kaguya\tTale-of-the-Princess-Kaguya\t19\nBodacious Space Pirates\tBodacious-Space-Pirates\t19\nPolar Bear's Café\tPolar-Bear-s-Caf%C3%A9\t19\nCross Game\tCross-Game\t19\nMiracle Train: Welcome to the Oedo...\tMiracle-Train-Welcome-to-the-Oedo-Line\t19\nValkyrie Drive: Mermaid\tValkyrie-Drive-Mermaid\t19\nBlue Drop\tBlue-Drop\t19\nKin-iro Mosaic\tKin-iro-Mosaic\t19\nCat's Eye\tCat-s-Eye\t19\nRustBlaster\tRustBlaster\t19\nCuticle Detective\tCuticle-Detective\t19\nMon Colle Knights\tMon-Colle-Knights\t19\nDoubt\tDoubt\t19\nGhost Sweeper Mikami\tGhost-Sweeper-Mikami\t19\nMato Seihei no Slave\tMato-Seihei-no-Slave\t18\nIdaten Jump\tIdaten-Jump\t18\nKashimashi: Girl Meets Girl\tKashimashi-Girl-Meets-Girl\t18\nJubei-Chan\tJubei-Chan\t18\nGundam AGE\tGundam-AGE\t18\nCrimson Spell\tCrimson-Spell\t18\nBoogiepop Phantom\tBoogiepop-Phantom\t18\nNijiiro Days\tNijiiro-Days\t18\nLast Game\tLast-Game\t18\nMahoromatic\tMahoromatic\t18\nRinging Bell\tRinging-Bell\t18\nPretty Face\tPretty-Face\t18\nWelcome to the Ballroom\tWelcome-to-the-Ballroom\t18\nHyakko\tHyakko\t18\nDusk Maiden of Amnesia\tDusk-Maiden-of-Amnesia\t18\nSankarea\tSankarea\t17\nIron Fist Chinmi\tIron-Fist-Chinmi\t17\nWelcome to the NHK\tWelcome-to-the-NHK\t17\nThis Ugly Yet Beautiful World\tThis-Ugly-Yet-Beautiful-World\t17\nLove Lab\tLove-Lab\t17\nBirdy the Mighty\tBirdy-the-Mighty\t17\nCat Planet Cuties\tCat-Planet-Cuties\t17\nDiabolo\tDiabolo\t17\nPlanet Ladder\tPlanet-Ladder\t17\nAmbition of Oda Nobuna\tAmbition-of-Oda-Nobuna\t17\nFruit of Grisaia\tFruit-of-Grisaia\t17\nSweet Blue Flowers\tSweet-Blue-Flowers\t17\nYou're Being Summoned, Azazel\tYou-re-Being-Summoned-Azazel\t17\nDays\tDays\t17\nCage of Eden\tCage-of-Eden\t17\nRed Data Girl\tRed-Data-Girl\t17\nAki Sora\tAki-Sora\t17\nRune Soldier\tRune-Soldier\t17\nGad Guard\tGad-Guard\t17\nTougen Anki\tTougen-Anki\t17\nAbsolute Duo\tAbsolute-Duo\t16\nBest Student Council\tBest-Student-Council\t16\nWandering Son\tWandering-Son\t16\nTrick\tTrick\t16\nShouwa Genroku Rakugo Shinjuu\tShouwa-Genroku-Rakugo-Shinjuu\t16\nMaiden Demon Zakuro\tMaiden-Demon-Zakuro\t16\nTestament of Sister New Devil\tTestament-of-Sister-New-Devil\t16\nCorpse Princess\tCorpse-Princess\t16\nCarole & Tuesday\tCarole-Tuesday\t16\nSeiyuu Ka-!\tSeiyuu-Ka\t16\nBuddy Complex\tBuddy-Complex\t16\nDragonar Academy\tDragonar-Academy\t16\nWindbreaker\tWindbreaker\t16\nRun with the Wind\tRun-with-the-Wind\t16\nHimouto! Umaru-chan\tHimouto-Umaru-chan\t16\nPani Poni Dash!\tPani-Poni-Dash\t16\nLove Monster\tLove-Monster\t16\nV.B Rose\tV-B-Rose\t16\nHaruka Nogizaka's Secret\tHaruka-Nogizaka-s-Secret\t16\nA Channel\tA-Channel\t16\nAfro Samurai\tAfro-Samurai\t16\nKnights of Sidonia\tKnights-of-Sidonia\t16\nHybrid Child\tHybrid-Child\t16\nHer Majesty’s Dog\tHer-Majesty-s-Dog\t16\nFrom Up on Poppy Hill\tFrom-Up-on-Poppy-Hill\t16\nEiken\tEiken\t16\nGundam Build Divers\tGundam-Build-Divers\t16\nMayo Chiki!\tMayo-Chiki\t16\nARISA\tARISA\t16\nLegendz\tLegendz\t16\nI am Here!\tI-am-Here\t15\nSuzuka\tSuzuka\t15\nYukikaze\tYukikaze\t15\nNyarko-san: Another Crawling Chaos\tNyarko-san-Another-Crawling-Chaos\t15\nDear Boys/Hoop Days\tDear-Boys-Hoop-Days\t15\nMagnificent Zorro\tMagnificent-Zorro\t15\nUnlimited Psychic Squad\tUnlimited-Psychic-Squad\t15\nAkebi's Sailor Uniform\tAkebi-s-Sailor-Uniform\t15\nBy the Grace of the Gods\tBy-the-Grace-of-the-Gods\t15\nScum's Wish\tScum-s-Wish\t15\nAkudama Drive\tAkudama-Drive\t15\nFly Me to the Moon\tFly-Me-to-the-Moon\t15\nDemon King Daimao\tDemon-King-Daimao\t15\n1520\t1520\t15\nUndefeated Bahamut Chronicle\tUndefeated-Bahamut-Chronicle\t15\nBook Girl\tBook-Girl\t15\nLost Universe\tLost-Universe\t15\nVividred Operation\tVividred-Operation\t15\nWitchcraft Works\tWitchcraft-Works\t15\nHeroic Age\tHeroic-Age\t15\nYumekui Merry\tYumekui-Merry\t15\nSakamoto Days\tSakamoto-Days\t15\nBeauty is the Beast\tBeauty-is-the-Beast\t15\nZone-00\tZone-00\t15\nTsurune\tTsurune\t15\nHanasakeru Seishounen\tHanasakeru-Seishounen\t15\nMarvel Disk Wars: The Avengers\tMarvel-Disk-Wars-The-Avengers\t15\nKojiro of the Fuma\tKojiro-of-the-Fuma\t15\nAyatsuri Sakon\tAyatsuri-Sakon\t15\nTail of the Moon\tTail-of-the-Moon\t15\nPsychic Academy\tPsychic-Academy\t15\nX-Day\tX-Day\t14\nTen Count\tTen-Count\t14\nAir Master\tAir-Master\t14\nSacred Blacksmith\tSacred-Blacksmith\t14\nUpotte!!\tUpotte\t14\nGaro the Animation\tGaro-the-Animation\t14\nArakawa Under the Bridge\tArakawa-Under-the-Bridge\t14\nVoices of a Distant Star\tVoices-of-a-Distant-Star\t14\nGunbuster\tGunbuster\t14\nWhite Album\tWhite-Album\t14\nHow NOT to Summon a Demon Lord\tHow-NOT-to-Summon-a-Demon-Lord\t14\nFlip Flappers\tFlip-Flappers\t14\nInterviews with Monster Girls\tInterviews-with-Monster-Girls\t14\nBoy and the Beast\tBoy-and-the-Beast\t14\nACCA: 13-Territory Inspection Dept...\tACCA-13-Territory-Inspection-Dept\t14\nNon Non Biyori\tNon-Non-Biyori\t14\nArcana of the Dawn\tArcana-of-the-Dawn\t14\nMieruko-Chan\tMieruko-Chan\t14\nMighty Orbots\tMighty-Orbots\t14\nNadia - Secret of Blue Water\tNadia-Secret-of-Blue-Water\t14\nIrresponsible Captain Tylor\tIrresponsible-Captain-Tylor\t14\nBlend S\tBlend-S\t14\nIntrigue in the Bakumatsu: Irohani...\tIntrigue-in-the-Bakumatsu-Irohanihoheto\t14\nGoth\tGoth\t14\nA Little Snow Fairy Sugar\tA-Little-Snow-Fairy-Sugar\t14\nLove and Lies\tLove-and-Lies\t13\nGilgamesh\tGilgamesh\t13\nMaou: Juvenile Remix\tMaou-Juvenile-Remix\t13\nI'm the Villainess, So I'm Taming ...\tI-m-the-Villainess-So-I-m-Taming-the-Final-Boss\t13\nTales from Earthsea\tTales-from-Earthsea\t13\nLes Bijoux\tLes-Bijoux\t13\nShutterbox\tShutterbox\t13\nArmitage\tArmitage\t13\nQ.E.D.\tQ-E-D\t13\nBlue Period\tBlue-Period\t13\nEf - A Fairy Tale of the Two\tEf-A-Fairy-Tale-of-the-Two\t13\nIria: Zeriam the Animation\tIria-Zeriam-the-Animation\t13\nSound of the Sky\tSound-of-the-Sky\t13\nDorohedoro\tDorohedoro\t13\nPenguin Revolution\tPenguin-Revolution\t13\nSaint Oniisan\tSaint-Oniisan\t13\nCrimson-Shell\tCrimson-Shell\t13\nInterspecies Reviewers\tInterspecies-Reviewers\t13\nManyu Scroll\tManyu-Scroll\t13\nInfinite Ryvius\tInfinite-Ryvius\t13\nBokusatsu Tenshi Dokuro-chan\tBokusatsu-Tenshi-Dokuro-chan\t13\nVagabond\tVagabond\t13\nBamboo Blade\tBamboo-Blade\t13\nSSSS.Gridman\tSSSS-Gridman\t13\nRuin Explorers\tRuin-Explorers\t13\nMyself; Yourself\tMyself-Yourself\t13\nPetite Cossette\tPetite-Cossette\t13\nHundred\tHundred\t13\nWindow of Orpheus\tWindow-of-Orpheus\t13\nHigh & Low - The Story of S.W.O.R....\tHigh-Low-The-Story-of-S-W-O-R-D\t13\nHime-chan no Ribbon\tHime-chan-no-Ribbon\t13\nArgento Soma\tArgento-Soma\t12\nKurosagi Corpse Delivery Service\tKurosagi-Corpse-Delivery-Service\t12\nAngel Tales\tAngel-Tales\t12\nBoy's Next Door\tBoy-s-Next-Door\t12\nDual! Parallel Trouble Adv.\tDual-Parallel-Trouble-Adv\t12\nTenchi Muyo GPX\tTenchi-Muyo-GPX\t12\nBloody Kiss\tBloody-Kiss\t12\nDream Saga:\tDream-Saga\t12\nGuin Saga\tGuin-Saga\t12\nBen-To\tBen-To\t12\nHappy Sugar Life\tHappy-Sugar-Life\t12\nChibi Maruko-chan\tChibi-Maruko-chan\t12\nAllison & Lillia\tAllison-Lillia\t12\nAstra Lost in Space\tAstra-Lost-in-Space\t12\nSuzume\tSuzume\t12\nOnimai: I'm Now Your Sister\tOnimai-I-m-Now-Your-Sister\t12\nTantei Opera Milky Holmes\tTantei-Opera-Milky-Holmes\t12\nBible Black\tBible-Black\t12\nKieli\tKieli\t12\nTower of Druaga\tTower-of-Druaga\t12\nUnico\tUnico\t12\nBlame!\tBlame\t12\nTrue Tears\tTrue-Tears\t12\nBrynhildr in the Darkness\tBrynhildr-in-the-Darkness\t12\nYes! Precure 5\tYes-Precure-5\t12\nJigoku Sensei Nube\tJigoku-Sensei-Nube\t12\nWanted\tWanted\t12\nTenkuu Shinpan\tTenkuu-Shinpan\t12\nMaster Mosquiton\tMaster-Mosquiton\t12\nKoori no Mamono no Monogatari\tKoori-no-Mamono-no-Monogatari\t12\nBlank Slate\tBlank-Slate\t12\nUn-Go\tUn-Go\t12\nC: The Money of Soul and Possibili...\tC-The-Money-of-Soul-and-Possibility-Control\t12\nYamibo: Darkness, The Hat and the ...\tYamibo-Darkness-The-Hat-and-the-Travelers-of-the-Books\t11\nForest of Piano\tForest-of-Piano\t11\nMarvel Future Avengers\tMarvel-Future-Avengers\t11\nTumbling\tTumbling\t11\nSamurai Girl\tSamurai-Girl\t11\nSunday Without God\tSunday-Without-God\t11\nId:Invaded\tId-Invaded\t11\nAnother World\tAnother-World\t11\nNORN9\tNORN9\t11\nYokohama Kaidashi Kikou\tYokohama-Kaidashi-Kikou\t11\nBreak Blade\tBreak-Blade\t11\nTwin Signal\tTwin-Signal\t11\nSuki\tSuki\t11\nWonder Egg Priority\tWonder-Egg-Priority\t11\nFena: Pirate Princess\tFena-Pirate-Princess\t11\nPsycho Busters\tPsycho-Busters\t11\nGrenadier\tGrenadier\t11\nAnima Yell!\tAnima-Yell\t11\nStrobe Edge\tStrobe-Edge\t11\nKyou kara Ore wa!!\tKyou-kara-Ore-wa\t11\nGolden Time\tGolden-Time\t11\nNinjaboy Rantaro\tNinjaboy-Rantaro\t11\nMagilumiere Co. Ltd.\tMagilumiere-Co-Ltd\t11\nWild Ones\tWild-Ones\t11\nToday, Love Starts!\tToday-Love-Starts\t11\nOnegai My Melody\tOnegai-My-Melody\t11\nSilver Spoon\tSilver-Spoon\t11\nDragonaut: The Resonance\tDragonaut-The-Resonance\t11\nDictatorial Grimoire\tDictatorial-Grimoire\t11\nA Town Where You Live\tA-Town-Where-You-Live\t11\nAwkward Silence\tAwkward-Silence\t11\nMother of the Goddess' Dormitory\tMother-of-the-Goddess-Dormitory\t11\nBitter Virgin\tBitter-Virgin\t11\nB Gata H Kei\tB-Gata-H-Kei\t11\nSaint Knight's Tale\tSaint-Knight-s-Tale\t11\nShikimori's Not Just a Cutie\tShikimori-s-Not-Just-a-Cutie\t11\nHouse of Five Leaves\tHouse-of-Five-Leaves\t10\nDragon Crisis!\tDragon-Crisis\t10\nOnly The Flower Knows\tOnly-The-Flower-Knows\t10\nKakurenbo\tKakurenbo\t10\nMiracle Girls\tMiracle-Girls\t10\nDear Girl - Stories - Hibiki\tDear-Girl-Stories-Hibiki\t10\nMoon Phase\tMoon-Phase\t10\nCast Away... Airan Island\tCast-Away-Airan-Island\t10\nKing of Thorn\tKing-of-Thorn\t10\nKagurabachi\tKagurabachi\t10\nMisfit of Demon King Academy\tMisfit-of-Demon-King-Academy\t10\nMyriad Colors Phantom World\tMyriad-Colors-Phantom-World\t10\nStepping on Roses\tStepping-on-Roses\t10\nDuklyon: CLAMP School Defenders\tDuklyon-CLAMP-School-Defenders\t10\nBuster Keel!\tBuster-Keel\t10\nSaihoshi\tSaihoshi\t10\nGiant Killing\tGiant-Killing\t10\nLadies versus Butlers!\tLadies-versus-Butlers\t10\nMeganebu!\tMeganebu\t10\nYarichin Bitch Club\tYarichin-Bitch-Club\t10\nKaine\tKaine\t10\nDangers in My Heart\tDangers-in-My-Heart\t10\nThose who hunt elves\tThose-who-hunt-elves\t10\nArjuna\tArjuna\t10\nGirls' Last Tour\tGirls-Last-Tour\t10\nRideback\tRideback\t10\nColorful\tColorful\t10\nAvenger\tAvenger\t10\nMx0\tMx0\t10\nStudent Council Staff Members\tStudent-Council-Staff-Members\t10\nKanamemo\tKanamemo\t10\nGJ Club\tGJ-Club\t9\nYoroshiku Master\tYoroshiku-Master\t9\nThere's a problem with this art cl...\tThere-s-a-problem-with-this-art-club\t9\nA Foreign Love Affair\tA-Foreign-Love-Affair\t9\nSand Chronicles\tSand-Chronicles\t9\nBride's Stories\tBride-s-Stories\t9\nEden's Bowy\tEden-s-Bowy\t9\nSengoku Strays\tSengoku-Strays\t9\nSky Crawlers\tSky-Crawlers\t9\nI Love My Little Sister\tI-Love-My-Little-Sister\t9\nHey! Class President\tHey-Class-President\t9\nThe Hentai Prince and the Stony Ca...\tThe-Hentai-Prince-and-the-Stony-Cat\t9\nInari, Konkon, Koi Iroha\tInari-Konkon-Koi-Iroha\t9\nGood Luck Girl!\tGood-Luck-Girl\t9\nSaekano: How to Raise a Boring Gir...\tSaekano-How-to-Raise-a-Boring-Girlfriend\t9\nLove Attack\tLove-Attack\t9\nFigure 17\tFigure-17\t9\nStellvia\tStellvia\t9\nOrigin: Spirits of the Past\tOrigin-Spirits-of-the-Past\t9\nWorld Is Mine\tWorld-Is-Mine\t9\nTwinkle Stars\tTwinkle-Stars\t9\nUnbreakable Machine-Doll\tUnbreakable-Machine-Doll\t9\nTsukipro The Animation\tTsukipro-The-Animation\t9\nMakeine: Too Many Losing Heroines!\tMakeine-Too-Many-Losing-Heroines\t9\nIlegenes: The Genetic Sodom\tIlegenes-The-Genetic-Sodom\t9\nMasamune-kun's Revenge\tMasamune-kun-s-Revenge\t9\nMiss Komi Is Bad at Communication\tMiss-Komi-Is-Bad-at-Communication\t9\nDreaming\tDreaming\t9\nBasquash!\tBasquash\t9\nBloody Cross\tBloody-Cross\t9\nInugami-san to Nekoyama-san\tInugami-san-to-Nekoyama-san\t9\nAkashic Records of Bastard Magical...\tAkashic-Records-of-Bastard-Magical-Instructor\t9\nGirl Friend Beta\tGirl-Friend-Beta\t9\nG-Force\tG-Force\t9\nLove and Affection\tLove-and-Affection\t9\nFairy Cube\tFairy-Cube\t9\nCutey Honey\tCutey-Honey\t9\nFighting Foodons\tFighting-Foodons\t9\nZom 100: Bucket List of the Dead\tZom-100-Bucket-List-of-the-Dead\t9\nAs the Gods Will\tAs-the-Gods-Will\t9\nTokyo Magnitude 8.0\tTokyo-Magnitude-8-0\t9\nSola\tSola\t9\nIn/Spectre\tIn-Spectre\t9\nGamers!\tGamers\t9\nMeiji Tokyo Renka\tMeiji-Tokyo-Renka\t9\nRIN - Daughters of Mnemosyne\tRIN-Daughters-of-Mnemosyne\t9\nDesert Punk\tDesert-Punk\t9\nChaos;Head\tChaos-Head\t8\nBunny Drop\tBunny-Drop\t8\nHappy Happy Clover\tHappy-Happy-Clover\t8\nGuardian Angel Getten\tGuardian-Angel-Getten\t8\nFancy Lala\tFancy-Lala\t8\nDragon Eye\tDragon-Eye\t8\nGalilei Donna\tGalilei-Donna\t8\nGarden of Words\tGarden-of-Words\t8\nSoreike! Anpanman\tSoreike-Anpanman\t8\nPop Team Epic\tPop-Team-Epic\t8\nPlatinum END\tPlatinum-END\t8\nWolf Guy\tWolf-Guy\t8\nMysterious Girlfriend X\tMysterious-Girlfriend-X\t8\nUbel Blatt\tUbel-Blatt\t8\nArago\tArago\t8\nCanon\tCanon\t8\nHibiki's Magic\tHibiki-s-Magic\t8\nRE:Play\tRE-Play\t8\nAkagi\tAkagi\t8\nHeavy Object\tHeavy-Object\t8\nI love you Suzuki!!\tI-love-you-Suzuki\t8\nHappy Marriage!?\tHappy-Marriage\t8\nRed Garden\tRed-Garden\t8\nLagrange -The Flower of Rin-ne\tLagrange-The-Flower-of-Rin-ne\t8\nCooking Master Boy\tCooking-Master-Boy\t8\nMaze\tMaze\t8\nBeast Player\tBeast-Player\t8\nMugen Spiral\tMugen-Spiral\t8\nWhen Marnie Was There\tWhen-Marnie-Was-There\t8\nMagico\tMagico\t8\nKotoura-san\tKotoura-san\t8\nRampo Kitan: Game of Laplace\tRampo-Kitan-Game-of-Laplace\t8\nBaby Steps\tBaby-Steps\t8\nSasaki and Miyano\tSasaki-and-Miyano\t8\nNajica Blitz Tactics\tNajica-Blitz-Tactics\t8\nYou and I Are Polar Opposites\tYou-and-I-Are-Polar-Opposites\t8\nPaprika\tPaprika\t8\nTreasure Island\tTreasure-Island\t8\nAdachi and Shimamura\tAdachi-and-Shimamura\t8\nLand of the Blindfolded\tLand-of-the-Blindfolded\t8\nAmazing Agent Luna\tAmazing-Agent-Luna\t8\nDemonBane\tDemonBane\t8\nDomestic Girlfriend\tDomestic-Girlfriend\t8\nTexhnolyze\tTexhnolyze\t8\nTramps Like Us\tTramps-Like-Us\t8\nGothic Sports\tGothic-Sports\t8\nHollow Fields\tHollow-Fields\t8\nInnocent Venus\tInnocent-Venus\t8\nSteel Angel Kurumi\tSteel-Angel-Kurumi\t7\nRo-Kyu-Bu!\tRo-Kyu-Bu\t7\nEromanga Sensei\tEromanga-Sensei\t7\nTeam Medical Dragon\tTeam-Medical-Dragon\t7\nAdekan\tAdekan\t7\nWise Man's Grandchild\tWise-Man-s-Grandchild\t7\nSuperbook\tSuperbook\t7\nA Girl by the Sea\tA-Girl-by-the-Sea\t7\nJuline\tJuline\t7\nMy Clueless First Friend\tMy-Clueless-First-Friend\t7\nFuyu No Semi\tFuyu-No-Semi\t7\nFort of Apocalypse\tFort-of-Apocalypse\t7\nBlue Box\tBlue-Box\t7\nAesthetica of a Rogue Hero\tAesthetica-of-a-Rogue-Hero\t7\nVatican Miracle Examiner\tVatican-Miracle-Examiner\t7\nHarem in the Labyrinth of Another ...\tHarem-in-the-Labyrinth-of-Another-World\t7\nBeet the Vandel Buster\tBeet-the-Vandel-Buster\t7\nA Dark Rabbit has Seven Lives\tA-Dark-Rabbit-has-Seven-Lives\t7\nRedo of Healer\tRedo-of-Healer\t7\nS\tS\t7\nKatekyo!\tKatekyo\t7\nUzumaki\tUzumaki\t7\nGrand Blue\tGrand-Blue\t7\nKuma Kuma Kuma Bear\tKuma-Kuma-Kuma-Bear\t7\nWATAMOTE\tWATAMOTE\t7\nBagi, the Monster of Mighty Nature\tBagi-the-Monster-of-Mighty-Nature\t7\nKirepapa\tKirepapa\t7\nChi's Sweet Home/Address\tChi-s-Sweet-Home-Address\t7\nCrest of the Royal Family\tCrest-of-the-Royal-Family\t7\nBlassreiter\tBlassreiter\t7\nSolty Rei\tSolty-Rei\t7\nCase Files of Jeweler Richard\tCase-Files-of-Jeweler-Richard\t7\nSomeday's Dreamers\tSomeday-s-Dreamers\t7\n888\t888\t7\nAltair: A Record of Battles\tAltair-A-Record-of-Battles\t7\nSamurai Gun\tSamurai-Gun\t7\nBokura No Oukoku\tBokura-No-Oukoku\t7\nClassmates\tClassmates\t7\nCherry Project\tCherry-Project\t7\nShirobako\tShirobako\t7\nGrimoire of Zero\tGrimoire-of-Zero\t7\nBattle Girls - Time Paradox\tBattle-Girls-Time-Paradox\t7\nR-15\tR-15\t7\nFly High!\tFly-High\t7\nSky Wizards Academy\tSky-Wizards-Academy\t7\nDream Vendor\tDream-Vendor\t7\nWild Life\tWild-Life\t7\nShangri-La\tShangri-La\t7\nShinigami Infirmary\tShinigami-Infirmary\t7\nIce Blade\tIce-Blade\t7\nJuuni Senshi Bakuretsu Eto Ranger\tJuuni-Senshi-Bakuretsu-Eto-Ranger\t7\nLitchi Hikari Club\tLitchi-Hikari-Club\t7\nOtogi-Jushi Akazukin\tOtogi-Jushi-Akazukin\t7\nChaika: The Coffin Princess\tChaika-The-Coffin-Princess\t7\nCheeky Brat\tCheeky-Brat\t7\nBoy Maid\tBoy-Maid\t7\nArata the Legend\tArata-the-Legend\t7\nDinozaurs\tDinozaurs\t7\nMachine Robo Rescue\tMachine-Robo-Rescue\t7\nNana to Kaoru\tNana-to-Kaoru\t7\nTada Never Falls in Love\tTada-Never-Falls-in-Love\t7\nSakura Hime Kaden\tSakura-Hime-Kaden\t7\nWorldEnd: What do you do at the en...\tWorldEnd-What-do-you-do-at-the-end-of-the-world-Are-you-busy-Will-you-save-us\t7\nCheer Boys\tCheer-Boys\t6\nPrincess Connect!\tPrincess-Connect\t6\nFamily Complex\tFamily-Complex\t6\nLooking up at the Half-Moon\tLooking-up-at-the-Half-Moon\t6\nOumagadoki Zoo\tOumagadoki-Zoo\t6\nA Place Further Than the Universe\tA-Place-Further-Than-the-Universe\t6\nPastel\tPastel\t6\nUltimate Otaku Teacher\tUltimate-Otaku-Teacher\t6\nYuuna and the Haunted Hot Springs\tYuuna-and-the-Haunted-Hot-Springs\t6\nCromartie High School\tCromartie-High-School\t6\nExpelled from Paradise\tExpelled-from-Paradise\t6\nInubaka\tInubaka\t6\nMagical Gunslinger Kurohime\tMagical-Gunslinger-Kurohime\t6\nAbility Shop\tAbility-Shop\t6\nDimension W\tDimension-W\t6\nOtherside Picnic\tOtherside-Picnic\t6\nShinobi Life\tShinobi-Life\t6\nKanokon\tKanokon\t6\nHappy Lesson\tHappy-Lesson\t6\nEcstas Online\tEcstas-Online\t6\nAct-age\tAct-age\t6\nMagical Revolution of the Reincarn...\tMagical-Revolution-of-the-Reincarnated-Princess-and-the-Genius-Young-Lady\t6\nMillennium Snow\tMillennium-Snow\t6\nTogari\tTogari\t6\n100% Perfect Girl\t100-Perfect-Girl\t6\nIris Zero\tIris-Zero\t6\nBi no Isu\tBi-no-Isu\t6\nLagoon Engine\tLagoon-Engine\t6\nMezzo\tMezzo\t6\nD.C. ~Da Capo~\tD-C-Da-Capo\t6\nSky of Love\tSky-of-Love\t6\nMidnight Occult Civil Servants\tMidnight-Occult-Civil-Servants\t6\nJungle Book: Shounen Mowgli\tJungle-Book-Shounen-Mowgli\t6\nF. Compo\tF-Compo\t6\nBlue Flag\tBlue-Flag\t6\nDream Festival!\tDream-Festival\t6\nHybrid x Heart Magias Academy Atar...\tHybrid-x-Heart-Magias-Academy-Ataraxia\t6\nRental Magica\tRental-Magica\t6\nLost Village\tLost-Village\t6\nYurara\tYurara\t6\nServant x Service\tServant-x-Service\t6\nMPD-Psycho\tMPD-Psycho\t6\nOlimpos\tOlimpos\t6\nH2O: Footprints in the Sand\tH2O-Footprints-in-the-Sand\t6\nNinja Nonsense\tNinja-Nonsense\t6\nLittle Norse Prince\tLittle-Norse-Prince\t6\nRainbow\tRainbow\t6\nGasaraki\tGasaraki\t6\nTenshi Ja Nai!!\tTenshi-Ja-Nai\t6\nFamily!\tFamily\t6\nShadow Star Narutaru\tShadow-Star-Narutaru\t6\nA.I. Revolution\tA-I-Revolution\t6\nTo Be Hero series\tTo-Be-Hero-series\t6\nC³\tC%C2%B3\t6\nTsuki ga Kirei\tTsuki-ga-Kirei\t6\nTsuredure Children\tTsuredure-Children\t6\nKaguya Hime\tKaguya-Hime\t6\nNumber/番狗\tNumber-%E7%95%AA%E7%8B%97\t6\nPenguin Brothers\tPenguin-Brothers\t6\nKing of Shion\tKing-of-Shion\t6\nAngel Densetsu\tAngel-Densetsu\t6\nCafé Latte Rhapsody\tCaf%C3%A9-Latte-Rhapsody\t6\nD.I.C.E.\tD-I-C-E\t6\nBakumatsu Rock\tBakumatsu-Rock\t6\nGood Witch of the West\tGood-Witch-of-the-West\t6\nMystic Archives of Dantalian\tMystic-Archives-of-Dantalian\t6\nEternal Sabbath\tEternal-Sabbath\t6\nChange 123\tChange-123\t6\nVirus Buster Serge\tVirus-Buster-Serge\t6\nDo You Love Your Mom and Her Two-H...\tDo-You-Love-Your-Mom-and-Her-Two-Hit-Multi-Target-Attacks\t6\nKare First Love\tKare-First-Love\t6\nLady Georgie\tLady-Georgie\t6\nNononono\tNononono\t6\nRobotics;Notes\tRobotics-Notes\t6\nRadiant\tRadiant\t6\nMitsudomoe\tMitsudomoe\t6\nWorld Break: Aria of Curse for a H...\tWorld-Break-Aria-of-Curse-for-a-Holy-Swordsman\t6\nFarming Life in Another World\tFarming-Life-in-Another-World\t6\nZenshu\tZenshu\t6\nAlice's 100 Degrees Cubic Centimet...\tAlice-s-100-Degrees-Cubic-Centimeter\t6\nDrifting Dragons\tDrifting-Dragons\t6\nStardust Telepath\tStardust-Telepath\t6\nUndertaker Riddle\tUndertaker-Riddle\t6\nSacred Seven\tSacred-Seven\t6\neLDLIVE\teLDLIVE\t6\nTriage X\tTriage-X\t6\nUntil the Full Moon\tUntil-the-Full-Moon\t6\nHanayamata\tHanayamata\t6\nPeach Fuzz\tPeach-Fuzz\t6\nHanaukyo Maid Team\tHanaukyo-Maid-Team\t5\nBride of Adarshan\tBride-of-Adarshan\t5\nRomatica Clock\tRomatica-Clock\t5\n8 Man\t8-Man\t5\nRestaurant to Another World\tRestaurant-to-Another-World\t5\nAmanchu!\tAmanchu\t5\nParfait Tic!\tParfait-Tic\t5\nWhy the hell are you here, Teacher...\tWhy-the-hell-are-you-here-Teacher\t5\nGenjuu no Seiza\tGenjuu-no-Seiza\t5\nCrown\tCrown\t5\nHow a Realist Hero Rebuilt the Kin...\tHow-a-Realist-Hero-Rebuilt-the-Kingdom\t5\nCastle Town Dandelion\tCastle-Town-Dandelion\t5\nDeath March to the Parallel World ...\tDeath-March-to-the-Parallel-World-Rhapsody\t5\nHiyokoi\tHiyokoi\t5\nSanrio Boys\tSanrio-Boys\t5\nWife and Wife/Fu-fu\tWife-and-Wife-Fu-fu\t5\nDidn't I Say to Make My Abilities ...\tDidn-t-I-Say-to-Make-My-Abilities-Average-in-the-Next-Life\t5\nCafé Kichijouji de\tCaf%C3%A9-Kichijouji-de\t5\nKill Me Baby\tKill-Me-Baby\t5\nGo For It, Nakamura!!\tGo-For-It-Nakamura\t5\nAnd You Thought There Is Never a G...\tAnd-You-Thought-There-Is-Never-a-Girl-Online\t5\nFujoshi Rumi: Mousou Shoujo Otaku ...\tFujoshi-Rumi-Mousou-Shoujo-Otaku-Kei\t5\nSasami: Magical Girl Club\tSasami-Magical-Girl-Club\t5\nDevil and Lovesongs\tDevil-and-Lovesongs\t5\nCinderella Monogatari\tCinderella-Monogatari\t5\nDive!!\tDive\t5\nListen to Me Girls, I'm Your Fathe...\tListen-to-Me-Girls-I-m-Your-Father\t5\nKuromukuro\tKuromukuro\t5\nNanaka 6/17\tNanaka-6-17\t5\nHoney x Honey Drop\tHoney-x-Honey-Drop\t5\nZetman\tZetman\t5\nTurn A Gundam\tTurn-A-Gundam\t5\nNurse Witch Komugi\tNurse-Witch-Komugi\t5\nGyo\tGyo\t5\nPlease tell me! Galko-chan\tPlease-tell-me-Galko-chan\t5\nTamon's B-Side\tTamon-s-B-Side\t5\nBrother x Brother\tBrother-x-Brother\t5\nReal\tReal\t5\nNinja Hattori-kun\tNinja-Hattori-kun\t5\nPaaman\tPaaman\t5\nLove Bullet: Yurikuma Arashi\tLove-Bullet-Yurikuma-Arashi\t5\nBlaze Drive\tBlaze-Drive\t5\nYou Are Umasou\tYou-Are-Umasou\t5\nXam'd: Lost Memories\tXam-d-Lost-Memories\t5\nAgeha\tAgeha\t5\nCheeky Angel\tCheeky-Angel\t5\nDay Break Illusion\tDay-Break-Illusion\t5\nMagical Girl Pretty Sammy\tMagical-Girl-Pretty-Sammy\t5\nFall in love like a comic!\tFall-in-love-like-a-comic\t5\nPorco Rosso\tPorco-Rosso\t5\nDemon-man Bem\tDemon-man-Bem\t5\nX-Men: Misfits\tX-Men-Misfits\t5\nAfter War Gundam X\tAfter-War-Gundam-X\t5\nKamisama Dolls\tKamisama-Dolls\t5\nEngage Kiss\tEngage-Kiss\t5\nCelestial Method\tCelestial-Method\t5\nMy Love Story with Yamada-kun at L...\tMy-Love-Story-with-Yamada-kun-at-Lv999\t5\nGakeun Heaven\tGakeun-Heaven\t5\nAnimal Academy\tAnimal-Academy\t5\nSumomomo Momomo: The World's Stron...\tSumomomo-Momomo-The-World-s-Strongest-Bride\t5\nNuku Nuku\tNuku-Nuku\t5\nDead Mount Death Play\tDead-Mount-Death-Play\t5\nPlanetes\tPlanetes\t5\nGlasslip\tGlasslip\t5\nCrimson Hero\tCrimson-Hero\t5\nVersus\tVersus\t5\nShadows House\tShadows-House\t5\nKnight's & Magic\tKnight-s-Magic\t5\nReincarnation/リー　インカネーション\tReincarnation-%E3%83%AA%E3%83%BC-%E3%82%A4%E3%83%B3%E3%82%AB%E3%83%8D%E3%83%BC%E3%82%B7%E3%83%A7%E3%83%B3\t5\nSoulTaker\tSoulTaker\t5\nMink\tMink\t5\nKilling Bites\tKilling-Bites\t5\nAphorism\tAphorism\t5\nI Want To Eat Your Pancreas\tI-Want-To-Eat-Your-Pancreas\t5\nTari Tari\tTari-Tari\t5\nUFO Ultramaiden Valkyrie\tUFO-Ultramaiden-Valkyrie\t5\nDragon Ball Daima\tDragon-Ball-Daima\t5\nGlass Fleet\tGlass-Fleet\t5\nBattle in 5 Seconds After Meeting\tBattle-in-5-Seconds-After-Meeting\t5\nOne: Kagayaku Kisetsu e\tOne-Kagayaku-Kisetsu-e\t5\nLulu's Slimes\tLulu-s-Slimes\t5\nTatami Galaxy\tTatami-Galaxy\t5\nTensei shitara Ken deshita\tTensei-shitara-Ken-deshita\t5\nMagical Shopping Arcade Abenobashi\tMagical-Shopping-Arcade-Abenobashi\t4\nUndead Unluck\tUndead-Unluck\t4\nQwan\tQwan\t4\nMagikano\tMagikano\t4\nAsura Cryin'\tAsura-Cryin\t4\nHimitsu\tHimitsu\t4\nI''s\tI-s\t4\nAi Ore! Love Me!\tAi-Ore-Love-Me\t4\nComic Girls\tComic-Girls\t4\nHeaven's Love\tHeaven-s-Love\t4\nChocoMimi\tChocoMimi\t4\nOverman King Gainer\tOverman-King-Gainer\t4\nHappy Hustle High\tHappy-Hustle-High\t4\nBoy Princess\tBoy-Princess\t4\nShinkuu Yuusetsu\tShinkuu-Yuusetsu\t4\nCyber Coil\tCyber-Coil\t4\nTime of Eve\tTime-of-Eve\t4\n13th Boy\t13th-Boy\t4\n11th Cat\t11th-Cat\t4\nHarukana Receive\tHarukana-Receive\t4\nHimawari!\tHimawari\t4\nAnge Vierge\tAnge-Vierge\t4\nMM!\tMM\t4\nHanebad!\tHanebad\t4\nMy First Girlfriend is a Gal\tMy-First-Girlfriend-is-a-Gal\t4\nCyberteam in Akihabara\tCyberteam-in-Akihabara\t4\nBig Adventures of Majoko\tBig-Adventures-of-Majoko\t4\nNosatsu Junkie\tNosatsu-Junkie\t4\nWish Upon the Pleiades\tWish-Upon-the-Pleiades\t4\nGo! Go! Loser Ranger!\tGo-Go-Loser-Ranger\t4\nOur Happy Time\tOur-Happy-Time\t4\nSable Prince\tSable-Prince\t4\nOver Drive\tOver-Drive\t4\nSugar Apple Fairy Tale\tSugar-Apple-Fairy-Tale\t4\nMidnight Secretary\tMidnight-Secretary\t4\nKaiketsu Zorori\tKaiketsu-Zorori\t4\nTokyo Underground\tTokyo-Underground\t4\nOkamikakushi: Masque of the Wolf\tOkamikakushi-Masque-of-the-Wolf\t4\nNo Bra\tNo-Bra\t4\nMAO\tMAO\t4\nSeton Academy: Join the Pack!\tSeton-Academy-Join-the-Pack\t4\nA Princess with a Flower\tA-Princess-with-a-Flower\t4\nHinako Note\tHinako-Note\t4\nMouse\tMouse\t4\nScreaming Lessons\tScreaming-Lessons\t4\nMy Deer Friend Nokotan\tMy-Deer-Friend-Nokotan\t4\nDoki Doki! Tama-tan\tDoki-Doki-Tama-tan\t4\n7 Billion Needles\t7-Billion-Needles\t4\nAppare-Ranman!\tAppare-Ranman\t4\nInumimi\tInumimi\t4\nPupa\tPupa\t4\nYuyushiki\tYuyushiki\t4\nSlow Start\tSlow-Start\t4\nVermeil in Gold\tVermeil-in-Gold\t4\nWaiting in the Summer\tWaiting-in-the-Summer\t4\nDefense Devil\tDefense-Devil\t4\nNyan Koi!\tNyan-Koi\t4\nRelease the Spyce\tRelease-the-Spyce\t4\nTokyo ESP\tTokyo-ESP\t4\nGhost Slayers Ayashi\tGhost-Slayers-Ayashi\t4\nChronicles of the Cursed Sword\tChronicles-of-the-Cursed-Sword\t4\nCluster Edge\tCluster-Edge\t4\nMe & My Brothers\tMe-My-Brothers\t4\nHomunculus\tHomunculus\t4\nSteamboy\tSteamboy\t4\nHell's Paradise\tHell-s-Paradise\t4\nBus Gamer\tBus-Gamer\t4\nI Got a Cheat Skill in Another Wor...\tI-Got-a-Cheat-Skill-in-Another-World-and-Became-Unrivaled-in-The-Real-World-Too\t4\nAstarotte's Toy\tAstarotte-s-Toy\t4\nMajo Taisen - The War of Greedy Wi...\tMajo-Taisen-The-War-of-Greedy-Witches\t4\nRomantic Killer\tRomantic-Killer\t4\nPlease Twins\tPlease-Twins\t4\nAnedoki\tAnedoki\t4\nInvisible Boy\tInvisible-Boy\t4\nLove Neko\tLove-Neko\t4\nYamada Taro Monogatari\tYamada-Taro-Monogatari\t4\nAlya Sometimes Hides Her Feelings ...\tAlya-Sometimes-Hides-Her-Feelings-in-Russian\t4\nSketchbook\tSketchbook\t4\nS.L.H Stray Love Hearts!\tS-L-H-Stray-Love-Hearts\t4\nDanchigai\tDanchigai\t4\nShigofumi\tShigofumi\t4\nFive\tFive\t4\nClockwork Planet\tClockwork-Planet\t4\nMixed Vegetables\tMixed-Vegetables\t4\nCall of the Night\tCall-of-the-Night\t4\nSuperior\tSuperior\t4\nStudent Council's Discretion\tStudent-Council-s-Discretion\t4\nH2\tH2\t4\nRistorante Paradiso\tRistorante-Paradiso\t4\nOmutsu Joshi!\tOmutsu-Joshi\t4\nWild Arms\tWild-Arms\t4\nJihai\tJihai\t4\nStop! Hibari-kun\tStop-Hibari-kun\t4\nA Bridge to the Starry Skies\tA-Bridge-to-the-Starry-Skies\t4\nWild Rock\tWild-Rock\t4\nPunch!\tPunch\t4\nHeaven's Memo Pad\tHeaven-s-Memo-Pad\t4\nStrawberry Shake Sweet\tStrawberry-Shake-Sweet\t4\nHelpful Fox Senko-san\tHelpful-Fox-Senko-san\t4\nGiant Robo\tGiant-Robo\t4\nOthello/オセロ。\tOthello-%E3%82%AA%E3%82%BB%E3%83%AD\t4\nKaras\tKaras\t4\nUrara Meirocho\tUrara-Meirocho\t4\nBio-Meat: Nectar\tBio-Meat-Nectar\t3\nSelfish Love\tSelfish-Love\t3\nIono the Fanatics\tIono-the-Fanatics\t3\nMagic-kyun! Renaissance\tMagic-kyun-Renaissance\t3\nUmi no Misaki\tUmi-no-Misaki\t3\nWorld of Lostmemories\tWorld-of-Lostmemories\t3\nMashiroiro Symphony\tMashiroiro-Symphony\t3\nArchenemy and Hero\tArchenemy-and-Hero\t3\nDai-Guard\tDai-Guard\t3\nTowanoquon: The Ephemeral Petals\tTowanoquon-The-Ephemeral-Petals\t3\nMerman in My Tub\tMerman-in-My-Tub\t3\nKilala Princess\tKilala-Princess\t3\nRenkin 3-kyū Magical? Pokān\tRenkin-3-ky%C5%AB-Magical-Pok%C4%81n\t3\nSpace Adventure Cobra\tSpace-Adventure-Cobra\t3\nLaughter at the World's End\tLaughter-at-the-World-s-End\t3\nOccult Academy\tOccult-Academy\t3\nNoucome\tNoucome\t3\nBoku Girl\tBoku-Girl\t3\nToHeart\tToHeart\t3\nKurau: Phantom Memory\tKurau-Phantom-Memory\t3\nMiss Monochrome\tMiss-Monochrome\t3\nLegend of Heavenly Sphere Shurato\tLegend-of-Heavenly-Sphere-Shurato\t3\nRemote\tRemote\t3\nNo Touching at All\tNo-Touching-at-All\t3\nOutbreak Company\tOutbreak-Company\t3\nDemon Encyclopedia\tDemon-Encyclopedia\t3\nSamurai High School\tSamurai-High-School\t3\nIm: The Great Priest Imhotep\tIm-The-Great-Priest-Imhotep\t3\nPrincess Lover!\tPrincess-Lover\t3\nTsubaki-chou Lonely Planet\tTsubaki-chou-Lonely-Planet\t3\nDear School Gang Leader\tDear-School-Gang-Leader\t3\nKing of Tomorrow\tKing-of-Tomorrow\t3\nSeven Mortal Sins\tSeven-Mortal-Sins\t3\nJapan Sinks\tJapan-Sinks\t3\nBirdie Wing: Golf Girls' Story\tBirdie-Wing-Golf-Girls-Story\t3\nShounen Dolls\tShounen-Dolls\t3\nTytania\tTytania\t3\nClean Freak! Aoyama-kun\tClean-Freak-Aoyama-kun\t3\nTouka Gettan\tTouka-Gettan\t3\nHyakka Ryouran: Samurai Girls\tHyakka-Ryouran-Samurai-Girls\t3\nCombatants will be Dispatched!\tCombatants-will-be-Dispatched\t3\nSaving 80,000 Gold in Another Worl...\tSaving-80-000-Gold-in-Another-World-for-My-Retirement\t3\nA Centaur's Life\tA-Centaur-s-Life\t3\nDivine Gate\tDivine-Gate\t3\nIron Wind/Teppuu\tIron-Wind-Teppuu\t3\nGenocyber\tGenocyber\t3\nAsa made Jugyou Chu\tAsa-made-Jugyou-Chu\t3\nWorld of Otome Games is Tough for ...\tWorld-of-Otome-Games-is-Tough-for-Mobs\t3\nSurvival Game Club!\tSurvival-Game-Club\t3\nIsland of Giant Insects\tIsland-of-Giant-Insects\t3\nGunparade March\tGunparade-March\t3\nChio's School Road\tChio-s-School-Road\t3\nLa Blue Girl\tLa-Blue-Girl\t3\nBrain Powered\tBrain-Powered\t3\nGonna be the Twin-Tail\tGonna-be-the-Twin-Tail\t3\nIkigami\tIkigami\t3\nLast Quarter\tLast-Quarter\t3\nMaster of Ragnarok & Blesser of Ei...\tMaster-of-Ragnarok-Blesser-of-Einherjar\t3\nMW\tMW\t3\nCY-Believers\tCY-Believers\t3\nB-Eyes\tB-Eyes\t3\nAt the Mercy of the Sky\tAt-the-Mercy-of-the-Sky\t3\nFuture Police Urashiman\tFuture-Police-Urashiman\t3\nLike a Butterfly\tLike-a-Butterfly\t3\nWild Boy Isamu\tWild-Boy-Isamu\t3\nGirlfriend, Girlfriend\tGirlfriend-Girlfriend\t3\nMushibugyo\tMushibugyo\t3\nSeirei Gensouki: Spirit Chronicles\tSeirei-Gensouki-Spirit-Chronicles\t3\nDarkside Blues\tDarkside-Blues\t3\nKuroneko Kareshi\tKuroneko-Kareshi\t3\nHatsukoi Limited\tHatsukoi-Limited\t3\nWake Up, Girls\tWake-Up-Girls\t3\nSoul Rescue\tSoul-Rescue\t3\nAsk Dr. Rin!\tAsk-Dr-Rin\t3\nSeiyu's Life\tSeiyu-s-Life\t3\n9th Sleep\t9th-Sleep\t3\nI'm in Love with the Villainess\tI-m-in-Love-with-the-Villainess\t3\nAntimagic Academy 35th Test Platoo...\tAntimagic-Academy-35th-Test-Platoon\t3\nA Midnight Opera\tA-Midnight-Opera\t3\nDeka Wanko\tDeka-Wanko\t3\nHidoku Shinai de\tHidoku-Shinai-de\t3\nViVid Strike!\tViVid-Strike\t3\nBirdmen\tBirdmen\t3\nQualidea Code\tQualidea-Code\t3\nHensuki: Are you willing to fall i...\tHensuki-Are-you-willing-to-fall-in-love-with-a-pervert-as-long-as-she-s-a-cutie\t3\nKasane\tKasane\t3\nKurozakuro\tKurozakuro\t3\nSky Girls\tSky-Girls\t3\n22/7\t22-7\t3\nBook of Bantorra\tBook-of-Bantorra\t3\nAlice the 101st\tAlice-the-101st\t3\nAlderamin on the Sky\tAlderamin-on-the-Sky\t3\nBoarding School Juliet\tBoarding-School-Juliet\t3\nDelicious in Dungeon\tDelicious-in-Dungeon\t3\nMahou Shoujo Site\tMahou-Shoujo-Site\t3\nWorst\tWorst\t3\nGround Control to Psychoelectric G...\tGround-Control-to-Psychoelectric-Girl\t3\nPhantom Wizard\tPhantom-Wizard\t3\nDear\tDear\t3\nKeishichou Tokuhanka 007\tKeishichou-Tokuhanka-007\t3\nLucifer and Biscuit Hammer\tLucifer-and-Biscuit-Hammer\t3\nBackstage Prince\tBackstage-Prince\t3\nMagical Warfare\tMagical-Warfare\t3\nGaist Crusher\tGaist-Crusher\t3\nBeatless\tBeatless\t3\nJovian Chronicles\tJovian-Chronicles\t3\nGuru Guru Pon-Chan\tGuru-Guru-Pon-Chan\t3\nKilling Method of a Kind Dragon\tKilling-Method-of-a-Kind-Dragon\t3\nSpellbound! Magical Princess Lilpr...\tSpellbound-Magical-Princess-Lilpri\t3\nBlack Sun, Silver Moon\tBlack-Sun-Silver-Moon\t3\nMagician's Academy\tMagician-s-Academy\t3\nSpace Brothers\tSpace-Brothers\t3\nInfinite Dendrogram\tInfinite-Dendrogram\t3\nActually, I Am\tActually-I-Am\t3\nYakuza Fiancé: Raise wa Tanin ga I...\tYakuza-Fianc%C3%A9-Raise-wa-Tanin-ga-Ii\t3\nNatsuiro Kiseki\tNatsuiro-Kiseki\t3\nUmisho High School Naked Swimming ...\tUmisho-High-School-Naked-Swimming-Club\t3\nBuzzer Beater\tBuzzer-Beater\t3\nWizard Barristers: Benmashi Cecil\tWizard-Barristers-Benmashi-Cecil\t3\nLove Berrish!\tLove-Berrish\t3\nAmaenaideyo!!\tAmaenaideyo\t3\nOn Your Mark\tOn-Your-Mark\t3\nSamurai Ragazzi\tSamurai-Ragazzi\t3\nSol Bianca\tSol-Bianca\t3\nTime Stranger Kyoko\tTime-Stranger-Kyoko\t3\nPing Pong\tPing-Pong\t3\nAyaka\tAyaka\t3\nSugar Princess\tSugar-Princess\t3\nBartender\tBartender\t3\nCat Street\tCat-Street\t3\nCampfire Cooking in Another World ...\tCampfire-Cooking-in-Another-World-with-My-Absurd-Skill\t3\nGirl's High\tGirl-s-High\t3\nDagashi Kashi\tDagashi-Kashi\t3\nKamichu!\tKamichu\t3\nOnly Sense Online\tOnly-Sense-Online\t3\nKamisama Minarai: Himitsu no Cocot...\tKamisama-Minarai-Himitsu-no-Cocotama\t3\nLocodol\tLocodol\t3\nChaos;Child\tChaos-Child\t3\nPan de Peace\tPan-de-Peace\t2\nBoyfriend\tBoyfriend\t2\nOn the Night the Spider Lily Bloom...\tOn-the-Night-the-Spider-Lily-Blooms\t2\nGhost Only\tGhost-Only\t2\nKigurumi Guardians\tKigurumi-Guardians\t2\nShut Hell\tShut-Hell\t2\nNo Guns Life\tNo-Guns-Life\t2\nBanished from the Hero's Party, I ...\tBanished-from-the-Hero-s-Party-I-Decided-to-Live-a-Quiet-Life-in-the-Countryside\t2\nGenius Prince's Guide to Raising a...\tGenius-Prince-s-Guide-to-Raising-a-Nation-Out-of-Debt\t2\nGodannar\tGodannar\t2\nInstant Teen\tInstant-Teen\t2\nFuture GPX Cyber Formula\tFuture-GPX-Cyber-Formula\t2\nCaptain Future\tCaptain-Future\t2\nSkyhigh\tSkyhigh\t2\nDestiny's Hand\tDestiny-s-Hand\t2\nBurn the Witch\tBurn-the-Witch\t2\nAbarenbou Kareshi\tAbarenbou-Kareshi\t2\nHow to Keep a Mummy\tHow-to-Keep-a-Mummy\t2\nBlade of the Phantom Master\tBlade-of-the-Phantom-Master\t2\nDevil Hunter Yohko\tDevil-Hunter-Yohko\t2\nNukoduke\tNukoduke\t2\nDoctor!\tDoctor\t2\nHinatama\tHinatama\t2\nThis Boy Caught a Merman\tThis-Boy-Caught-a-Merman\t2\nFuuka\tFuuka\t2\nRedline\tRedline\t2\nPrince & Hero\tPrince-Hero\t2\nRonja the Robber's Daughter\tRonja-the-Robber-s-Daughter\t2\nTower of God\tTower-of-God\t2\nA Blessing on Your House\tA-Blessing-on-Your-House\t2\nEvil Woman Executive: Full Moon Ni...\tEvil-Woman-Executive-Full-Moon-Night\t2\nCross Epoch\tCross-Epoch\t2\nShinesman\tShinesman\t2\nWalkure Romanze\tWalkure-Romanze\t2\nClassroom Crisis\tClassroom-Crisis\t2\nSkate-Leading Stars\tSkate-Leading-Stars\t2\nReborn as a Space Mercenary: I Wok...\tReborn-as-a-Space-Mercenary-I-Woke-Up-Piloting-the-Strongest-Starship\t2\nSatisfaction Guaranteed\tSatisfaction-Guaranteed\t2\nKoucha Ouji\tKoucha-Ouji\t2\nA Kiss To My Prince\tA-Kiss-To-My-Prince\t2\nHero Bank\tHero-Bank\t2\nPirate and Mermaid\tPirate-and-Mermaid\t2\nFirst Confession\tFirst-Confession\t2\nMarginal#4\tMarginal-4\t2\nRequiem from the Darkness\tRequiem-from-the-Darkness\t2\nBlue Legend Shoot!\tBlue-Legend-Shoot\t2\nStellar Six of Gingacho\tStellar-Six-of-Gingacho\t2\nKanpai!\tKanpai\t2\nStrain: Strategic Armored Infantry\tStrain-Strategic-Armored-Infantry\t2\nNo-Rin\tNo-Rin\t2\nMy Pico\tMy-Pico\t2\nLinebarrels of Iron\tLinebarrels-of-Iron\t2\nDrops of God\tDrops-of-God\t2\nSkyblue Shore\tSkyblue-Shore\t2\nS.P.Y\tS-P-Y\t2\nNurse Angel Ririka SOS\tNurse-Angel-Ririka-SOS\t2\nRules\tRules\t2\nOreshura\tOreshura\t2\nLove Me, Love Me Not\tLove-Me-Love-Me-Not\t2\nIshura\tIshura\t2\nStella Women's Academy, High Schoo...\tStella-Women-s-Academy-High-School-Division-Class-C3\t2\nHare+Guu\tHare-Guu\t2\nTalentless Nana\tTalentless-Nana\t2\nEn Passant\tEn-Passant\t2\nBaby & Me\tBaby-Me\t2\nTokaido Hisame\tTokaido-Hisame\t2\nRomeo and the Black Brothers\tRomeo-and-the-Black-Brothers\t2\nZaregoto Series\tZaregoto-Series\t2\nSweetness & Lightning\tSweetness-Lightning\t2\nMoero! Top Striker\tMoero-Top-Striker\t2\nI love BuBu ChaCha\tI-love-BuBu-ChaCha\t2\nCornered Mouse Dreams of Cheese\tCornered-Mouse-Dreams-of-Cheese\t2\nArmed Girl's Machiavellism\tArmed-Girl-s-Machiavellism\t2\nCharge!! Men's Private School\tCharge-Men-s-Private-School\t2\nFight! Iczer-One\tFight-Iczer-One\t2\nMonkey High!\tMonkey-High\t2\nKurosagi\tKurosagi\t2\nKujibiki Unbalance\tKujibiki-Unbalance\t2\nCat Paradise\tCat-Paradise\t2\nNAKAIMO - My Little Sister Is Amon...\tNAKAIMO-My-Little-Sister-Is-Among-Them\t2\nHanamaru Kindergarten\tHanamaru-Kindergarten\t2\nIsekai Cheat Magician\tIsekai-Cheat-Magician\t2\nHades Project Zeorymer\tHades-Project-Zeorymer\t2\nPrincess Lucia\tPrincess-Lucia\t2\nHello! Sandybell\tHello-Sandybell\t2\nOtogi Zoshi\tOtogi-Zoshi\t2\nUrukyuu\tUrukyuu\t2\nAruosumente\tAruosumente\t2\nDropkick on My Devil\tDropkick-on-My-Devil\t2\nI Hate You More than Anyone\tI-Hate-You-More-than-Anyone\t2\nIchinensei ni Nacchattara\tIchinensei-ni-Nacchattara\t2\nLink Click\tLink-Click\t2\nTsuki to Mizu no Yoru\tTsuki-to-Mizu-no-Yoru\t2\nArea D: Inou Ryouiki\tArea-D-Inou-Ryouiki\t2\nLovey Dovey\tLovey-Dovey\t2\nTokko\tTokko\t2\nInu-Oh\tInu-Oh\t2\nBakumatsu\tBakumatsu\t2\n19 Days\t19-Days\t2\nMonster Girl Doctor\tMonster-Girl-Doctor\t2\nA Wise Man Sleeps\tA-Wise-Man-Sleeps\t2\nRegalia: The Three Sacred Stars\tRegalia-The-Three-Sacred-Stars\t2\nID-0\tID-0\t2\nBlack Joke\tBlack-Joke\t2\nBig Order\tBig-Order\t2\nZankoku Yuugi\tZankoku-Yuugi\t2\nMy Wife is a High School Girl\tMy-Wife-is-a-High-School-Girl\t2\nTantei Team KZ Jiken Note\tTantei-Team-KZ-Jiken-Note\t2\nA Man and His Cat\tA-Man-and-His-Cat\t2\nYuri is My Job\tYuri-is-My-Job\t2\nGreat Pretender\tGreat-Pretender\t2\nPotemayo\tPotemayo\t2\nLove and Collage\tLove-and-Collage\t2\nCaste Heaven\tCaste-Heaven\t2\nDeadlock\tDeadlock\t2\nMinamoto-kun Monogatari\tMinamoto-kun-Monogatari\t2\nHacka Doll the Animation\tHacka-Doll-the-Animation\t2\nTsugumomo\tTsugumomo\t2\nRe-Main\tRe-Main\t2\nYamamoto Zenjirou to Moushimasu\tYamamoto-Zenjirou-to-Moushimasu\t2\nLove Charge\tLove-Charge\t2\nRequiem of the Rose King\tRequiem-of-the-Rose-King\t2\nAngel's Egg\tAngel-s-Egg\t2\nI.N.V.U\tI-N-V-U\t2\nOgawa & Team Saito\tOgawa-Team-Saito\t2\nWistoria: Wand and Sword\tWistoria-Wand-and-Sword\t2\nMegami no Sprinter\tMegami-no-Sprinter\t2\nFaraway Paladin\tFaraway-Paladin\t2\nMakura no Danshi\tMakura-no-Danshi\t2\nSomali and the Forest Spirit\tSomali-and-the-Forest-Spirit\t2\nHigh-Rise Invasion\tHigh-Rise-Invasion\t2\nPixie Pop\tPixie-Pop\t2\nBox of Goblins\tBox-of-Goblins\t2\nCroisée in a Foreign Labyrinth\tCrois%C3%A9e-in-a-Foreign-Labyrinth\t2\nKamisama Kazoku\tKamisama-Kazoku\t2\nChance! Pop Sessions\tChance-Pop-Sessions\t2\nGleipnir\tGleipnir\t2\nOur Last Crusade or the Rise of a ...\tOur-Last-Crusade-or-the-Rise-of-a-New-World\t2\nBlackxBlack\tBlackxBlack\t2\nCarciphona\tCarciphona\t2\nDynamic Chord\tDynamic-Chord\t2\nStratos 4\tStratos-4\t2\nNight Raid 1931\tNight-Raid-1931\t2\nShiunji Family Children\tShiunji-Family-Children\t2\nCrimson Cross\tCrimson-Cross\t2\nRobihachi\tRobihachi\t2\nNight on the Galactic Railroad\tNight-on-the-Galactic-Railroad\t2\nTribe Cool Crew\tTribe-Cool-Crew\t2\nNinja Slayer From Animation\tNinja-Slayer-From-Animation\t2\nMix Master: King of Cards\tMix-Master-King-of-Cards\t2\nArte\tArte\t2\nYotsuiro Biyori\tYotsuiro-Biyori\t2\nPlatinum Garden\tPlatinum-Garden\t2\nVoiceful\tVoiceful\t2\nAzumi\tAzumi\t2\nPeephole\tPeephole\t2\nTetragrammaton Labyrinth\tTetragrammaton-Labyrinth\t2\nAKB49: The Rules Against Love\tAKB49-The-Rules-Against-Love\t2\nAlice & Zoroku\tAlice-Zoroku\t2\nElegant Yokai Apartment Life\tElegant-Yokai-Apartment-Life\t2\nGreatest Estate Developer\tGreatest-Estate-Developer\t2\nMy Heavenly Hockey Club\tMy-Heavenly-Hockey-Club\t2\nHyper Police\tHyper-Police\t2\nFranken Fran\tFranken-Fran\t2\nLast Portrait\tLast-Portrait\t2\nHalf and Half\tHalf-and-Half\t2\nLife is Money\tLife-is-Money\t2\nBlue\tBlue\t2\nManaria Friends\tManaria-Friends\t2\nKADO - The Right Answer\tKADO-The-Right-Answer\t2\nGenjuu Bunsho\tGenjuu-Bunsho\t2\nShinobi no Ittoki\tShinobi-no-Ittoki\t1\nFutaba-Kun Change\tFutaba-Kun-Change\t1\nPlawres Sanshiro\tPlawres-Sanshiro\t1\nWorld Embryo\tWorld-Embryo\t1\nAmakusa 1637\tAmakusa-1637\t1\nLove Tyrant\tLove-Tyrant\t1\nPlace Promised in Our Early Days\tPlace-Promised-in-Our-Early-Days\t1\nHarenochi Shikibu\tHarenochi-Shikibu\t1\nWe Love Cold War\tWe-Love-Cold-War\t1\nMonster Hunter Orage\tMonster-Hunter-Orage\t1\nFastest Finger First\tFastest-Finger-First\t1\nHappiness!\tHappiness\t1\nWelcome To Host Detective Agency\tWelcome-To-Host-Detective-Agency\t1\nWorld's Finest Assassin Gets Reinc...\tWorld-s-Finest-Assassin-Gets-Reincarnated-in-Another-World-as-an-Aristocrat\t1\nLove Seeker\tLove-Seeker\t1\nKon Kon Kokon\tKon-Kon-Kokon\t1\nBermuda Triangle: Colorful Pastral...\tBermuda-Triangle-Colorful-Pastrale\t1\nAo-chan Can't Study!\tAo-chan-Can-t-Study\t1\nFutaribeya\tFutaribeya\t1\nDragon Half\tDragon-Half\t1\nGeisters\tGeisters\t1\nGod of High School\tGod-of-High-School\t1\nChagecha\tChagecha\t1\nSkeleton Knight in Another World\tSkeleton-Knight-in-Another-World\t1\nSecrecy Drug\tSecrecy-Drug\t1\nBakekano\tBakekano\t1\nFragrant Flower Blooms with Dignit...\tFragrant-Flower-Blooms-with-Dignity\t1\nTripeace\tTripeace\t1\nFirst Love Monster\tFirst-Love-Monster\t1\nI Want To Use The Skills Given To ...\tI-Want-To-Use-The-Skills-Given-To-Earn-Money-And-Flirt-With-Beauties-From-Other-Worlds\t1\nHaitoku no Love Sick\tHaitoku-no-Love-Sick\t1\nHaru Hana\tHaru-Hana\t1\nHoly Glory\tHoly-Glory\t1\nI Can't Understand What My Husband...\tI-Can-t-Understand-What-My-Husband-Is-Saying\t1\nWorld's End Harem\tWorld-s-End-Harem\t1\nTales of Wedding Rings\tTales-of-Wedding-Rings\t1\nLife Lessons with Uramichi-Oniisan\tLife-Lessons-with-Uramichi-Oniisan\t1\nSword Gai\tSword-Gai\t1\nKeep Your Hands Off Eizouken!\tKeep-Your-Hands-Off-Eizouken\t1\nYou Are Mine\tYou-Are-Mine\t1\nGenius Party\tGenius-Party\t1\nHungry Joker\tHungry-Joker\t1\nGood Luck\tGood-Luck\t1\nPeter Grill and the Philosopher's ...\tPeter-Grill-and-the-Philosopher-s-Time\t1\nSeisen Cerberus\tSeisen-Cerberus\t1\nBremen\tBremen\t1\nAnagle Mole\tAnagle-Mole\t1\nVariante\tVariante\t1\nB: The Beginning\tB-The-Beginning\t1\nAzrael's Edge\tAzrael-s-Edge\t1\nKenji\tKenji\t1\nDragon Collection\tDragon-Collection\t1\nAmahara-kun +\tAmahara-kun\t1\nRenai Flops\tRenai-Flops\t1\nPrincess and the Pilot\tPrincess-and-the-Pilot\t1\nKenrantaru Grand Scene\tKenrantaru-Grand-Scene\t1\nGame x Rush\tGame-x-Rush\t1\nDeath Edge\tDeath-Edge\t1\nYakuza Lover\tYakuza-Lover\t1\nDaichis: Earth's Defense Family\tDaichis-Earth-s-Defense-Family\t1\nTeacher's Pet\tTeacher-s-Pet\t1\nSnurks\tSnurks\t1\nMatchless Raijin-Oh\tMatchless-Raijin-Oh\t1\nKurozuka\tKurozuka\t1\nEnergetic Bomb Ganbaruger\tEnergetic-Bomb-Ganbaruger\t1\nEngaged to the Unidentified\tEngaged-to-the-Unidentified\t1\nAkumetsu\tAkumetsu\t1\nSeven Senses of the Reunion\tSeven-Senses-of-the-Reunion\t1\nCafé Terrace and Its Goddesses\tCaf%C3%A9-Terrace-and-Its-Goddesses\t1\nCatnapped!\tCatnapped\t1\nAne Log: Big Sister Moyako's Never...\tAne-Log-Big-Sister-Moyako-s-Never-ending-Monologue\t1\nHouse of the Sun\tHouse-of-the-Sun\t1\nRising Impact\tRising-Impact\t1\nSundome\tSundome\t1\nCop Craft: Dragnet Mirage Reloaded\tCop-Craft-Dragnet-Mirage-Reloaded\t1\nYoung Black Jack\tYoung-Black-Jack\t1\nMy Stepmom's Daughter is My Ex\tMy-Stepmom-s-Daughter-is-My-Ex\t1\nLittle Butterfly\tLittle-Butterfly\t1\nDesert's Requiem\tDesert-s-Requiem\t1\nIf Her Flag Breaks\tIf-Her-Flag-Breaks\t1\nStudio Apartment, Good Lighting, A...\tStudio-Apartment-Good-Lighting-Angel-Included\t1\nChrome Breaker\tChrome-Breaker\t1\nThere's a Demon Lord On the Floor\tThere-s-a-Demon-Lord-On-the-Floor\t1\nDNA Sights 999.9\tDNA-Sights-999-9\t1\nMad Love Chase\tMad-Love-Chase\t1\nHolmes of Kyoto\tHolmes-of-Kyoto\t1\nHaruChika\tHaruChika\t1\nPoco's Udon World\tPoco-s-Udon-World\t1\nMujihi na Otoko\tMujihi-na-Otoko\t1\nSamurai Drive\tSamurai-Drive\t1\nBannin\tBannin\t1\nLove Death\tLove-Death\t1\nGavity Eyes\tGavity-Eyes\t1\nFujiyama's Adolescence\tFujiyama-s-Adolescence\t1\nYour and My Secret\tYour-and-My-Secret\t1\nGundam Reconguista in G\tGundam-Reconguista-in-G\t1\nFreezing Flame\tFreezing-Flame\t1\nElement Hunters\tElement-Hunters\t1\nLost Man\tLost-Man\t1\nOnsen Yousei Hakone-chan\tOnsen-Yousei-Hakone-chan\t1\nNyanko Days\tNyanko-Days\t1\nOur Field of Dreams\tOur-Field-of-Dreams\t1\nAfter the Rain\tAfter-the-Rain\t1\nAimai na Kankei\tAimai-na-Kankei\t1\nEnigma\tEnigma\t1\nRebirth\tRebirth\t1\nKiss Me Baby\tKiss-Me-Baby\t1\nHeidi: Girl of the Alps\tHeidi-Girl-of-the-Alps\t1\nKnights\tKnights\t1\nDorothea\tDorothea\t1\nBottle Fairy\tBottle-Fairy\t1\nMy First Devil\tMy-First-Devil\t1\nCommittee Chairman's Secret\tCommittee-Chairman-s-Secret\t1\nRilu Rilu Fairilu: Yousei no Door\tRilu-Rilu-Fairilu-Yousei-no-Door\t1\nDiamond Daydreams\tDiamond-Daydreams\t1\nSparks of Tomorrow\tSparks-of-Tomorrow\t1\nBrighter than the Dawning Blue\tBrighter-than-the-Dawning-Blue\t1\nAssassins Pride\tAssassins-Pride\t1\nLove Celeb\tLove-Celeb\t1\nP.A.\tP-A\t1\nBlood Hound\tBlood-Hound\t1\nI am the only wolf.\tI-am-the-only-wolf\t1\nMiXiM 11\tMiXiM-11\t1\nBottom-Tier Character Tomozaki\tBottom-Tier-Character-Tomozaki\t1\nCaptive Hearts\tCaptive-Hearts\t1\nShinigami Lovers\tShinigami-Lovers\t1\nBlack God\tBlack-God\t1\nBeauty!!\tBeauty\t1\nRizelmine\tRizelmine\t1\nNeo Ranga\tNeo-Ranga\t1\nB.O.D.Y.\tB-O-D-Y\t1\nStar-Right\tStar-Right\t1\nMy Idol Sits the Next Desk Over!\tMy-Idol-Sits-the-Next-Desk-Over\t1\nAmbassador Magma\tAmbassador-Magma\t1\nBeach Stars\tBeach-Stars\t1\nGreen Green\tGreen-Green\t1\nWellber no Monogatari: Sisters of ...\tWellber-no-Monogatari-Sisters-of-Wellber\t1\nZipang\tZipang\t1\nConvenience Store Boy Friends\tConvenience-Store-Boy-Friends\t1\n1/2 Prince\t1-2-Prince\t1\nShinigami-sama ni Saigo no Onegai ...\tShinigami-sama-ni-Saigo-no-Onegai-wo\t1\nGimmick!\tGimmick\t1\nSleepy Residents of Birdcage Manor\tSleepy-Residents-of-Birdcage-Manor\t1\nGalism\tGalism\t1\nProject ARMS\tProject-ARMS\t1\nChibi Devil!\tChibi-Devil\t1\nA Cruel God Reigns\tA-Cruel-God-Reigns\t1\nMonochrome Boys and Girls\tMonochrome-Boys-and-Girls\t1\nHero Heel\tHero-Heel\t1\nPrincess Knight\tPrincess-Knight\t1\nLazarus\tLazarus\t1\nMayonaka no Tantei\tMayonaka-no-Tantei\t1\nGals Can't Be Kind to Otaku!?\tGals-Can-t-Be-Kind-to-Otaku\t1\nKanojo wa Kanno Shosetsuka\tKanojo-wa-Kanno-Shosetsuka\t1\nCannon Busters\tCannon-Busters\t1\nGirl I Like Forgot Her Glasses\tGirl-I-Like-Forgot-Her-Glasses\t1\nAddicted to Curry\tAddicted-to-Curry\t1\nDay Before Summer\tDay-Before-Summer\t1\nPolyphonica\tPolyphonica\t1\nMaid I Hired Recently is Mysteriou...\tMaid-I-Hired-Recently-is-Mysterious\t1\nOrb: On the Movements of the Earth\tOrb-On-the-Movements-of-the-Earth\t1\nKurenai\tKurenai\t1\nLost+Brain\tLost-Brain\t1\nIga no Kabamaru\tIga-no-Kabamaru\t1\nDragon Zakura\tDragon-Zakura\t1\nSentenced to Be a Hero\tSentenced-to-Be-a-Hero\t1\nHell Mode\tHell-Mode\t1\nPandora in the Crimson Shell\tPandora-in-the-Crimson-Shell\t1\nTuxedo Gin\tTuxedo-Gin\t1\nMy Dear One\tMy-Dear-One\t1\nElusive Samurai\tElusive-Samurai\t1\nKarasuma Kyoko's Case Files\tKarasuma-Kyoko-s-Case-Files\t1\nSteam Detectives\tSteam-Detectives\t1\nJackals\tJackals\t1\nMurciélago\tMurci%C3%A9lago\t1\nSophistry School, the Ghost Story ...\tSophistry-School-the-Ghost-Story-of-Yotsuya\t1\nFanfare of Adolescence\tFanfare-of-Adolescence\t1\nTwinkle Crusaders\tTwinkle-Crusaders\t1\nWe Are All Pitiful\tWe-Are-All-Pitiful\t1\nGhost Talker's Daydream\tGhost-Talker-s-Daydream\t1\nArgevollen\tArgevollen\t1\nComic Artist and His Assistants\tComic-Artist-and-His-Assistants\t1\nKaramade Love km\tKaramade-Love-km\t1\nEmpty Box and the Zeroth Maria\tEmpty-Box-and-the-Zeroth-Maria\t1\nShinigamihime no Saikon\tShinigamihime-no-Saikon\t1\nLet's Walk Straight\tLet-s-Walk-Straight\t1\nCyborg Kuro-chan\tCyborg-Kuro-chan\t1\nIn the Land of Leadale\tIn-the-Land-of-Leadale\t1\nGold Digger\tGold-Digger\t1\nFantasista\tFantasista\t1\nSakura Gari\tSakura-Gari\t1\nInuyashiki: Last Hero\tInuyashiki-Last-Hero\t1\nWorld of Narue\tWorld-of-Narue\t1\nKomori-san Can't Decline\tKomori-san-Can-t-Decline\t1\nPeach Boy Riverside\tPeach-Boy-Riverside\t1\nTsubasa: Those With Wings\tTsubasa-Those-With-Wings\t1\nMajin Bone\tMajin-Bone\t1\nIf I Could Reach You\tIf-I-Could-Reach-You\t1\nDealing with Mikadono Sisters is a...\tDealing-with-Mikadono-Sisters-is-a-Breeze\t1\nSakura Mau Otome no Rondo\tSakura-Mau-Otome-no-Rondo\t1\nTrash/トラッシュ\tTrash-%E3%83%88%E3%83%A9%E3%83%83%E3%82%B7%E3%83%A5\t1\nCute x Guy\tCute-x-Guy\t1\nWaiting for Spring\tWaiting-for-Spring\t1\nElectromagnetic Girlfriend\tElectromagnetic-Girlfriend\t1\nThis Boy is a Professional Wizard\tThis-Boy-is-a-Professional-Wizard\t1\nDenno Bokenki Webdiver\tDenno-Bokenki-Webdiver\t1\nMobile Suit Gundam GQuuuuuuX\tMobile-Suit-Gundam-GQuuuuuuX\t1\nFlowers of Evil/惡の華\tFlowers-of-Evil-%E6%83%A1%E3%81%AE%E8%8F%AF\t1\nDenki-gai no Honya-san\tDenki-gai-no-Honya-san\t1\nAgent Aika\tAgent-Aika\t1\nYou & Scandal\tYou-Scandal\t1\nAge 12\tAge-12\t1\nSengoku Night Blood\tSengoku-Night-Blood\t1\nGaiking: Legend of Daiku-Maryu\tGaiking-Legend-of-Daiku-Maryu\t1\nSummer Storm\tSummer-Storm\t1\nY Square\tY-Square\t1\nAlien Stage\tAlien-Stage\t1\nRyuuroden\tRyuuroden\t1\nIchigeki Sacchu!! HoiHoi-san\tIchigeki-Sacchu-HoiHoi-san\t1\nUnlimited Fafnir\tUnlimited-Fafnir\t1\nA Way To Protect You, Sweetheart\tA-Way-To-Protect-You-Sweetheart\t1\nBelle\tBelle\t1\nEncouragement of Climb\tEncouragement-of-Climb\t1\nBeast tamer\tBeast-tamer\t1\nEnchanter\tEnchanter\t1\nSora Log\tSora-Log\t1\nChouchou Nannan\tChouchou-Nannan\t1\nRemarried Empress\tRemarried-Empress\t1\nFlying Witch\tFlying-Witch\t1",
  book: "Harry Potter\tHarry-Potter\t852000\nTwilight\tTwilight\t223000\nPercy Jackson and the Olympians\tPercy-Jackson-and-the-Olympians\t81200\nLord of the Rings\tLord-of-the-Rings\t58100\nHunger Games\tHunger-Games\t46700\nWarriors\tWarriors\t27400\nShadowhunter Chronicles\tShadowhunter-Chronicles\t19400\nMaximum Ride\tMaximum-Ride\t17000\nHobbit\tHobbit\t13000\nChronicles of Narnia\tChronicles-of-Narnia\t12900\nPhantom of the Opera\tPhantom-of-the-Opera\t12800\nA Song of Ice and Fire\tA-Song-of-Ice-and-Fire\t10700\nGossip Girl\tGossip-Girl\t10400\nOutsiders\tOutsiders\t10000\nVampire Academy\tVampire-Academy\t8700\nDivergent Trilogy\tDivergent-Trilogy\t8400\nSong of the Lioness\tSong-of-the-Lioness\t8000\nInheritance Cycle\tInheritance-Cycle\t6300\nSilmarillion\tSilmarillion\t6100\nPride and Prejudice\tPride-and-Prejudice\t6000\nJanet Evanovich\tJanet-Evanovich\t5800\nArtemis Fowl\tArtemis-Fowl\t5500\nFairy Tales\tFairy-Tales\t5400\nAnimorphs\tAnimorphs\t5300\nLes Miserables\tLes-Miserables\t4500\nGallagher Girls\tGallagher-Girls\t4500\nAlex Rider\tAlex-Rider\t4400\nSherlock Holmes\tSherlock-Holmes\t4300\nBible\tBible\t4300\nFifty Shades Trilogy\tFifty-Shades-Trilogy\t4100\nSookie Stackhouse Southern Vampire...\tSookie-Stackhouse-Southern-Vampire-Mysteries\t3800\nClique\tClique\t3800\nVampires\tVampires\t3700\nPeter Pan\tPeter-Pan\t3200\nMaze Runner Trilogy\tMaze-Runner-Trilogy\t3100\n39 Clues\t39-Clues\t2800\nRedwall\tRedwall\t2300\nSkulduggery Pleasant series\tSkulduggery-Pleasant-series\t2200\nRanger's Apprentice\tRanger-s-Apprentice\t2200\nDiscworld\tDiscworld\t2200\nWings of Fire\tWings-of-Fire\t2100\nHardy Boys/Nancy Drew\tHardy-Boys-Nancy-Drew\t2100\nA Series of Unfortunate Events\tA-Series-of-Unfortunate-Events\t2000\nGood Omens\tGood-Omens\t2000\nWorm\tWorm\t1900\nSisters Grimm\tSisters-Grimm\t1900\nVampire Diaries\tVampire-Diaries\t1900\nDarren Shan Saga/Cirque du Freak\tDarren-Shan-Saga-Cirque-du-Freak\t1900\nAlice in Wonderland\tAlice-in-Wonderland\t1800\nDevil Wears Prada\tDevil-Wears-Prada\t1800\nMediator\tMediator\t1700\nNight World series\tNight-World-series\t1700\nLord of the Flies\tLord-of-the-Flies\t1600\nHouse of Night\tHouse-of-Night\t1600\nDarkest Powers\tDarkest-Powers\t1600\nMorganville Vampires\tMorganville-Vampires\t1600\nForgotten Realms\tForgotten-Realms\t1600\nProtector of the Small Quartet\tProtector-of-the-Small-Quartet\t1500\nHis Dark Materials\tHis-Dark-Materials\t1400\nWheel of Time\tWheel-of-Time\t1400\nHost\tHost\t1400\nSelection Trilogy\tSelection-Trilogy\t1400\nCharlie and the Chocolate Factory\tCharlie-and-the-Chocolate-Factory\t1300\nAnne of Green Gables series\tAnne-of-Green-Gables-series\t1300\nA Court of Thorns and Roses\tA-Court-of-Thorns-and-Roses\t1200\nDresden Files\tDresden-Files\t1200\nGone with the Wind\tGone-with-the-Wind\t1200\nGone\tGone\t1200\nValdemar universe\tValdemar-universe\t1100\nHoles\tHoles\t1100\nKeeper of the Lost Cities\tKeeper-of-the-Lost-Cities\t1000\nKane Chronicles\tKane-Chronicles\t972\nSecret Circle series\tSecret-Circle-series\t969\nLunar Chronicles\tLunar-Chronicles\t958\nPrincess Diaries\tPrincess-Diaries\t886\nDragonlance\tDragonlance\t870\nInkheart Trilogy\tInkheart-Trilogy\t869\nBaby Sitters Club\tBaby-Sitters-Club\t812\nUnderland Chronicles\tUnderland-Chronicles\t799\n100% Wolf\t100-Wolf\t780\nThrone of Glass series\tThrone-of-Glass-series\t749\nFault in Our Stars\tFault-in-Our-Stars\t746\nDragonriders of Pern series\tDragonriders-of-Pern-series\t735\nCarmilla\tCarmilla\t731\nCarry On\tCarry-On\t715\nCoraline\tCoraline\t709\nHitchhiker's Guide to the Galaxy\tHitchhiker-s-Guide-to-the-Galaxy\t706\nGemma Doyle Trilogy\tGemma-Doyle-Trilogy\t699\nLorien Legacies\tLorien-Legacies\t682\nTo Kill a Mockingbird\tTo-Kill-a-Mockingbird\t675\nKingdom Keepers\tKingdom-Keepers\t636\nPhantom Stallion\tPhantom-Stallion\t633\nGoosebumps\tGoosebumps\t613\nCharlie Bone\tCharlie-Bone\t603\nBartimaeus Trilogy\tBartimaeus-Trilogy\t580\nBloodlines series\tBloodlines-series\t576\nDr. Seuss series\tDr-Seuss-series\t571\nBridge to Terabithia\tBridge-to-Terabithia\t570\nImmortals\tImmortals\t566\n1984\t1984\t565\nYoung Wizards\tYoung-Wizards\t553\nGiver\tGiver\t552\nHush, Hush\tHush-Hush\t540\nOld Kingdom/Abhorsen series\tOld-Kingdom-Abhorsen-series\t535\nCharles Dickens\tCharles-Dickens\t525\nDaughters of the Moon\tDaughters-of-the-Moon\t516\nFablehaven\tFablehaven\t505\n1-800-Where-R-You\t1-800-Where-R-You\t504\nNew Jedi Order\tNew-Jedi-Order\t504\nElla Enchanted\tElla-Enchanted\t502\nLittle Women\tLittle-Women\t493\nIn The Forests of the Night\tIn-The-Forests-of-the-Night\t490\nDark Tower series\tDark-Tower-series\t488\n13 to Life\t13-to-Life\t485\nDeltora Quest series\tDeltora-Quest-series\t483\nJedi Apprentice\tJedi-Apprentice\t481\nCherub\tCherub\t480\nLeviathan series\tLeviathan-series\t478\nBlack Jewels Trilogy\tBlack-Jewels-Trilogy\t468\n1632 series\t1632-series\t462\n310 series\t310-series\t455\nDalemark Quartet\tDalemark-Quartet\t447\nDark-Hunter series\tDark-Hunter-series\t446\nCircle Universe\tCircle-Universe\t445\nBlack Magician Trilogy\tBlack-Magician-Trilogy\t439\nJane Eyre\tJane-Eyre\t438\nGrisha Trilogy\tGrisha-Trilogy\t432\nChronicles of Vladimir Tod\tChronicles-of-Vladimir-Tod\t425\nHollows series\tHollows-series\t421\nBook Thief\tBook-Thief\t421\nSix of Crows\tSix-of-Crows\t419\nPrivate\tPrivate\t419\nVampire Kisses\tVampire-Kisses\t418\nFangirl\tFangirl\t414\nCthulhu Mythos\tCthulhu-Mythos\t402\nNorth and South\tNorth-and-South\t401\nEmma\tEmma\t397\nGreat Gatsby\tGreat-Gatsby\t394\nMiss Peregrine's Home for Peculiar...\tMiss-Peregrine-s-Home-for-Peculiar-Children\t382\nWatership Down\tWatership-Down\t381\nRaven Cycle\tRaven-Cycle\t374\nPendragon\tPendragon\t374\nSweep\tSweep\t367\n13 1/2\t13-1-2\t355\nDollanganger Saga\tDollanganger-Saga\t354\nRobin Hood\tRobin-Hood\t348\nSammy Keyes\tSammy-Keyes\t340\nFrankenstein\tFrankenstein\t336\nHunchback of Notre Dame\tHunchback-of-Notre-Dame\t334\nIron Fey Series\tIron-Fey-Series\t332\nDavid Eddings\tDavid-Eddings\t328\nScarlet Pimpernel\tScarlet-Pimpernel\t328\nRobert Langdon series\tRobert-Langdon-series\t327\nUglies\tUglies\t324\nDune\tDune\t323\nRomeo and Juliet\tRomeo-and-Juliet\t319\nSleepy Hollow\tSleepy-Hollow\t316\nd'Artagnan Romances\td-Artagnan-Romances\t314\nBridget Jones' Diary\tBridget-Jones-Diary\t314\nTrixie Belden\tTrixie-Belden\t311\nH.I.V.E.\tH-I-V-E\t301\nWitcher/Wiedźmin, Andrzej Sapkowsk...\tWitcher-Wied%C5%BAmin-Andrzej-Sapkowski\t301\nBlood And Chocolate\tBlood-And-Chocolate\t301\nConfessions of Georgia Nicolson\tConfessions-of-Georgia-Nicolson\t300\nEdgar Allan Poe\tEdgar-Allan-Poe\t298\nThief Lord\tThief-Lord\t296\nTuck Everlasting\tTuck-Everlasting\t295\nSisterhood of the Traveling Pants\tSisterhood-of-the-Traveling-Pants\t293\nLockwood & Co.\tLockwood-Co\t291\nFallen, Lauren Kate\tFallen-Lauren-Kate\t291\nDark is Rising Sequence\tDark-is-Rising-Sequence\t290\nMercy Thompson series\tMercy-Thompson-series\t290\nCal Leandros\tCal-Leandros\t288\nFinding Sky\tFinding-Sky\t286\nGuardians of Ga'Hoole\tGuardians-of-Ga-Hoole\t283\nSecret Garden\tSecret-Garden\t280\nAmerican Girl\tAmerican-Girl\t279\nWicked series\tWicked-series\t279\nMagnus Chase and the Gods of Asgar...\tMagnus-Chase-and-the-Gods-of-Asgard\t277\nEverworld\tEverworld\t277\nBlue Bloods\tBlue-Bloods\t277\nBeka Cooper series\tBeka-Cooper-series\t266\nDracula\tDracula\t265\nCarpathian Series\tCarpathian-Series\t264\nSense and Sensibility\tSense-and-Sensibility\t262\nDiary of a Wimpy Kid\tDiary-of-a-Wimpy-Kid\t256\nIt\tIt\t251\nSchool for Good and Evil\tSchool-for-Good-and-Evil\t249\nA Coming Evil\tA-Coming-Evil\t248\nOrson Scott Card\tOrson-Scott-Card\t248\nLeft Behind\tLeft-Behind\t248\nRed Queen\tRed-Queen\t247\nPerks of Being a Wallflower\tPerks-of-Being-a-Wallflower\t246\nGuardians of Time\tGuardians-of-Time\t246\nWicked Lovely\tWicked-Lovely\t245\nPersuasion\tPersuasion\t243\nDark Artifices\tDark-Artifices\t241\nPretty Little Liars series\tPretty-Little-Liars-series\t238\nGraceling Realm series\tGraceling-Realm-series\t235\nSeptimus Heap\tSeptimus-Heap\t233\nCatcher in the Rye\tCatcher-in-the-Rye\t232\nSecrets of the Immortal Nicholas F...\tSecrets-of-the-Immortal-Nicholas-Flamel\t232\nThirteen Reasons Why\tThirteen-Reasons-Why\t232\nPippi Longstocking\tPippi-Longstocking\t231\nOf Mice and Men\tOf-Mice-and-Men\t230\nModern Faerie Tales\tModern-Faerie-Tales\t226\nHeartland\tHeartland\t223\nGreen Rider\tGreen-Rider\t219\nSpirit Animals\tSpirit-Animals\t219\nOdyssey\tOdyssey\t217\nCaster Chronicles\tCaster-Chronicles\t214\nForbidden Game series\tForbidden-Game-series\t213\nPellinor\tPellinor\t206\nFandom\tFandom\t206\nSweet Valley series\tSweet-Valley-series\t206\nA Separate Peace\tA-Separate-Peace\t204\nKeys to the Kingdom\tKeys-to-the-Kingdom\t202\nSherwood Smith\tSherwood-Smith\t201\nWinnie-the-Pooh\tWinnie-the-Pooh\t199\nLegend series\tLegend-series\t198\nMiles Vorkosigan\tMiles-Vorkosigan\t195\nKiesha'ra\tKiesha-ra\t194\nHomer\tHomer\t192\nWomen of the Otherworld\tWomen-of-the-Otherworld\t191\nWolves of Mercy Falls series\tWolves-of-Mercy-Falls-series\t191\nAvalon Web of Magic\tAvalon-Web-of-Magic\t190\nPenderwicks series\tPenderwicks-series\t189\nQueen's Thief series\tQueen-s-Thief-series\t188\nA-List\tA-List\t188\nMartian\tMartian\t188\nLittle Red Riding Hood\tLittle-Red-Riding-Hood\t187\nWorld War Z\tWorld-War-Z\t179\nVirals\tVirals\t178\nDr. Jekyll and Mr. Hyde\tDr-Jekyll-and-Mr-Hyde\t177\nColdfire Trilogy\tColdfire-Trilogy\t176\nDork Diaries\tDork-Diaries\t176\nYoung Jedi Knights\tYoung-Jedi-Knights\t171\nLittle House series\tLittle-House-series\t171\nLooking for Alaska\tLooking-for-Alaska\t170\nSilverwing\tSilverwing\t170\n13th Reality series\t13th-Reality-series\t169\nEnid Blyton\tEnid-Blyton\t164\nDrake Chronicles\tDrake-Chronicles\t164\nPower of Five series\tPower-of-Five-series\t164\nZombie Survival Guide\tZombie-Survival-Guide\t163\nEnchanted Forest\tEnchanted-Forest\t160\n32c That's Me\t32c-That-s-Me\t160\nWuthering Heights\tWuthering-Heights\t158\nEnder's Game series\tEnder-s-Game-series\t157\nDemonata\tDemonata\t156\nHeist Society\tHeist-Society\t155\nJeeves\tJeeves\t154\nKingkiller Chronicle\tKingkiller-Chronicle\t154\nSaddle Club\tSaddle-Club\t153\nPicture of Dorian Gray\tPicture-of-Dorian-Gray\t152\nShatter Me\tShatter-Me\t152\nLong Walk\tLong-Walk\t152\nTo All the Boys I've Loved Before\tTo-All-the-Boys-I-ve-Loved-Before\t151\nLloyd Alexander\tLloyd-Alexander\t150\nSwallows and Amazons series\tSwallows-and-Amazons-series\t149\nEmpyrean series\tEmpyrean-series\t149\nTiger's Curse Series\tTiger-s-Curse-Series\t149\nNoughts and Crosses\tNoughts-and-Crosses\t148\nCarrie\tCarrie\t147\nWarm Bodies\tWarm-Bodies\t146\nDinotopia\tDinotopia\t146\nMother Daughter Book Club\tMother-Daughter-Book-Club\t145\nEarth's Children\tEarth-s-Children\t145\nFearless\tFearless\t144\nMysterious Benedict Society series\tMysterious-Benedict-Society-series\t144\nVampirates series\tVampirates-series\t140\nChaos Walking series\tChaos-Walking-series\t138\nImmortals series\tImmortals-series\t136\nUnwind\tUnwind\t133\nAnimals\tAnimals\t133\nMidnighters\tMidnighters\t132\nCrucible\tCrucible\t132\nBeowulf\tBeowulf\t132\nStormlight Archive\tStormlight-Archive\t131\nGreen Ember Series\tGreen-Ember-Series\t131\nTemeraire\tTemeraire\t130\nStrange Angels\tStrange-Angels\t130\nSpeak\tSpeak\t127\nAn Unfortunate Fairy Tale\tAn-Unfortunate-Fairy-Tale\t127\nMary Russell series\tMary-Russell-series\t126\nMy Sister's Keeper\tMy-Sister-s-Keeper\t126\nTrickster series\tTrickster-series\t125\nAscendance Trilogy\tAscendance-Trilogy\t125\nStudy series\tStudy-series\t125\nAfter series\tAfter-series\t124\nAnimal Farm\tAnimal-Farm\t123\nMarion Zimmer Bradley\tMarion-Zimmer-Bradley\t123\nMe Before You\tMe-Before-You\t123\nA Christmas Carol\tA-Christmas-Carol\t123\nSummer Trilogy\tSummer-Trilogy\t121\nMansfield Park\tMansfield-Park\t121\nHercule Poirot series\tHercule-Poirot-series\t119\nTerry Brooks\tTerry-Brooks\t119\nAvalon High\tAvalon-High\t116\nPrice of Salt\tPrice-of-Salt\t115\nFahrenheit 451\tFahrenheit-451\t114\nSimon vs. the Homo Sapiens Agenda\tSimon-vs-the-Homo-Sapiens-Agenda\t114\nChronicles of Ancient Darkness\tChronicles-of-Ancient-Darkness\t113\nTom Clancy\tTom-Clancy\t112\nMedoran Chronicles\tMedoran-Chronicles\t112\nBoy Meets Girl\tBoy-Meets-Girl\t112\nDelirium\tDelirium\t112\nMemorias de Idhún\tMemorias-de-Idh%C3%BAn\t110\nTime Machine\tTime-Machine\t110\nLittle White Horse\tLittle-White-Horse\t108\nNeverwhere\tNeverwhere\t108\nMistborn Trilogy\tMistborn-Trilogy\t107\nAll American Girl\tAll-American-Girl\t106\nAbout a Boy\tAbout-a-Boy\t106\nRomance of the 3  Kingdoms\tRomance-of-the-3-Kingdoms\t105\nStravaganza\tStravaganza\t103\nNight Huntress series\tNight-Huntress-series\t103\nDemon Headmaster\tDemon-Headmaster\t102\nAlpha Force\tAlpha-Force\t102\nFallen\tFallen\t102\nDarkest Minds\tDarkest-Minds\t100\nIliad\tIliad\t100\nBook of Amber\tBook-of-Amber\t100\nMatched\tMatched\t99\nBooks of Ember\tBooks-of-Ember\t98\nFoundation\tFoundation\t97\nDrama! series\tDrama-series\t97\nBlack Stallion\tBlack-Stallion\t97\nДом, в котором... series\t%D0%94%D0%BE%D0%BC-%D0%B2-%D0%BA%D0%BE%D1%82%D0%BE%D1%80%D0%BE%D0%BC-series\t97\nAll for the Game series\tAll-for-the-Game-series\t95\nMemoirs of a Geisha\tMemoirs-of-a-Geisha\t95\nPenryn & the End of Days\tPenryn-the-End-of-Days\t94\nCompanions Quartet\tCompanions-Quartet\t94\nSomeone Like You\tSomeone-Like-You\t94\nHollow Kingdom Trilogy\tHollow-Kingdom-Trilogy\t93\nWingfeather Saga\tWingfeather-Saga\t92\nZombie Fallout\tZombie-Fallout\t92\nBoy/Girl Battle Series\tBoy-Girl-Battle-Series\t92\nCormoran Strike Series\tCormoran-Strike-Series\t92\nPerfect Chemistry\tPerfect-Chemistry\t92\nStreet of a Thousand Blossoms\tStreet-of-a-Thousand-Blossoms\t91\nMillennium Trilogy\tMillennium-Trilogy\t90\nAmerican Gods\tAmerican-Gods\t90\nLast Apprentice series/Wardstone C...\tLast-Apprentice-series-Wardstone-Chronicles\t90\nThoroughbred\tThoroughbred\t90\nI Am Legend\tI-Am-Legend\t89\nEdge Chronicles\tEdge-Chronicles\t89\nA Kingdom of Dreams\tA-Kingdom-of-Dreams\t89\nCassandra Palmer Series\tCassandra-Palmer-Series\t88\nTrials of Apollo series\tTrials-of-Apollo-series\t88\nObernewtyn\tObernewtyn\t87\nTruth About Forever\tTruth-About-Forever\t87\nDear John\tDear-John\t86\nBoy In the Striped Pajamas\tBoy-In-the-Striped-Pajamas\t86\nNorthanger Abbey\tNorthanger-Abbey\t86\nLovely Bones\tLovely-Bones\t85\nGuardians of Childhood series\tGuardians-of-Childhood-series\t85\nLurlene McDaniel\tLurlene-McDaniel\t85\nJust Listen\tJust-Listen\t84\nHonor Harrington\tHonor-Harrington\t84\nSharpe Series\tSharpe-Series\t84\nOz Series\tOz-Series\t83\nGeronimo Stilton\tGeronimo-Stilton\t83\nMagisterium series\tMagisterium-series\t82\nTomorrow series\tTomorrow-series\t82\nPirates of the Caribbean: Jack Spa...\tPirates-of-the-Caribbean-Jack-Sparrow\t81\nWings series\tWings-series\t81\nHandmaid's Tale\tHandmaid-s-Tale\t81\nTreasure Island, Robert Louis Stev...\tTreasure-Island-Robert-Louis-Stevenson\t80\nA Dirty Job\tA-Dirty-Job\t80\nCasson Family Series\tCasson-Family-Series\t79\nFolk of the Air series\tFolk-of-the-Air-series\t78\nEvernight\tEvernight\t78\nStargirl\tStargirl\t77\nIf I Stay\tIf-I-Stay\t76\nWar of the Worlds\tWar-of-the-Worlds\t76\nFever Series\tFever-Series\t76\nWar and Peace\tWar-and-Peace\t76\nWitch & Wizard\tWitch-Wizard\t75\nAnd Then There Were None\tAnd-Then-There-Were-None\t75\nFlipped\tFlipped\t74\nWolves of the Beyond\tWolves-of-the-Beyond\t74\n13 Little Blue Envelopes\t13-Little-Blue-Envelopes\t73\nHoot\tHoot\t73\nHeir series\tHeir-series\t73\nIngo\tIngo\t72\nKite Runner\tKite-Runner\t72\nBiggles series\tBiggles-series\t71\nA Child Called It\tA-Child-Called-It\t71\nAbraham Lincoln: Vampire Hunter\tAbraham-Lincoln-Vampire-Hunter\t71\nAlpha and Omega series\tAlpha-and-Omega-series\t70\nCount of Monte Cristo\tCount-of-Monte-Cristo\t70\nA New Beginning to An Old Ending\tA-New-Beginning-to-An-Old-Ending\t70\nA Little Princess\tA-Little-Princess\t70\nLast Unicorn\tLast-Unicorn\t70\nReady Player One\tReady-Player-One\t70\nEleanor and Park\tEleanor-and-Park\t70\nGhost Bird Series\tGhost-Bird-Series\t68\nPaper Towns\tPaper-Towns\t67\nDark Visions series\tDark-Visions-series\t67\nClive Barker\tClive-Barker\t67\nPoppy Z Brite\tPoppy-Z-Brite\t67\nSeekers series\tSeekers-series\t66\nAll Souls Trilogy\tAll-Souls-Trilogy\t66\nLe Pacte des Marchombres\tLe-Pacte-des-Marchombres\t66\nBeastly\tBeastly\t66\nNERDS\tNERDS\t66\nLooking Glass Wars Trilogy\tLooking-Glass-Wars-Trilogy\t66\nFan Art\tFan-Art\t66\nLove Ya, Babe\tLove-Ya-Babe\t65\nBroken Sky\tBroken-Sky\t65\nMatthew Reilly\tMatthew-Reilly\t64\nShapeshifter\tShapeshifter\t64\nAnimals of Farthing Wood\tAnimals-of-Farthing-Wood\t64\nTime Traveler's Wife\tTime-Traveler-s-Wife\t63\nScorpio Races\tScorpio-Races\t63\nTara Duncan series\tTara-Duncan-series\t63\nKushiel's Legacy series\tKushiel-s-Legacy-series\t63\nEarthsea Trilogy\tEarthsea-Trilogy\t62\nJonathan Strange & Mr. Norrell\tJonathan-Strange-Mr-Norrell\t62\nDragon's Bait\tDragon-s-Bait\t61\nThis Lullaby\tThis-Lullaby\t60\nEl Ciclo de la Luna Roja\tEl-Ciclo-de-la-Luna-Roja\t60\nLast Song\tLast-Song\t60\nGreat Expectations\tGreat-Expectations\t60\nLords Of The Underworld series\tLords-Of-The-Underworld-series\t59\nAlong for the Ride\tAlong-for-the-Ride\t59\nKatherine Kurtz\tKatherine-Kurtz\t59\nDaughter of Smoke and Bone\tDaughter-of-Smoke-and-Bone\t59\nXanth\tXanth\t58\nDragon Rider\tDragon-Rider\t58\nCaptain Underpants\tCaptain-Underpants\t58\nAbarat series\tAbarat-series\t58\nMatt Cruse series\tMatt-Cruse-series\t58\nA Grief Observed\tA-Grief-Observed\t58\nTender is the Night\tTender-is-the-Night\t58\nOn Writing\tOn-Writing\t58\nDeath Gate Cycle\tDeath-Gate-Cycle\t57\nNightshade series\tNightshade-series\t57\nHistorian\tHistorian\t57\nStand\tStand\t57\nWintergirls\tWintergirls\t56\nLittle Prince\tLittle-Prince\t56\nMatilda\tMatilda\t56\nPendergast series\tPendergast-series\t55\nEnemy\tEnemy\t55\nAdventures of Huckleberry Finn\tAdventures-of-Huckleberry-Finn\t55\nT*Witches\tT-Witches\t55\nCat Royal Adventure\tCat-Royal-Adventure\t55\nMyth Adventures\tMyth-Adventures\t54\nSpiderwick Chronicles\tSpiderwick-Chronicles\t54\nMichael Crichton\tMichael-Crichton\t53\nEver Afters series\tEver-Afters-series\t53\nChalet School\tChalet-School\t53\nGraveyard Book\tGraveyard-Book\t52\nMichael Vey series\tMichael-Vey-series\t52\nNew Species series\tNew-Species-series\t52\nBoy Meets Boy, Lawrence Schimel\tBoy-Meets-Boy-Lawrence-Schimel\t52\nMadeline series\tMadeline-series\t52\nSeven Realms series\tSeven-Realms-series\t52\nBad Boy\tBad-Boy\t51\nSecret Series\tSecret-Series\t51\nJames and the Giant Peach\tJames-and-the-Giant-Peach\t51\nJurassic Park\tJurassic-Park\t51\nFaerie Path\tFaerie-Path\t51\nGordan Korman\tGordan-Korman\t50\nConan series\tConan-series\t50\nShades of London\tShades-of-London\t50\nNight Angel Trilogy\tNight-Angel-Trilogy\t50\nCanterwood Crest series\tCanterwood-Crest-series\t50\nRuby Red/Rubinrot Trilogy\tRuby-Red-Rubinrot-Trilogy\t49\nLast Dragon Chronicles\tLast-Dragon-Chronicles\t49\nRemnants\tRemnants\t49\n13 1/2 Lives of Captain Bluebear\t13-1-2-Lives-of-Captain-Bluebear\t48\nPeter Rabbit series\tPeter-Rabbit-series\t48\nDiana Gabaldon\tDiana-Gabaldon\t48\nLand of Stories\tLand-of-Stories\t48\nSkinjacker Trilogy\tSkinjacker-Trilogy\t48\nWonder\tWonder\t48\nCompanions of the Night\tCompanions-of-the-Night\t48\nChildren of the Lamp\tChildren-of-the-Lamp\t47\nUnicorns of Balinor\tUnicorns-of-Balinor\t47\nMandie series\tMandie-series\t47\nA Wrinkle in Time Trilogy\tA-Wrinkle-in-Time-Trilogy\t47\nIncarceron series\tIncarceron-series\t47\nWolf Moon\tWolf-Moon\t47\nLux series\tLux-series\t47\nPride and Prejudice and Zombies\tPride-and-Prejudice-and-Zombies\t47\nChronicles of Nick\tChronicles-of-Nick\t46\nScarelet Letter\tScarelet-Letter\t46\n4:Play\t4-Play\t46\nEon: Dragoneye Reborn\tEon-Dragoneye-Reborn\t46\n5th Wave series\t5th-Wave-series\t46\nWitch of Blackbird Pond\tWitch-of-Blackbird-Pond\t45\nFirebringer Trilogy\tFirebringer-Trilogy\t45\nTwenty Thousand Leagues Under the ...\tTwenty-Thousand-Leagues-Under-the-Sea\t45\nShadow Falls series\tShadow-Falls-series\t45\nNeverending Story\tNeverending-Story\t45\nLove at Stake series\tLove-at-Stake-series\t45\nBefore I Fall\tBefore-I-Fall\t44\nShining\tShining\t44\nCaptive Prince Trilogy\tCaptive-Prince-Trilogy\t44\nAs I Lay Dying\tAs-I-Lay-Dying\t44\nBrave New World\tBrave-New-World\t44\nSilver Kiss\tSilver-Kiss\t44\nMortal Engines Quartet\tMortal-Engines-Quartet\t44\nPeter Wimsey\tPeter-Wimsey\t44\nJack Reacher series\tJack-Reacher-series\t44\nWolves of Mercy Falls Trilogy\tWolves-of-Mercy-Falls-Trilogy\t44\nIcemark Chronicles\tIcemark-Chronicles\t43\nWereworld\tWereworld\t42\nRhapsody Trilogy\tRhapsody-Trilogy\t42\nJourney to the West\tJourney-to-the-West\t42\nSupernaturalist\tSupernaturalist\t42\nWind On Fire\tWind-On-Fire\t42\nBloody Jack Adventures\tBloody-Jack-Adventures\t42\nA Need So Beautiful\tA-Need-So-Beautiful\t41\nHalo series\tHalo-series\t41\nNeed\tNeed\t40\nSeventh Tower\tSeventh-Tower\t40\nOutlander Series\tOutlander-Series\t40\nSong of Achilles\tSong-of-Achilles\t40\nSingle Romance Novels\tSingle-Romance-Novels\t40\nMegan Meade's Guide to the McGowan...\tMegan-Meade-s-Guide-to-the-McGowan-Boys\t40\nFear Street series\tFear-Street-series\t39\nCadfael\tCadfael\t39\nTeen Idol\tTeen-Idol\t39\nMargaret Peterson Haddix\tMargaret-Peterson-Haddix\t39\nDemon's Lexicon\tDemon-s-Lexicon\t39\nAristotle and Dante Discover the S...\tAristotle-and-Dante-Discover-the-Secrets-of-the-Universe\t39\n13 Treasures Trilogy\t13-Treasures-Trilogy\t39\nMurderbot Diaries\tMurderbot-Diaries\t39\nDreamland\tDreamland\t38\nImmortals After Dark series\tImmortals-After-Dark-series\t38\nCall Me by Your Name\tCall-Me-by-Your-Name\t38\nPsy-Changelings Series\tPsy-Changelings-Series\t38\nPS, I Love You\tPS-I-Love-You\t38\nSight\tSight\t37\nWonderful Wizard of Oz\tWonderful-Wizard-of-Oz\t37\nRapunzel, Rapunzel, Let Down Your ...\tRapunzel-Rapunzel-Let-Down-Your-Hair\t37\nAmelia Peabody Series\tAmelia-Peabody-Series\t37\nRavenloft\tRavenloft\t37\nGoose Girl\tGoose-Girl\t37\nSpooksville\tSpooksville\t37\nGhostgirl series\tGhostgirl-series\t37\nThat Was Then, This is Now\tThat-Was-Then-This-is-Now\t37\nJessica's Guide to Dating on the D...\tJessica-s-Guide-to-Dating-on-the-Dark-Side\t37\nOliver Twist\tOliver-Twist\t36\nKate Daniels series\tKate-Daniels-series\t36\nKnight and Rogue series\tKnight-and-Rogue-series\t36\nBorrowers series\tBorrowers-series\t36\nCanterbury Tales\tCanterbury-Tales\t36\nArthur C. Clarke\tArthur-C-Clarke\t36\nFlowers for Algernon\tFlowers-for-Algernon\t36\nDiadem\tDiadem\t36\nJudy Blume\tJudy-Blume\t36\nPrincess and the Goblin\tPrincess-and-the-Goblin\t36\nA to Z Mysteries\tA-to-Z-Mysteries\t36\nAlphas series\tAlphas-series\t35\nJohnny Tremain\tJohnny-Tremain\t35\nMissing series\tMissing-series\t35\nFolly series\tFolly-series\t35\nHex Hall\tHex-Hall\t35\nNevermore\tNevermore\t35\nAnna and the French Kiss\tAnna-and-the-French-Kiss\t35\nLincoln Lawyer Novels\tLincoln-Lawyer-Novels\t35\nSurvivors\tSurvivors\t35\nYou Don't Know Me\tYou-Don-t-Know-Me\t35\nTudor series\tTudor-series\t35\nSix of Hearts series\tSix-of-Hearts-series\t35\nEmily of New Moon series\tEmily-of-New-Moon-series\t34\nWeetzie Bat\tWeetzie-Bat\t34\nA Cage of Butterflies\tA-Cage-of-Butterflies\t34\nFalling Kingdoms series\tFalling-Kingdoms-series\t34\nOs Sete\tOs-Sete\t34\nStar Trek: New Frontier\tStar-Trek-New-Frontier\t34\nStolen\tStolen\t34\nChemical Garden Trilogy\tChemical-Garden-Trilogy\t33\nReplica\tReplica\t33\nWind in the Willows\tWind-in-the-Willows\t33\nBrotherband Chronicles\tBrotherband-Chronicles\t33\nOmen series\tOmen-series\t33\nStardust\tStardust\t33\nWorldwar series\tWorldwar-series\t33\nSpy School series\tSpy-School-series\t33\nWoman in White\tWoman-in-White\t33\nRowan of Rin series\tRowan-of-Rin-series\t33\nPrivate Peaceful\tPrivate-Peaceful\t33\nAcross the Universe\tAcross-the-Universe\t33\nAirhead\tAirhead\t33\nAnna Dressed in Blood\tAnna-Dressed-in-Blood\t33\nCodex Alera\tCodex-Alera\t33\nLost Souls\tLost-Souls\t33\nDark Life\tDark-Life\t33\nChristine\tChristine\t33\nGood Night Mr Tom\tGood-Night-Mr-Tom\t32\nNightmare Room\tNightmare-Room\t32\nTales of the Frog Princess\tTales-of-the-Frog-Princess\t32\nLove Comes Softly series\tLove-Comes-Softly-series\t32\nUnicorn Chronicles\tUnicorn-Chronicles\t32\nFried Green Tomatoes at the Whistl...\tFried-Green-Tomatoes-at-the-Whistle-Stop-Cafe\t32\nA Knight's Honor\tA-Knight-s-Honor\t32\nJunie B. Jones Collection\tJunie-B-Jones-Collection\t32\nGoddess Test series\tGoddess-Test-series\t31\nMagic Tree House series\tMagic-Tree-House-series\t31\nAnn Rinaldi\tAnn-Rinaldi\t31\nJuliet Marillier\tJuliet-Marillier\t31\nDisney Fairies\tDisney-Fairies\t31\nElsewhere\tElsewhere\t31\nCastaways of the Flying Dutchman s...\tCastaways-of-the-Flying-Dutchman-series\t31\nNight Circus\tNight-Circus\t31\n1Q84\t1Q84\t31\nRainbow Magic\tRainbow-Magic\t31\nHalf Magic\tHalf-Magic\t31\nMara Dyer Trilogy\tMara-Dyer-Trilogy\t31\nMisery\tMisery\t31\nOriginal Sinners series\tOriginal-Sinners-series\t31\nHorrid Henry series\tHorrid-Henry-series\t31\nKissed by an Angel series\tKissed-by-an-Angel-series\t31\nEnola Holmes Mysteries\tEnola-Holmes-Mysteries\t31\nClaidi Journals\tClaidi-Journals\t31\nIt Girl\tIt-Girl\t31\nMirror Visitor Quartet\tMirror-Visitor-Quartet\t30\nTrylle Trilogy\tTrylle-Trilogy\t30\nGormenghast\tGormenghast\t30\nAngel Burn\tAngel-Burn\t30\nLuxe series\tLuxe-series\t30\nAdventurers Wanted\tAdventurers-Wanted\t30\nRoman Mysteries\tRoman-Mysteries\t30\nA Certain Slant of Light\tA-Certain-Slant-of-Light\t30\nDragons in Our Midst\tDragons-in-Our-Midst\t30\nWestmark\tWestmark\t30\nReckoners\tReckoners\t29\nGuild Hunter series\tGuild-Hunter-series\t29\nA Tangled Web\tA-Tangled-Web\t29\nUnearthly\tUnearthly\t29\nLa Quête d'Ewilan\tLa-Qu%C3%AAte-d-Ewilan\t29\nShadow Children series\tShadow-Children-series\t29\nWar and Rememberance\tWar-and-Rememberance\t29\nOne Day\tOne-Day\t29\nLast Hours series\tLast-Hours-series\t29\nSecrets series\tSecrets-series\t29\nAnna Karenina\tAnna-Karenina\t29\nMoby Dick\tMoby-Dick\t29\nA Resurrection of Magic\tA-Resurrection-of-Magic\t29\nStory Girl\tStory-Girl\t28\nHow I live now\tHow-I-live-now\t28\nTunnels\tTunnels\t28\nLast Survivors\tLast-Survivors\t28\nEmbassy Row\tEmbassy-Row\t28\nShort Second Life of Bree Tanner\tShort-Second-Life-of-Bree-Tanner\t28\nImpulse\tImpulse\t28\nOnce Upon a Time series\tOnce-Upon-a-Time-series\t28\nStarcrossed\tStarcrossed\t28\nBeautiful and Damned\tBeautiful-and-Damned\t28\nWake series\tWake-series\t28\nKissing Booth\tKissing-Booth\t28\nSleeping Beauty\tSleeping-Beauty\t28\nWilliam Gibson\tWilliam-Gibson\t28\nK-PAX\tK-PAX\t27\nLady or the Tiger\tLady-or-the-Tiger\t27\nRoad\tRoad\t27\nHavemercy series\tHavemercy-series\t27\nWolf Chronicles\tWolf-Chronicles\t27\nYoung Samurai series\tYoung-Samurai-series\t27\nWater for Elephants\tWater-for-Elephants\t27\nGeorgette Heyer novels\tGeorgette-Heyer-novels\t26\nRenegades\tRenegades\t26\nAncient Future\tAncient-Future\t26\nBoxcar Children\tBoxcar-Children\t26\nChronicles of Elantra\tChronicles-of-Elantra\t26\nSoul Screamers series\tSoul-Screamers-series\t26\nCurious George\tCurious-George\t26\nGentleman Bastard Sequence\tGentleman-Bastard-Sequence\t26\nGrave Robbers Chronicles\tGrave-Robbers-Chronicles\t26\nFantastic Mr. Fox\tFantastic-Mr-Fox\t26\nMel Beeby Agent Angel\tMel-Beeby-Agent-Angel\t26\n23:27\t23-27\t26\nShopaholic series\tShopaholic-series\t25\nDangerous Days of Daniel X\tDangerous-Days-of-Daniel-X\t25\nForest Of Hands And Teeth\tForest-Of-Hands-And-Teeth\t25\nBeyonders\tBeyonders\t25\nTraveler\tTraveler\t25\nRaven Hill Mysteries\tRaven-Hill-Mysteries\t25\nLouis Lamour\tLouis-Lamour\t25\nGeorge Smiley series\tGeorge-Smiley-series\t25\nSquire's Tales\tSquire-s-Tales\t25\nParasol Protectorate Series\tParasol-Protectorate-Series\t25\nKnights of Emerald\tKnights-of-Emerald\t25\nAdventures of Tom Sawyer\tAdventures-of-Tom-Sawyer\t25\nTimeRiders series\tTimeRiders-series\t25\nBeautiful Disaster\tBeautiful-Disaster\t25\nLock and Key\tLock-and-Key\t24\nOne Flew Over The Cuckoo's Nest\tOne-Flew-Over-The-Cuckoo-s-Nest\t24\nBlood Books\tBlood-Books\t24\nHelp\tHelp\t24\nBlue Castle\tBlue-Castle\t24\nNever Let Me Go\tNever-Let-Me-Go\t24\nMurder A-Go-Go Mystery\tMurder-A-Go-Go-Mystery\t24\nA Rose to the Fallen\tA-Rose-to-the-Fallen\t24\nCoalition\tCoalition\t23\nAffinity\tAffinity\t23\nCrossfire series\tCrossfire-series\t23\nCrime and Punishment\tCrime-and-Punishment\t23\nEvil Genius\tEvil-Genius\t23\nLeague\tLeague\t23\nSplintered Series\tSplintered-Series\t23\nParanormalcy\tParanormalcy\t23\nBefore I Die\tBefore-I-Die\t23\nDoctrine of Labyrinths series\tDoctrine-of-Labyrinths-series\t23\nPet Sematary\tPet-Sematary\t23\nHidden World\tHidden-World\t23\nUnwanteds series\tUnwanteds-series\t23\nRaised by Wolves\tRaised-by-Wolves\t23\nDreamcatcher\tDreamcatcher\t23\nBlack Ships\tBlack-Ships\t23\nTom Stoppard\tTom-Stoppard\t22\nChanters of Tremaris Trilogy\tChanters-of-Tremaris-Trilogy\t22\nGay Youth Chronicles\tGay-Youth-Chronicles\t22\nBlood of Eden\tBlood-of-Eden\t22\nBeautiful Dead\tBeautiful-Dead\t22\nBlack Beauty\tBlack-Beauty\t22\nMonstrumologist series\tMonstrumologist-series\t22\nVampire Plagues\tVampire-Plagues\t22\nOne Chance\tOne-Chance\t22\nO'Malley series\tO-Malley-series\t22\nFlirt series\tFlirt-series\t22\nBeyond Illusion series\tBeyond-Illusion-series\t22\nMarley & Me\tMarley-Me\t22\nForbidden\tForbidden\t22\nNovels of the Others\tNovels-of-the-Others\t22\nScary Stories for Stormy Nights\tScary-Stories-for-Stormy-Nights\t22\nGeography Club\tGeography-Club\t22\nRed Rising Trilogy\tRed-Rising-Trilogy\t22\nCharlotte's Web\tCharlotte-s-Web\t22\nRemember Me?\tRemember-Me\t21\nParadise Lost\tParadise-Lost\t21\nViolet Eden Chapters\tViolet-Eden-Chapters\t21\nCovenant series\tCovenant-series\t21\nHalf Bad Trilogy\tHalf-Bad-Trilogy\t21\nCastle Glower series\tCastle-Glower-series\t21\nNewsflesh Trilogy\tNewsflesh-Trilogy\t21\nBooks of the Kingdoms\tBooks-of-the-Kingdoms\t21\nDark Guardian series\tDark-Guardian-series\t21\nGone Girl\tGone-Girl\t21\nAvatars\tAvatars\t21\nAldous Huxley\tAldous-Huxley\t21\nPrincess Academy\tPrincess-Academy\t21\nGeneration Dead\tGeneration-Dead\t21\nLove Story\tLove-Story\t21\nMagic of Ordinary Days\tMagic-of-Ordinary-Days\t20\nDarkangel Trilogy\tDarkangel-Trilogy\t20\nListen!\tListen\t20\nPoison\tPoison\t20\nCrank series\tCrank-series\t20\nMonster Blood Tattoo series\tMonster-Blood-Tattoo-series\t20\nAlex Cross series\tAlex-Cross-series\t20\nSummer of My German Soldier\tSummer-of-My-German-Soldier\t20\nTalon Saga\tTalon-Saga\t20\nSaga of Larten Crepsley\tSaga-of-Larten-Crepsley\t20\nGoddess Girls series\tGoddess-Girls-series\t20\nTapestry\tTapestry\t20\nCurious Incident of the Dog at Nig...\tCurious-Incident-of-the-Dog-at-Night-Time\t20\nLove in the Library\tLove-in-the-Library\t19\nHeartless\tHeartless\t19\nOutlanders\tOutlanders\t19\nSchool of Fear\tSchool-of-Fear\t19\nA Hero at the End of the World\tA-Hero-at-the-End-of-the-World\t19\nMistmantle Chronicles\tMistmantle-Chronicles\t19\nArthur series\tArthur-series\t19\nZoombie Blondes\tZoombie-Blondes\t19\nDublin Murder Squad series\tDublin-Murder-Squad-series\t19\nRobert Asprin\tRobert-Asprin\t19\nScrewtape Letters\tScrewtape-Letters\t19\nWitch Child\tWitch-Child\t19\nSpy High\tSpy-High\t19\nAsylum for Wayward Victorian Girls\tAsylum-for-Wayward-Victorian-Girls\t19\nIncarnations of Immortality\tIncarnations-of-Immortality\t19\nWeather Warden series\tWeather-Warden-series\t19\nFlatland\tFlatland\t19\nDon Quixote\tDon-Quixote\t18\nRobert Heinlein\tRobert-Heinlein\t18\nAeneid\tAeneid\t18\nGhostWalkers\tGhostWalkers\t18\nCrystal Cave\tCrystal-Cave\t18\nBrave Story\tBrave-Story\t18\nDragaera\tDragaera\t18\nSnow Like Ashes Series\tSnow-Like-Ashes-Series\t18\nLaws of Magic\tLaws-of-Magic\t18\nNumber the Stars\tNumber-the-Stars\t18\nChalion series\tChalion-series\t18\nGrandmaster of Demonic Cultivation\tGrandmaster-of-Demonic-Cultivation\t18\nRuby Redfort\tRuby-Redfort\t18\nMonster Hunter series\tMonster-Hunter-series\t18\nChildren's Continuous Series\tChildren-s-Continuous-Series\t18\nFirelight\tFirelight\t18\nBrideshead Revisited\tBrideshead-Revisited\t18\nBlood and Ash Series\tBlood-and-Ash-Series\t18\nArsène Lupin\tArs%C3%A8ne-Lupin\t17\nElemental series\tElemental-series\t17\nGirl, Missing\tGirl-Missing\t17\nAlly's World\tAlly-s-World\t17\nBunnicula series\tBunnicula-series\t17\nYoung Elites series\tYoung-Elites-series\t17\nHeart is a Lonely\tHeart-is-a-Lonely\t17\nOtherworld Series\tOtherworld-Series\t17\nPact\tPact\t17\nAtonement\tAtonement\t17\nMara, Daughter of the Nile\tMara-Daughter-of-the-Nile\t17\nDrama High series\tDrama-High-series\t17\nSpace Trilogy\tSpace-Trilogy\t17\nGoblin Emperor\tGoblin-Emperor\t17\nHandle With Care\tHandle-With-Care\t17\nDexter series\tDexter-series\t17\nLet the Right One In\tLet-the-Right-One-In\t17\nEyes Like Stars\tEyes-Like-Stars\t17\nFriday\tFriday\t17\nClive Cussler\tClive-Cussler\t17\nThree Investigators series\tThree-Investigators-series\t17\nSalem's Lot\tSalem-s-Lot\t16\nChocolate Box Girls\tChocolate-Box-Girls\t16\nNorwegian Railway Stories\tNorwegian-Railway-Stories\t16\nBook of Mormon\tBook-of-Mormon\t16\nCradle series\tCradle-series\t16\nMagicians\tMagicians\t16\nBoy Who Couldn't Die\tBoy-Who-Couldn-t-Die\t16\nSnow-walker\tSnow-walker\t16\nReturn\tReturn\t16\nLeven Thumps\tLeven-Thumps\t16\nOther Side of the Story\tOther-Side-of-the-Story\t16\nMurder Most Unladylike Mysteries\tMurder-Most-Unladylike-Mysteries\t16\n5 Lords of Pain\t5-Lords-of-Pain\t16\nKingmaker, Kingbreaker\tKingmaker-Kingbreaker\t16\nKnights of the Silver Dragon\tKnights-of-the-Silver-Dragon\t16\nMiracles\tMiracles\t16\nTales of Rowan Hood\tTales-of-Rowan-Hood\t16\nAtlas Shrugged\tAtlas-Shrugged\t16\nGirl with a Pearl Earring\tGirl-with-a-Pearl-Earring\t16\nGo Ask Alice\tGo-Ask-Alice\t16\nEverything, Everything\tEverything-Everything\t16\nBooks of Beginning\tBooks-of-Beginning\t16\nShades of Magic series\tShades-of-Magic-series\t16\nMolly Moon series\tMolly-Moon-series\t16\nFirestarter\tFirestarter\t16\nThings They Carried\tThings-They-Carried\t16\nWillow\tWillow\t15\nMiss Marple Stories\tMiss-Marple-Stories\t15\nDark Ones\tDark-Ones\t15\nScary Beautiful\tScary-Beautiful\t15\nChronicles of Chrestomanci\tChronicles-of-Chrestomanci\t15\nTess of the D'Urbervilles\tTess-of-the-D-Urbervilles\t15\nRebecca, Daphne Du Maurier\tRebecca-Daphne-Du-Maurier\t15\nOld Magic\tOld-Magic\t15\nGifted\tGifted\t15\nFragile Things: Short Fictions and...\tFragile-Things-Short-Fictions-and-Wonders\t15\nShutter Island\tShutter-Island\t15\nAbandon\tAbandon\t15\nA Room With a View\tA-Room-With-a-View\t15\nConspiracy of Us\tConspiracy-of-Us\t15\nCurse Workers\tCurse-Workers\t15\nStory Thieves\tStory-Thieves\t15\nCatch-22\tCatch-22\t15\nDragon Keepers Chronicles\tDragon-Keepers-Chronicles\t15\nHeaven Official's Blessing\tHeaven-Official-s-Blessing\t15\nStarshield\tStarshield\t15\nLast Vampire series\tLast-Vampire-series\t15\nAgents of Metal\tAgents-of-Metal\t15\nMelanie Rawn\tMelanie-Rawn\t15\nHalf Moon Investigations\tHalf-Moon-Investigations\t15\nChronicles of Prydain\tChronicles-of-Prydain\t15\nJedi Quest series\tJedi-Quest-series\t15\nSecret Life of Bees\tSecret-Life-of-Bees\t15\nCustodes Noctis series\tCustodes-Noctis-series\t15\nMedusa Project\tMedusa-Project\t15\nOf Poseidon\tOf-Poseidon\t15\nUprooted\tUprooted\t15\nTangerine\tTangerine\t15\nAll the Bright Places\tAll-the-Bright-Places\t14\nRamona Series\tRamona-Series\t14\nTanith Lee\tTanith-Lee\t14\nNight Watch series\tNight-Watch-series\t14\nTales of Demons and Gods\tTales-of-Demons-and-Gods\t14\nThat Summer\tThat-Summer\t14\nScarlett\tScarlett\t14\nWerewolf's Guide to Life\tWerewolf-s-Guide-to-Life\t14\nCrazy Rich Asians Trilogy\tCrazy-Rich-Asians-Trilogy\t14\nPoint Horror series\tPoint-Horror-series\t14\nSavvy\tSavvy\t14\nElemental Masters\tElemental-Masters\t14\nSecret History\tSecret-History\t14\nOracle trilogy\tOracle-trilogy\t14\nLolita\tLolita\t14\nMidnight Texas Series\tMidnight-Texas-Series\t14\nChosen\tChosen\t14\nSeven Wonders series\tSeven-Wonders-series\t14\nBroken Empire\tBroken-Empire\t14\nChina Garden\tChina-Garden\t14\nKeeping You a Secret\tKeeping-You-a-Secret\t14\nMetamorphoses\tMetamorphoses\t14\nA Perfect Ten\tA-Perfect-Ten\t14\nNightrunner series\tNightrunner-series\t14\nInvisible Man\tInvisible-Man\t14\nMagic Thief\tMagic-Thief\t14\nDark Swan series\tDark-Swan-series\t14\nSilver Brumby series\tSilver-Brumby-series\t14\nI, Robot\tI-Robot\t14\nShifters series\tShifters-series\t14\nRiyria Revelations\tRiyria-Revelations\t14\nA Hard Man Is Good To Find\tA-Hard-Man-Is-Good-To-Find\t14\nDead Zone\tDead-Zone\t14\nConspiracy 365\tConspiracy-365\t13\nJane of Lantern Hill\tJane-of-Lantern-Hill\t13\nAirman\tAirman\t13\nChocolate War\tChocolate-War\t13\nBook Of Time\tBook-Of-Time\t13\nHalfblood Chronicles\tHalfblood-Chronicles\t13\nGulliver's Travels\tGulliver-s-Travels\t13\nFirekeeper Saga\tFirekeeper-Saga\t13\nWhite Rabbit Chronicles\tWhite-Rabbit-Chronicles\t13\nJumper series\tJumper-series\t13\nAstonishing Adventures of Fanboy a...\tAstonishing-Adventures-of-Fanboy-and-Goth-Girl\t13\nAlice series\tAlice-series\t13\nUnder the Never Sky series\tUnder-the-Never-Sky-series\t13\nBlue is For Nightmares\tBlue-is-For-Nightmares\t13\nChronicles of the Imaginarium Geog...\tChronicles-of-the-Imaginarium-Geographica\t13\nFantasy Fighters\tFantasy-Fighters\t13\nNightside\tNightside\t13\nReckless series\tReckless-series\t13\nDream Boy\tDream-Boy\t13\nKing’s Blades\tKing-s-Blades\t13\nOmega Chronicles\tOmega-Chronicles\t13\nTairen Soul Series\tTairen-Soul-Series\t13\nBelgariad/Mallorean series\tBelgariad-Mallorean-series\t13\nGirl, Interrupted\tGirl-Interrupted\t13\nAi\tAi\t13\nFreedom series\tFreedom-series\t13\nGoldfinch\tGoldfinch\t13\nArc of a Scythe\tArc-of-a-Scythe\t13\nTracey Beaker Trilogy\tTracey-Beaker-Trilogy\t13\nDraka series\tDraka-series\t13\nPegasus\tPegasus\t13\nDragonkeeper Trilogy\tDragonkeeper-Trilogy\t13\nEmily Windsnap series\tEmily-Windsnap-series\t13\nSeven Deadly Sins\tSeven-Deadly-Sins\t13\nLaundry Files\tLaundry-Files\t13\nFarsala Trilogy\tFarsala-Trilogy\t13\nDen of Shadows\tDen-of-Shadows\t13\nAmerican Psycho\tAmerican-Psycho\t13\nBonus Poetry\tBonus-Poetry\t12\nSeraphina\tSeraphina\t12\nMy Sister the Vampire\tMy-Sister-the-Vampire\t12\nDragon Slippers Trilogy\tDragon-Slippers-Trilogy\t12\nDefine \"Normal\"\tDefine-Normal\t12\nFamiliars\tFamiliars\t12\nMalory Towers\tMalory-Towers\t12\nPhantom Stallion: Wild Horse Islan...\tPhantom-Stallion-Wild-Horse-Island\t12\nCasual Vacancy\tCasual-Vacancy\t12\nAtlantis series\tAtlantis-series\t12\nChicagoland Vampires\tChicagoland-Vampires\t12\nCode Name Verity\tCode-Name-Verity\t12\nAngel Star\tAngel-Star\t12\nRemains of the Day\tRemains-of-the-Day\t12\nSkinned Trilogy\tSkinned-Trilogy\t12\nNineteen Minutes\tNineteen-Minutes\t12\nUnder the Dome\tUnder-the-Dome\t12\nOryx and Crake\tOryx-and-Crake\t12\nRainbow Boys\tRainbow-Boys\t12\nTitanic 2020\tTitanic-2020\t12\nEscape from Furnace\tEscape-from-Furnace\t12\nWearing the Cape series\tWearing-the-Cape-series\t12\nBig Nate\tBig-Nate\t12\nCamp Confidential series\tCamp-Confidential-series\t12\nAgainst the Gods\tAgainst-the-Gods\t12\nTales of the Otori\tTales-of-the-Otori\t12\nLogan Family Series\tLogan-Family-Series\t12\nAge of Fire series\tAge-of-Fire-series\t12\nShadows series\tShadows-series\t12\nCat in the Hat\tCat-in-the-Hat\t12\nGeorgina Kincaid series\tGeorgina-Kincaid-series\t12\nFairy Oak\tFairy-Oak\t12\nGrey Wolves Series\tGrey-Wolves-Series\t12\nPony Club Secrets\tPony-Club-Secrets\t12\nInk Exchange\tInk-Exchange\t12\nSafehold series\tSafehold-series\t12\nMary Higgins Clark\tMary-Higgins-Clark\t12\nAnimal Ark Series\tAnimal-Ark-Series\t12\nGirl Who Could Fly\tGirl-Who-Could-Fly\t12\nTaffy Sinclair\tTaffy-Sinclair\t11\nLucky Star\tLucky-Star\t11\nMajor Crush\tMajor-Crush\t11\nEnglish Patient\tEnglish-Patient\t11\nRedeeming Love\tRedeeming-Love\t11\nDiary of a Teenage Girl series\tDiary-of-a-Teenage-Girl-series\t11\nSkeleton Creek\tSkeleton-Creek\t11\nCulture series\tCulture-series\t11\nWinnie the Horse Gentler\tWinnie-the-Horse-Gentler\t11\nAngela's Ashes\tAngela-s-Ashes\t11\nWrath and the Dawn\tWrath-and-the-Dawn\t11\nSaga of Seven Suns\tSaga-of-Seven-Suns\t11\nCedar Cove series\tCedar-Cove-series\t11\nAngelfire\tAngelfire\t11\nBailey School Kids series\tBailey-School-Kids-series\t11\nAnybody Out There?\tAnybody-Out-There\t11\nWanted!\tWanted\t11\nVampire Stalker\tVampire-Stalker\t11\nFurnace series\tFurnace-series\t11\nMalice\tMalice\t11\nLord of the Mysteries\tLord-of-the-Mysteries\t11\nTalent series\tTalent-series\t11\nDead series\tDead-series\t11\nDeadly Little Secrets\tDeadly-Little-Secrets\t11\nSignificance series\tSignificance-series\t11\nBlackwell Pages\tBlackwell-Pages\t11\nPeeps\tPeeps\t11\nSwindle series\tSwindle-series\t11\nCliff McNish\tCliff-McNish\t11\nJohn Dies at the End\tJohn-Dies-at-the-End\t11\nDesperation\tDesperation\t11\nVicky Angel\tVicky-Angel\t11\nCell\tCell\t11\nScusa Ma Ti Chiamo Amore\tScusa-Ma-Ti-Chiamo-Amore\t11\nNightmares and Dreamscapes\tNightmares-and-Dreamscapes\t11\nVarjak Paw series\tVarjak-Paw-series\t11\nBeast Quest\tBeast-Quest\t11\nBooks of History Chronicles\tBooks-of-History-Chronicles\t11\nBy The Time You Read This, I'll Be...\tBy-The-Time-You-Read-This-I-ll-Be-Dead\t10\nA Thousand Splendid Suns\tA-Thousand-Splendid-Suns\t10\nWillow Falls series\tWillow-Falls-series\t10\nWhere's Waldo?\tWhere-s-Waldo\t10\nSurviving the Applewhites\tSurviving-the-Applewhites\t10\nDear America series\tDear-America-series\t10\nStarcatchers Series\tStarcatchers-Series\t10\nLand of Elyon\tLand-of-Elyon\t10\nTerror Academy series\tTerror-Academy-series\t10\nThrough the Looking Glass\tThrough-the-Looking-Glass\t10\nEast\tEast\t10\nAcademy 7\tAcademy-7\t10\nBZRK\tBZRK\t10\nIvanhoe\tIvanhoe\t10\nBFG\tBFG\t10\nMaking Friends\tMaking-Friends\t10\nEl Juego del Ángel\tEl-Juego-del-%C3%81ngel\t10\nLegend of Eli Monpress\tLegend-of-Eli-Monpress\t10\nY2K-9\tY2K-9\t10\nZom-B\tZom-B\t10\nGuernsey Literary and Potato Peel ...\tGuernsey-Literary-and-Potato-Peel-Pie-Society\t10\nChasing Yesterday series\tChasing-Yesterday-series\t10\nWolves Chronicles\tWolves-Chronicles\t10\nOctober Daye\tOctober-Daye\t10\nTo Survive Divinity\tTo-Survive-Divinity\t10\nWayside School series\tWayside-School-series\t10\nWhen It Happens\tWhen-It-Happens\t10\nWhere the Red Fern Grows\tWhere-the-Red-Fern-Grows\t10\nArcana Chronicles\tArcana-Chronicles\t10\nDeclaration\tDeclaration\t10\nWesting Game\tWesting-Game\t10\nLove Lessons\tLove-Lessons\t10\nAround a Dark Corner\tAround-a-Dark-Corner\t10\nInsignia Trilogy\tInsignia-Trilogy\t10\nDom Casmurro\tDom-Casmurro\t10\nRainmaker\tRainmaker\t10\nBolo series\tBolo-series\t10\nLost Fleet series\tLost-Fleet-series\t10\nKay Scarpetta series\tKay-Scarpetta-series\t10\nA Farewell to Arms\tA-Farewell-to-Arms\t10\nMidnight Breed series\tMidnight-Breed-series\t10\nTrilogy\tTrilogy\t10\nLying Game series\tLying-Game-series\t10\nPact, Wildbow\tPact-Wildbow\t10\nChronicles of the Raven\tChronicles-of-the-Raven\t10\nJasper Fforde\tJasper-Fforde\t10\nInsomnia\tInsomnia\t10\nDemon Trappers series\tDemon-Trappers-series\t10\nTennis Shoes\tTennis-Shoes\t10\nA Tree Grows In Brooklyn\tA-Tree-Grows-In-Brooklyn\t10\nCujo\tCujo\t10\nKeepers of the Lost Cities\tKeepers-of-the-Lost-Cities\t10\nSkandar series\tSkandar-series\t10\nTale of Despereaux\tTale-of-Despereaux\t10\nGoddess Summoning\tGoddess-Summoning\t9\nGrimm Legacy\tGrimm-Legacy\t9\nFive people you meet in heaven\tFive-people-you-meet-in-heaven\t9\nDragon Knights\tDragon-Knights\t9\nA Companion to Wolves\tA-Companion-to-Wolves\t9\nVanity Fair\tVanity-Fair\t9\nGhost and the Goth\tGhost-and-the-Goth\t9\nWizard of Earth Sea\tWizard-of-Earth-Sea\t9\nPillars of the Earth\tPillars-of-the-Earth\t9\nEntwined\tEntwined\t9\nOn the Jellicoe Road\tOn-the-Jellicoe-Road\t9\nExpanse series\tExpanse-series\t9\nBreeds\tBreeds\t9\nSevenwaters Trilogy\tSevenwaters-Trilogy\t9\nEugene Onegin\tEugene-Onegin\t9\nSecret Country\tSecret-Country\t9\nTad Williams\tTad-Williams\t9\nDemon Underground\tDemon-Underground\t9\nHollow\tHollow\t9\nRunelords\tRunelords\t9\nEmperor’s Edge Books\tEmperor-s-Edge-Books\t9\nBone Season series\tBone-Season-series\t9\nRiley Jenson Guardian series\tRiley-Jenson-Guardian-series\t9\nMythos Academy series\tMythos-Academy-series\t9\nTwo Princesses of Bamarre\tTwo-Princesses-of-Bamarre\t9\nSmoke Trilogy\tSmoke-Trilogy\t9\nEmberverse series\tEmberverse-series\t9\nDragon Diaries\tDragon-Diaries\t9\nGamer Girl\tGamer-Girl\t9\nKathy Tyers\tKathy-Tyers\t9\nChrysalids\tChrysalids\t9\nAmazing Days of Abby Hayes\tAmazing-Days-of-Abby-Hayes\t9\nRumble Fish\tRumble-Fish\t9\nGideon Trilogy\tGideon-Trilogy\t9\nErec Rex\tErec-Rex\t9\nEvery Day\tEvery-Day\t9\nCasteel Saga\tCasteel-Saga\t9\nIn Death Series\tIn-Death-Series\t9\nJackson Brodie series\tJackson-Brodie-series\t9\nChild Thief\tChild-Thief\t9\nBad Girls Don't Die series\tBad-Girls-Don-t-Die-series\t9\nEgyptian series\tEgyptian-series\t9\nTime Travelers Quartet\tTime-Travelers-Quartet\t9\nEncyclopedia Brown series\tEncyclopedia-Brown-series\t9\nAre You Alone on Purpose?\tAre-You-Alone-on-Purpose\t9\nBlood Ninja series\tBlood-Ninja-series\t9\nI'll Give You the Sun\tI-ll-Give-You-the-Sun\t9\nA Million Little Pieces\tA-Million-Little-Pieces\t9\nSomething Dark and Holy\tSomething-Dark-and-Holy\t9\nCharlie Parker Mysteries\tCharlie-Parker-Mysteries\t9\nCat Who ... series\tCat-Who-series\t9\nWoman in Black\tWoman-in-Black\t9\nWereling\tWereling\t8\nWill Grayson, Will Grayson\tWill-Grayson-Will-Grayson\t8\nPerfume: The Story of a Murderer/D...\tPerfume-The-Story-of-a-Murderer-Das-Parfum\t8\nHeir Apparent\tHeir-Apparent\t8\nPrincess series\tPrincess-series\t8\nOdd Thomas series\tOdd-Thomas-series\t8\nLast Chance\tLast-Chance\t8\nFive Ancestors series\tFive-Ancestors-series\t8\nDizzy\tDizzy\t8\nL.A. Confidential\tL-A-Confidential\t8\nHouse of the Scorpion\tHouse-of-the-Scorpion\t8\nTo Save a Life\tTo-Save-a-Life\t8\nRuth Galloway Mysteries\tRuth-Galloway-Mysteries\t8\nSchooled\tSchooled\t8\nDark Duet Series\tDark-Duet-Series\t8\nWitch of Turlingham Academy\tWitch-of-Turlingham-Academy\t8\nAudrey, Wait!\tAudrey-Wait\t8\nBreathing Underwater\tBreathing-Underwater\t8\nZenda\tZenda\t8\nGods of Manhattan series\tGods-of-Manhattan-series\t8\nBattlefield Earth\tBattlefield-Earth\t8\nI Hunt Killers\tI-Hunt-Killers\t8\nJacobite Trilogy\tJacobite-Trilogy\t8\nPrivilege series\tPrivilege-series\t8\nMyron Bolitar series\tMyron-Bolitar-series\t8\nFreak the Mighty\tFreak-the-Mighty\t8\nSky is Everywhere\tSky-is-Everywhere\t8\nRoom, Emma Donoghue\tRoom-Emma-Donoghue\t8\nEast of Eden\tEast-of-Eden\t8\nScarab Beetle Series\tScarab-Beetle-Series\t8\nDemian\tDemian\t8\nTarzan series\tTarzan-series\t8\nWuxia\tWuxia\t8\nDramarama\tDramarama\t8\nTex\tTex\t8\nJack Blank Adventure\tJack-Blank-Adventure\t8\nAnnie On My Mind\tAnnie-On-My-Mind\t8\nAge of the Five Trilogy\tAge-of-the-Five-Trilogy\t8\nWhat I Saw and How I Lied\tWhat-I-Saw-and-How-I-Lied\t8\nMy Blood Approves series\tMy-Blood-Approves-series\t8\nAn Ember in the Ashes\tAn-Ember-in-the-Ashes\t8\nRegeneration\tRegeneration\t8\nLegend of Sun Knight\tLegend-of-Sun-Knight\t8\nMasters of Time series\tMasters-of-Time-series\t8\nRedemption of Althalus\tRedemption-of-Althalus\t8\nSiren, Kiera Cass\tSiren-Kiera-Cass\t8\nOther\tOther\t8\nWinds of War\tWinds-of-War\t8\nWhite Fang\tWhite-Fang\t8\nJenna Fox Chronicles\tJenna-Fox-Chronicles\t8\nAfter Obsession\tAfter-Obsession\t8\nDark Tower and Other Stories\tDark-Tower-and-Other-Stories\t8\nTripods series\tTripods-series\t8\nAbolition of Man\tAbolition-of-Man\t8\nCharioteer\tCharioteer\t8\nHeather Wells Mysteries\tHeather-Wells-Mysteries\t8\nSisters Red\tSisters-Red\t8\nHow I Survived Middle School\tHow-I-Survived-Middle-School\t8\nAu Pairs\tAu-Pairs\t8\nRiver of Time Series\tRiver-of-Time-Series\t8\nSomething Wicked This Way Comes\tSomething-Wicked-This-Way-Comes\t8\nMairelon the Magician/Magician's W...\tMairelon-the-Magician-Magician-s-Ward\t8\nA Well-Timed Enchantment\tA-Well-Timed-Enchantment\t8\nDUFF: Designated Ugly Fat Friend\tDUFF-Designated-Ugly-Fat-Friend\t8\nDeverry Series\tDeverry-Series\t8\nTemperance Brennan Novels\tTemperance-Brennan-Novels\t8\nDark Divine\tDark-Divine\t8\nMax Remy\tMax-Remy\t8\nStrain Trilogy\tStrain-Trilogy\t8\nOrdinary Boy series\tOrdinary-Boy-series\t8\nBecause of Winn-Dixie\tBecause-of-Winn-Dixie\t8\nGargoyle Legends Series\tGargoyle-Legends-Series\t8\nLamb\tLamb\t8\nWives and Daughters\tWives-and-Daughters\t8\nVampire Beach series\tVampire-Beach-series\t8\nCut\tCut\t8\nCainsville series\tCainsville-series\t8\nCrown Duel/Court Duel\tCrown-Duel-Court-Duel\t8\nCarve the Mark\tCarve-the-Mark\t7\nHeartstrikers series\tHeartstrikers-series\t7\nAn Abundance of Katherines\tAn-Abundance-of-Katherines\t7\nManiac Magee\tManiac-Magee\t7\nWitch Dreams\tWitch-Dreams\t7\nColor Purple\tColor-Purple\t7\nForgive My Fins\tForgive-My-Fins\t7\nStarship series\tStarship-series\t7\nMonument 14 series\tMonument-14-series\t7\nA Tale of Two Castles\tA-Tale-of-Two-Castles\t7\nFallen, Thomas E. Sniegoski\tFallen-Thomas-E-Sniegoski\t7\nCity of Dreaming Books\tCity-of-Dreaming-Books\t7\nKiller Angels\tKiller-Angels\t7\nPhoenix Files\tPhoenix-Files\t7\nRizzoli & Isles Series\tRizzoli-Isles-Series\t7\nWaterfire Saga\tWaterfire-Saga\t7\nA Mango-Shaped Space\tA-Mango-Shaped-Space\t7\nFairest\tFairest\t7\nKiki Strike series\tKiki-Strike-series\t7\nDark Heavens Trilogy\tDark-Heavens-Trilogy\t7\nSpirit Bear series\tSpirit-Bear-series\t7\nSons of the Dark\tSons-of-the-Dark\t7\nFalcon Quinn\tFalcon-Quinn\t7\nForensic Mystery series\tForensic-Mystery-series\t7\nAnother Faust\tAnother-Faust\t7\nLook For Me By Moonlight\tLook-For-Me-By-Moonlight\t7\nSail Weaver\tSail-Weaver\t7\nGreen Mile\tGreen-Mile\t7\nElantris\tElantris\t7\nFever 1793\tFever-1793\t7\nSteampunk Chronicles\tSteampunk-Chronicles\t7\nAwoken\tAwoken\t7\nGot Fangs?\tGot-Fangs\t7\nFountainhead\tFountainhead\t7\nGuitar Girl\tGuitar-Girl\t7\nQueen of the South\tQueen-of-the-South\t7\nSun Sword series\tSun-Sword-series\t7\nGeek Charming\tGeek-Charming\t7\nCrystal Singer Trilogy\tCrystal-Singer-Trilogy\t7\nWatch series\tWatch-series\t7\nZothique series\tZothique-series\t7\nFoxfire: Confessions of a Girl Gan...\tFoxfire-Confessions-of-a-Girl-Gang\t7\nToughlove\tToughlove\t7\nSweethearts\tSweethearts\t7\nRunning Dream\tRunning-Dream\t7\nFire Bringer\tFire-Bringer\t7\nShadow of the Wind\tShadow-of-the-Wind\t7\nOthers\tOthers\t7\nA Dog's Purpose series\tA-Dog-s-Purpose-series\t7\nOrphans series\tOrphans-series\t7\nMist\tMist\t7\nRelentless Trilogy\tRelentless-Trilogy\t7\nAlfred Tennyson, 1st Baron Tennyso...\tAlfred-Tennyson-1st-Baron-Tennyson\t7\nMagic Flutes\tMagic-Flutes\t7\nFrom the Files of Madison Finn\tFrom-the-Files-of-Madison-Finn\t7\nSun Also Rises\tSun-Also-Rises\t7\nLooking For Alibrandi\tLooking-For-Alibrandi\t7\nFudge series\tFudge-series\t7\nAlcatraz\tAlcatraz\t7\nGiving Tree\tGiving-Tree\t7\nBlaze\tBlaze\t7\nI Am the Messenger\tI-Am-the-Messenger\t7\nRaggedy Ann and Andy series\tRaggedy-Ann-and-Andy-series\t7\nBetween Shades of Grey\tBetween-Shades-of-Grey\t7\nClockwork Century series\tClockwork-Century-series\t7\nShogun\tShogun\t7\nFlambards series\tFlambards-series\t7\nFrozen Fire\tFrozen-Fire\t7\nShark Wars series\tShark-Wars-series\t7\nEyes of the Dragon\tEyes-of-the-Dragon\t7\nDon Camillo Series\tDon-Camillo-Series\t7\nYoung Bond series\tYoung-Bond-series\t7\nIdiot\tIdiot\t7\nGathering Blue\tGathering-Blue\t6\nJaz Parks series\tJaz-Parks-series\t6\nAlbert Campion Mystery\tAlbert-Campion-Mystery\t6\nSlaughterhouse-Five\tSlaughterhouse-Five\t6\nArgeneau Series\tArgeneau-Series\t6\nTesting Trilogy\tTesting-Trilogy\t6\nNight Trilogy\tNight-Trilogy\t6\nDemon Road\tDemon-Road\t6\nHermux Tantamoq\tHermux-Tantamoq\t6\nSea of Trolls\tSea-of-Trolls\t6\nTipping the Velvet\tTipping-the-Velvet\t6\nDoor Within Trilogy\tDoor-Within-Trilogy\t6\nWayward Children series\tWayward-Children-series\t6\nAll Quiet on the Western Front\tAll-Quiet-on-the-Western-Front\t6\nGingersnaps\tGingersnaps\t6\nHalf Upon a Time series\tHalf-Upon-a-Time-series\t6\nNight School series\tNight-School-series\t6\nIf You Could See Me Now\tIf-You-Could-See-Me-Now\t6\nHold Still\tHold-Still\t6\nAcross Five Aprils\tAcross-Five-Aprils\t6\nBet Me\tBet-Me\t6\nBooks of Umber\tBooks-of-Umber\t6\nNevermoor series\tNevermoor-series\t6\nColdest Girl in Coldtown\tColdest-Girl-in-Coldtown\t6\nDungeon Crawler Carl\tDungeon-Crawler-Carl\t6\nPrime of Miss Jean Brodie\tPrime-of-Miss-Jean-Brodie\t6\nRules, Cynthia Lord\tRules-Cynthia-Lord\t6\nSeedfolks\tSeedfolks\t6\nWhite Darkness\tWhite-Darkness\t6\nA Voice in the Distance\tA-Voice-in-the-Distance\t6\nFeed\tFeed\t6\nCaraval\tCaraval\t6\nNo Exit and Three Other Plays\tNo-Exit-and-Three-Other-Plays\t6\nStella Etc.\tStella-Etc\t6\nFire and Ice\tFire-and-Ice\t6\nFell\tFell\t6\nCharlie St. Cloud\tCharlie-St-Cloud\t6\nDear Dumb Diary\tDear-Dumb-Diary\t6\nWess'Har Wars series\tWess-Har-Wars-series\t6\nLast of the Wine\tLast-of-the-Wine\t6\nFar from the Madding Crowd\tFar-from-the-Madding-Crowd\t6\nMaurice\tMaurice\t6\nChange of Heart\tChange-of-Heart\t6\nThis Charming Man\tThis-Charming-Man\t6\nExistence trilogy\tExistence-trilogy\t6\nMaggie Shayne\tMaggie-Shayne\t6\nWraeththu Chronicles\tWraeththu-Chronicles\t6\nFive Kingdoms\tFive-Kingdoms\t6\nKnown Space series\tKnown-Space-series\t6\nAsh\tAsh\t6\nKing Arthur and Her Knights\tKing-Arthur-and-Her-Knights\t6\nGlass series\tGlass-series\t6\nZero Day, Jan Gangsei\tZero-Day-Jan-Gangsei\t6\nIron Druid Chronicles\tIron-Druid-Chronicles\t6\nBloodline series\tBloodline-series\t6\nEverything is Illuminated\tEverything-is-Illuminated\t6\nInheritance Games\tInheritance-Games\t6\nMay Bird\tMay-Bird\t6\nProm Nights from Hell\tProm-Nights-from-Hell\t6\nReincarnation\tReincarnation\t6\nFour Loves\tFour-Loves\t6\nFallen Star Universe\tFallen-Star-Universe\t6\nTill We Have Faces: A Myth Retold\tTill-We-Have-Faces-A-Myth-Retold\t6\nLiving Dead Girl\tLiving-Dead-Girl\t6\nShell House\tShell-House\t6\nAutre-Monde\tAutre-Monde\t6\nFafhrd and the Gray Mouser\tFafhrd-and-the-Gray-Mouser\t6\nAl Capone on Alcatraz\tAl-Capone-on-Alcatraz\t6\nSchool For Dangerous Girls\tSchool-For-Dangerous-Girls\t6\nOn the Road\tOn-the-Road\t6\nAngel of Mercy Series\tAngel-of-Mercy-Series\t6\nSector General series\tSector-General-series\t6\nChronicle of a Death Foretold\tChronicle-of-a-Death-Foretold\t6\nGreen Angel\tGreen-Angel\t6\nLittle Men\tLittle-Men\t6\nNesthäkchen\tNesth%C3%A4kchen\t6\nLightbringer series\tLightbringer-series\t6\nDust Lands series\tDust-Lands-series\t6\nFaerie Wars Chronicles\tFaerie-Wars-Chronicles\t6\nPace series\tPace-series\t6\nCinderella and the Sheikh\tCinderella-and-the-Sheikh\t6\nI Am the Cheese\tI-Am-the-Cheese\t6\nHighlander Series\tHighlander-Series\t6\nLucas\tLucas\t6\nRansom My Heart\tRansom-My-Heart\t6\nBooks of the Raksura\tBooks-of-the-Raksura\t6\nHannah Swensen Mysteries\tHannah-Swensen-Mysteries\t6\nBlood Born\tBlood-Born\t6\nBag of Bones\tBag-of-Bones\t6\nSkeleton Crew\tSkeleton-Crew\t6\nCondor Trilogy\tCondor-Trilogy\t6\nNaturals\tNaturals\t6\nHeir Chronicles\tHeir-Chronicles\t6\nWe Were Liars\tWe-Were-Liars\t6\nCollector\tCollector\t6\nThinner\tThinner\t5\nLet's Go Play at the Adam's\tLet-s-Go-Play-at-the-Adam-s\t5\nMessenger\tMessenger\t5\nCosmopolis\tCosmopolis\t5\nChildren of the River\tChildren-of-the-River\t5\nSunbearer Duology\tSunbearer-Duology\t5\nFinishing School Series\tFinishing-School-Series\t5\nNow You See It . . .\tNow-You-See-It\t5\nFingersmith\tFingersmith\t5\nA Royal Spyness Mystery\tA-Royal-Spyness-Mystery\t5\nMaltese Falcon\tMaltese-Falcon\t5\nBook of Terrus\tBook-of-Terrus\t5\nWinter Trilogy\tWinter-Trilogy\t5\nMathieu Hidalf\tMathieu-Hidalf\t5\nRiddles of Epsilon\tRiddles-of-Epsilon\t5\nLumatere Chronicles\tLumatere-Chronicles\t5\nCall of the Wild\tCall-of-the-Wild\t5\nOcean Sea\tOcean-Sea\t5\nLois Lane series\tLois-Lane-series\t5\nSpectra series\tSpectra-series\t5\nRunemarks\tRunemarks\t5\nLittle Darlings\tLittle-Darlings\t5\nSt Clare's\tSt-Clare-s\t5\nTangled Series\tTangled-Series\t5\nKatie Chandler series\tKatie-Chandler-series\t5\nJewel Kingdom series\tJewel-Kingdom-series\t5\nWolf Rider\tWolf-Rider\t5\nThirsty\tThirsty\t5\nBeacon Street Girls\tBeacon-Street-Girls\t5\nHank the Cowdog\tHank-the-Cowdog\t5\nHarriet the Spy series\tHarriet-the-Spy-series\t5\nMy Most Excellent Year\tMy-Most-Excellent-Year\t5\nOh. My. Gods. Series\tOh-My-Gods-Series\t5\nFuture of Us\tFuture-of-Us\t5\nExiles, Melanie Rawn\tExiles-Melanie-Rawn\t5\n100 Cupboards series\t100-Cupboards-series\t5\nOne Hundred Years of Solitude\tOne-Hundred-Years-of-Solitude\t5\nOne of Us Is Lying series\tOne-of-Us-Is-Lying-series\t5\nScars\tScars\t5\nShadows of The Apt\tShadows-of-The-Apt\t5\nGuardian Herd\tGuardian-Herd\t5\nMatthew Swift novels\tMatthew-Swift-novels\t5\nCourtney series\tCourtney-series\t5\nA Tale Dark and Grimm\tA-Tale-Dark-and-Grimm\t5\nLa Sombra del Viento\tLa-Sombra-del-Viento\t5\nForeigner series\tForeigner-series\t5\nJoy Luck Club\tJoy-Luck-Club\t5\nGod Stalker Chronicles\tGod-Stalker-Chronicles\t5\nRockett's World\tRockett-s-World\t5\nWhat My Mother Doesn't Know\tWhat-My-Mother-Doesn-t-Know\t5\nRoyals Series\tRoyals-Series\t5\nNation\tNation\t5\nShadow Slave series\tShadow-Slave-series\t5\nEon\tEon\t5\nBorder Trilogy\tBorder-Trilogy\t5\nFull Tilt\tFull-Tilt\t5\nNight at the Museum\tNight-at-the-Museum\t5\nVariant\tVariant\t5\nBoy Meets Boy\tBoy-Meets-Boy\t5\nPain\tPain\t5\nXavier Mosaic\tXavier-Mosaic\t5\nRonia the Robber's Daughter\tRonia-the-Robber-s-Daughter\t5\nAfter the War\tAfter-the-War\t5\nShade's Children\tShade-s-Children\t5\nDreams of Joy\tDreams-of-Joy\t5\nFamily Honor Series\tFamily-Honor-Series\t5\nIsland of Doctor Moreau\tIsland-of-Doctor-Moreau\t5\nTimmy Failure\tTimmy-Failure\t5\nTurtles All the Way Down\tTurtles-All-the-Way-Down\t5\nFriends With Benefits Series\tFriends-With-Benefits-Series\t5\nAlis\tAlis\t5\nBalefire\tBalefire\t5\nA Northern Light\tA-Northern-Light\t5\nBroken Wings series\tBroken-Wings-series\t5\nNadia Stafford series\tNadia-Stafford-series\t5\nWarbreaker series\tWarbreaker-series\t5\nMeaning of Randomness\tMeaning-of-Randomness\t5\nCruel Beauty\tCruel-Beauty\t5\nEight series\tEight-series\t5\nLosing Christina series\tLosing-Christina-series\t5\nEagle of the Ninth Chronicles\tEagle-of-the-Ninth-Chronicles\t5\nSummoner series\tSummoner-series\t5\nName of the Rose\tName-of-the-Rose\t5\nImperial Radch\tImperial-Radch\t5\nTruth series\tTruth-series\t5\nGabriel's Inferno series\tGabriel-s-Inferno-series\t5\nBillabong series\tBillabong-series\t5\nYear they Burned the Books\tYear-they-Burned-the-Books\t5\nBabe in Boyland\tBabe-in-Boyland\t5\nHis fair Assassin Trilogy\tHis-fair-Assassin-Trilogy\t5\nSecrets of My Hollywood Life\tSecrets-of-My-Hollywood-Life\t5\nSkellig\tSkellig\t5\nSoon I Will be Invincible\tSoon-I-Will-be-Invincible\t5\nAlien Huntress Series\tAlien-Huntress-Series\t4\nSeafort Saga\tSeafort-Saga\t4\nMiddle School series\tMiddle-School-series\t4\nUndying Hope\tUndying-Hope\t4\nTouché\tTouch%C3%A9\t4\nInsider series\tInsider-series\t4\nVamps\tVamps\t4\nHeart of Darkness, Joseph Conrad\tHeart-of-Darkness-Joseph-Conrad\t4\nKate Thompson\tKate-Thompson\t4\nMagic for Marigold\tMagic-for-Marigold\t4\nMachine of Death\tMachine-of-Death\t4\nKilmeny of the Orchard\tKilmeny-of-the-Orchard\t4\nFaeries of Dreamdark\tFaeries-of-Dreamdark\t4\nFive Little Peppers series\tFive-Little-Peppers-series\t4\nMillicent Min Trilogy\tMillicent-Min-Trilogy\t4\nLeaving Paradise\tLeaving-Paradise\t4\nAll You Need Is Kill\tAll-You-Need-Is-Kill\t4\nLincoln Rhyme series\tLincoln-Rhyme-series\t4\nBreaking Rank\tBreaking-Rank\t4\nKeeping the Moon\tKeeping-the-Moon\t4\nHeroes of the Valley\tHeroes-of-the-Valley\t4\nStreams of Babel\tStreams-of-Babel\t4\nWalk Two Moons\tWalk-Two-Moons\t4\nToo Young\tToo-Young\t4\nTop 8 series\tTop-8-series\t4\nBest Christmas Pageant Ever\tBest-Christmas-Pageant-Ever\t4\nIndigo Blue\tIndigo-Blue\t4\nAin't Even Done With The Night\tAin-t-Even-Done-With-The-Night\t4\nRoswell High\tRoswell-High\t4\nShamer Chronicles\tShamer-Chronicles\t4\nJourney to the Center of the Earth\tJourney-to-the-Center-of-the-Earth\t4\nYearling\tYearling\t4\nPartials\tPartials\t4\nAsylum Series\tAsylum-Series\t4\nKiss an Angel\tKiss-an-Angel\t4\nDairy Queen\tDairy-Queen\t4\nSociety On Da Run series\tSociety-On-Da-Run-series\t4\nSummer Boys series\tSummer-Boys-series\t4\nPride Stories\tPride-Stories\t4\nKill Me Softly\tKill-Me-Softly\t4\nImmortal Beloved Trilogy\tImmortal-Beloved-Trilogy\t4\nChronicle of the Black Company\tChronicle-of-the-Black-Company\t4\nHow to Hang a Witch\tHow-to-Hang-a-Witch\t4\nTroubleshooters\tTroubleshooters\t4\nPartholon series\tPartholon-series\t4\nSeer series\tSeer-series\t4\nUndead\tUndead\t4\nWorldshaker series\tWorldshaker-series\t4\nLeo Demidov series\tLeo-Demidov-series\t4\nSaving Francesca\tSaving-Francesca\t4\nCronus Chronicles\tCronus-Chronicles\t4\nCallahan series\tCallahan-series\t4\nDistant Waves\tDistant-Waves\t4\nGuitar Notes\tGuitar-Notes\t4\nB.A.D. Agency series\tB-A-D-Agency-series\t4\nWool series\tWool-series\t4\nDarkyn series\tDarkyn-series\t4\nSecret Society Girl Series\tSecret-Society-Girl-Series\t4\nStorm Thief\tStorm-Thief\t4\nBlossom Culp series\tBlossom-Culp-series\t4\nGirl on the Train\tGirl-on-the-Train\t4\nCryptid Hunters\tCryptid-Hunters\t4\nYoung, Loaded, and Fabulous\tYoung-Loaded-and-Fabulous\t4\nJoe Pike Novels\tJoe-Pike-Novels\t4\nSaga of the Skolian Empire\tSaga-of-the-Skolian-Empire\t4\nCrazy Beautiful\tCrazy-Beautiful\t4\nCanadian West series\tCanadian-West-series\t4\nDragonback series\tDragonback-series\t4\nOtherworldlies\tOtherworldlies\t4\nOnce Upon A Marigold\tOnce-Upon-A-Marigold\t4\nScum Villain's Self Saving System\tScum-Villain-s-Self-Saving-System\t4\nTwenty Boy Summer\tTwenty-Boy-Summer\t4\nYsabel\tYsabel\t4\nBrainships series\tBrainships-series\t4\nAcorna series\tAcorna-series\t4\nEverest series\tEverest-series\t4\nThings Not Seen\tThings-Not-Seen\t4\nInternet Girls\tInternet-Girls\t4\nDefy\tDefy\t4\nIlluminae Files\tIlluminae-Files\t4\nEsperanza Rising\tEsperanza-Rising\t4\nBut I Love Him\tBut-I-Love-Him\t4\nCassidy Jones Adventures\tCassidy-Jones-Adventures\t4\nIt's a 50/50 Thing\tIt-s-a-50-50-Thing\t4\nBishop/Special Crimes Unit series\tBishop-Special-Crimes-Unit-series\t4\nEducation of Sebastian/Caroline\tEducation-of-Sebastian-Caroline\t4\nHarmatia Cycle\tHarmatia-Cycle\t4\nfaucon pelerin\tfaucon-pelerin\t4\nForeigner Sequences\tForeigner-Sequences\t4\nJust One Day\tJust-One-Day\t4\nJack Ryan Novels\tJack-Ryan-Novels\t4\nLove of the Last Tycoon\tLove-of-the-Last-Tycoon\t4\nCrack-Up\tCrack-Up\t4\nEvery Soul A Star\tEvery-Soul-A-Star\t4\nDragon Orb Series\tDragon-Orb-Series\t4\nDread\tDread\t4\nEscape from Mr. Lemoncello's Libra...\tEscape-from-Mr-Lemoncello-s-Library\t4\nZ for Zachariah\tZ-for-Zachariah\t4\nDoppelganger series\tDoppelganger-series\t4\nTale of Genji\tTale-of-Genji\t4\nAlex Verus Series\tAlex-Verus-Series\t4\nAfter Man: A Zoology of the Future\tAfter-Man-A-Zoology-of-the-Future\t4\nRogue Sorcerer series\tRogue-Sorcerer-series\t4\nWondrous Strange\tWondrous-Strange\t4\nMars Trilogy\tMars-Trilogy\t4\nHouse on Mango Street\tHouse-on-Mango-Street\t4\nClient\tClient\t4\nTestament\tTestament\t4\nRaptor Red\tRaptor-Red\t4\nReboot series\tReboot-series\t4\nPlease Don't Tell My Parents serie...\tPlease-Don-t-Tell-My-Parents-series\t4\nShield, Sword, and Crown series\tShield-Sword-and-Crown-series\t4\nSupernaturals\tSupernaturals\t4\nGreat Tree of Avalon trilogy\tGreat-Tree-of-Avalon-trilogy\t4\nCandor\tCandor\t4\nParade's End series\tParade-s-End-series\t4\nActs of Caine\tActs-of-Caine\t4\nBabel: An Oxford Translator's Revo...\tBabel-An-Oxford-Translator-s-Revolution\t4\nWhite Oleander\tWhite-Oleander\t4\nWondLa series\tWondLa-series\t4\nBirdsong\tBirdsong\t4\nReformed Vampire Support Group\tReformed-Vampire-Support-Group\t4\nStruck By Lightning\tStruck-By-Lightning\t4\nBeautiful Bastard\tBeautiful-Bastard\t4\nTiger Eyes\tTiger-Eyes\t4\nEpic, Conor Kostick\tEpic-Conor-Kostick\t4\nPaper Magician Trilogy\tPaper-Magician-Trilogy\t4\nBased on a True Story\tBased-on-a-True-Story\t4\nTruly Madly Yours\tTruly-Madly-Yours\t4\nOn the Run\tOn-the-Run\t4\nIsabel of the Whales\tIsabel-of-the-Whales\t4\nCycle of the Werewolf\tCycle-of-the-Werewolf\t4\nLess Than Zero\tLess-Than-Zero\t4\nAround the World in Eighty Days\tAround-the-World-in-Eighty-Days\t4\nPerfect You\tPerfect-You\t4\nBells\tBells\t4\nGranted\tGranted\t4\nWayfarer Redemption series\tWayfarer-Redemption-series\t4\nTransall Saga\tTransall-Saga\t4\nGirlbomb\tGirlbomb\t4\nWhat Katy Did\tWhat-Katy-Did\t4\nRising\tRising\t3\nCity Of The Dead\tCity-Of-The-Dead\t3\nInspector Morse Mysteries\tInspector-Morse-Mysteries\t3\nBlack House\tBlack-House\t3\nDemonica/Lords of Deliverance Seri...\tDemonica-Lords-of-Deliverance-Series\t3\nHazelwood Trilogy\tHazelwood-Trilogy\t3\nIrene Adler series\tIrene-Adler-series\t3\nFourth Stall series\tFourth-Stall-series\t3\nElephant Run\tElephant-Run\t3\nSlayer Series\tSlayer-Series\t3\nShrimp\tShrimp\t3\nVeritas Project\tVeritas-Project\t3\nAxis Trilogy\tAxis-Trilogy\t3\nIt's Kind of a Funny Story\tIt-s-Kind-of-a-Funny-Story\t3\nDear Canada series\tDear-Canada-series\t3\nMalazan Book of the Fallen\tMalazan-Book-of-the-Fallen\t3\nGuide Book Series\tGuide-Book-Series\t3\nNumbers\tNumbers\t3\nBorn in Blood Mafia Chronicles\tBorn-in-Blood-Mafia-Chronicles\t3\nWord for World Is Forest\tWord-for-World-Is-Forest\t3\nTheirs Not to Reason Why\tTheirs-Not-to-Reason-Why\t3\nMy Merlin Trilogy\tMy-Merlin-Trilogy\t3\nSchool of Night\tSchool-of-Night\t3\nKurtherian Gambit series\tKurtherian-Gambit-series\t3\nPure Trilogy\tPure-Trilogy\t3\nDarkside series\tDarkside-series\t3\nHourglass\tHourglass\t3\nMagickers Chronicles\tMagickers-Chronicles\t3\nForged Bloodlines\tForged-Bloodlines\t3\nCastings Trilogy\tCastings-Trilogy\t3\nBi-Normal\tBi-Normal\t3\nMaking Out\tMaking-Out\t3\nPeace Like a River\tPeace-Like-a-River\t3\nSchooled in Magic series\tSchooled-in-Magic-series\t3\nPigman series\tPigman-series\t3\nCoram Boy\tCoram-Boy\t3\nFive Feet Apart\tFive-Feet-Apart\t3\nHistories of Herodotus\tHistories-of-Herodotus\t3\nWaggit's Tale\tWaggit-s-Tale\t3\nBob Lee Swagger novels\tBob-Lee-Swagger-novels\t3\nWhale Talk\tWhale-Talk\t3\nOrcs\tOrcs\t3\nMidwich Cuckoos\tMidwich-Cuckoos\t3\nStorm and Silence Saga\tStorm-and-Silence-Saga\t3\nBobbsey Twins\tBobbsey-Twins\t3\nHighlander Series, Janet Chapman\tHighlander-Series-Janet-Chapman\t3\nL'Autre\tL-Autre\t3\nDrake Sisters\tDrake-Sisters\t3\nJhumpa Lahiri\tJhumpa-Lahiri\t3\nThirteenth Tale\tThirteenth-Tale\t3\nBurned\tBurned\t3\nOkal Rel Universe\tOkal-Rel-Universe\t3\nLast of the Really Great Wangdoodl...\tLast-of-the-Really-Great-Wangdoodles\t3\nCure\tCure\t3\nHallowmere\tHallowmere\t3\nBroken Soup\tBroken-Soup\t3\nTwist\tTwist\t3\nSecrets of Artasia\tSecrets-of-Artasia\t3\nBarbed Coil\tBarbed-Coil\t3\nWinner's Trilogy\tWinner-s-Trilogy\t3\nMortality Doctrine series\tMortality-Doctrine-series\t3\nIcewind Dale\tIcewind-Dale\t3\nInternet Detectives\tInternet-Detectives\t3\nMasters of Rome Series\tMasters-of-Rome-Series\t3\nIndigo\tIndigo\t3\nSome Kind of Fairy Tale\tSome-Kind-of-Fairy-Tale\t3\nDemon Cycle series\tDemon-Cycle-series\t3\nDystopian Razorland Trilogy\tDystopian-Razorland-Trilogy\t3\nCharleston Vampire\tCharleston-Vampire\t3\nBook of the Dead Days\tBook-of-the-Dead-Days\t3\nExpedition\tExpedition\t3\nA Week in the Life of An Overlord\tA-Week-in-the-Life-of-An-Overlord\t3\nFelicity Atcock\tFelicity-Atcock\t3\nThings Fall Apart\tThings-Fall-Apart\t3\nA comme Association\tA-comme-Association\t3\nA Company of Swans\tA-Company-of-Swans\t3\nPlague Dogs\tPlague-Dogs\t3\nSalem Falls\tSalem-Falls\t3\nFaeriewalker series\tFaeriewalker-series\t3\nShakespeare Stealer Trilogy\tShakespeare-Stealer-Trilogy\t3\nRomiette and Julio\tRomiette-and-Julio\t3\nCaptain Future series\tCaptain-Future-series\t3\nDark Lord\tDark-Lord\t3\nMalory Family series\tMalory-Family-series\t3\nSlated series\tSlated-series\t3\nHell House\tHell-House\t3\nDaisy Jones & the Six\tDaisy-Jones-the-Six\t3\nBloodsucking Friends\tBloodsucking-Friends\t3\nFairy Dust Trilogy\tFairy-Dust-Trilogy\t3\nDead Girl Walking: Dead Girl\tDead-Girl-Walking-Dead-Girl\t3\nLegends of the Dragonrealm\tLegends-of-the-Dragonrealm\t3\nGoblin Wood\tGoblin-Wood\t3\nGirl Next Door\tGirl-Next-Door\t3\nGrapes of Wrath\tGrapes-of-Wrath\t3\nMy Sister Jodie\tMy-Sister-Jodie\t3\nLegendsong Saga\tLegendsong-Saga\t3\nTruancy series\tTruancy-series\t3\nPoison Diaries\tPoison-Diaries\t3\nMy Brother Sam Is Dead\tMy-Brother-Sam-Is-Dead\t3\nStarters\tStarters\t3\nPulse trilogy\tPulse-trilogy\t3\nDoomed to be Cannon Fodder\tDoomed-to-be-Cannon-Fodder\t3\nVampire Crush\tVampire-Crush\t3\nHorse Mad Series\tHorse-Mad-Series\t3\nYoung Sherlock Holmes\tYoung-Sherlock-Holmes\t3\nDrenai Series\tDrenai-Series\t3\nCoffeehouse Angel\tCoffeehouse-Angel\t3\nLittle Dancer\tLittle-Dancer\t3\nCousin's War Series\tCousin-s-War-Series\t3\nAll Our Yesterdays\tAll-Our-Yesterdays\t3\nPetaybee series\tPetaybee-series\t3\nScandal of the Season\tScandal-of-the-Season\t3\nUnfinished Angel\tUnfinished-Angel\t3\nGodspeaker Trilogy\tGodspeaker-Trilogy\t3\nStarless Sea\tStarless-Sea\t3\nDreamhouse Kings Series\tDreamhouse-Kings-Series\t3\nLost Voices Trilogy\tLost-Voices-Trilogy\t3\nEmily Wilde Series\tEmily-Wilde-Series\t3\nFire and Hemlock\tFire-and-Hemlock\t3\nTomcat in Love\tTomcat-in-Love\t3\nMoon Key\tMoon-Key\t3\nGreat Divorce\tGreat-Divorce\t3\nYellow Poppy\tYellow-Poppy\t3\nWar Prisoner\tWar-Prisoner\t3\nThree Dark Crowns\tThree-Dark-Crowns\t3\nSigma Series\tSigma-Series\t3\nLet's Talk About Love\tLet-s-Talk-About-Love\t3\nAgency\tAgency\t3\nAsh Mistry Chronicles\tAsh-Mistry-Chronicles\t3\nNew World Order\tNew-World-Order\t3\nNight of the Solstice/Heart of Val...\tNight-of-the-Solstice-Heart-of-Valor\t3\nYear of the Secret Assignments\tYear-of-the-Secret-Assignments\t3\nClockwise series\tClockwise-series\t3\nEthical Vampire Novels\tEthical-Vampire-Novels\t3\nMore Than Friends\tMore-Than-Friends\t3\nEddie and the Gang with No Name\tEddie-and-the-Gang-with-No-Name\t3\nWelkin Weasels\tWelkin-Weasels\t3\nMartial God Asura\tMartial-God-Asura\t3\nEight Seconds\tEight-Seconds\t3\nBest Night Ever\tBest-Night-Ever\t3\nDevil's Arithmetic\tDevil-s-Arithmetic\t3\nSong of Lunch\tSong-of-Lunch\t3\nLegendborn Cycle\tLegendborn-Cycle\t3\nAtmosphere\tAtmosphere\t3\nHouse of Leaves\tHouse-of-Leaves\t3\nGot Dropped into a Ghost Story, St...\tGot-Dropped-into-a-Ghost-Story-Still-Gotta-Work\t3\nWildflowers series\tWildflowers-series\t3\nImmortal Zero\tImmortal-Zero\t3\nStar Trek: Mirror Universe\tStar-Trek-Mirror-Universe\t3\nSweet Trilgoy\tSweet-Trilgoy\t3\nWaking Up Screaming: Haunting Tale...\tWaking-Up-Screaming-Haunting-Tales-of-Terror\t3\nRemembrance\tRemembrance\t3\nTrebizon series\tTrebizon-series\t3\nFirm\tFirm\t3\nDarkness Rising\tDarkness-Rising\t3\nAvalon series\tAvalon-series\t3\nSea Change\tSea-Change\t3\nRudolph the Red-Nosed Reindeer\tRudolph-the-Red-Nosed-Reindeer\t3\nSeaward\tSeaward\t3\nGirl with the Silver Eyes\tGirl-with-the-Silver-Eyes\t3\nSummer at Castle Auburn\tSummer-at-Castle-Auburn\t3\nFuturistic Violence and Fancy Suit...\tFuturistic-Violence-and-Fancy-Suits\t3\nDreamscape, Nemeses\tDreamscape-Nemeses\t3\nFrontier Magic trilogy\tFrontier-Magic-trilogy\t3\nChestnut Hill series\tChestnut-Hill-series\t3\nPathfinder\tPathfinder\t3\nConfessions of a Murder Suspect\tConfessions-of-a-Murder-Suspect\t3\nRosemary's Baby\tRosemary-s-Baby\t3\nDaughter of Destiny series\tDaughter-of-Destiny-series\t3\nImpossible\tImpossible\t3\nDiary of a Snob\tDiary-of-a-Snob\t3\nLittle Secrets series\tLittle-Secrets-series\t3\nWolf Pack series\tWolf-Pack-series\t3\nPoppy War\tPoppy-War\t3\nLora's Love Adventures\tLora-s-Love-Adventures\t3\nJudy Moody\tJudy-Moody\t3\nRevenants\tRevenants\t3\nPoison Ink\tPoison-Ink\t3\nCan't Get There from Here\tCan-t-Get-There-from-Here\t3\nJinx\tJinx\t3\nSong of Roland\tSong-of-Roland\t3\nMysteries of Harris Burdick\tMysteries-of-Harris-Burdick\t3\nAlmost Perfect\tAlmost-Perfect\t3\nNeedful Things\tNeedful-Things\t3\nNikki Heat series\tNikki-Heat-series\t3\nMoon Saga\tMoon-Saga\t3\nCatherine Coulter\tCatherine-Coulter\t3\nAnastasia's Secret\tAnastasia-s-Secret\t2\nEverything I Never Told You\tEverything-I-Never-Told-You\t2\nApt Pupil\tApt-Pupil\t2\nBy These Ten Bones\tBy-These-Ten-Bones\t2\nIntertwined series\tIntertwined-series\t2\nBotchan\tBotchan\t2\nCahill Witch Chronicles\tCahill-Witch-Chronicles\t2\nMax Quick Series\tMax-Quick-Series\t2\nEggs\tEggs\t2\nStockholm Syndrome series, Richard...\tStockholm-Syndrome-series-Richard-Rider\t2\nShining Company\tShining-Company\t2\nBoy2Girl\tBoy2Girl\t2\nAccident\tAccident\t2\nRogue Agent series\tRogue-Agent-series\t2\nGhosts of Fear Street series\tGhosts-of-Fear-Street-series\t2\nNight Walkers\tNight-Walkers\t2\nBliss\tBliss\t2\nHidden Talents\tHidden-Talents\t2\nAntidote to Murder\tAntidote-to-Murder\t2\nBleak House\tBleak-House\t2\nShame on You\tShame-on-You\t2\nTwisted\tTwisted\t2\nBluford High Series\tBluford-High-Series\t2\nCold As Ice\tCold-As-Ice\t2\nWe All Looked Up\tWe-All-Looked-Up\t2\nIsle of Swords/Isle of Fire\tIsle-of-Swords-Isle-of-Fire\t2\nUnteachable\tUnteachable\t2\nSaga of Rex\tSaga-of-Rex\t2\nEndgame\tEndgame\t2\nDarkness Chosen series\tDarkness-Chosen-series\t2\nWhat If It's Us\tWhat-If-It-s-Us\t2\nTales of the Ubermensch\tTales-of-the-Ubermensch\t2\nMagic or Madness Trilogy\tMagic-or-Madness-Trilogy\t2\nFour Horsemen of the Apocalypse\tFour-Horsemen-of-the-Apocalypse\t2\nMemoirs of a Teenage Amnesiac\tMemoirs-of-a-Teenage-Amnesiac\t2\nBeyond Series\tBeyond-Series\t2\nBlood Meridian\tBlood-Meridian\t2\nMagebound series\tMagebound-series\t2\nDragonsdale series\tDragonsdale-series\t2\nSorry Dear, I Am Gay\tSorry-Dear-I-Am-Gay\t2\nAtlantis Grail series\tAtlantis-Grail-series\t2\nCalypso Chronicles\tCalypso-Chronicles\t2\nJohn Cleaver series\tJohn-Cleaver-series\t2\nSigil Series\tSigil-Series\t2\nSnow in August\tSnow-in-August\t2\nMarried to Magic Series\tMarried-to-Magic-Series\t2\nCharley Davidson series\tCharley-Davidson-series\t2\nAtherton\tAtherton\t2\nHeart-shaped Box\tHeart-shaped-Box\t2\nFalconer series\tFalconer-series\t2\nGlass and Steele Series\tGlass-and-Steele-Series\t2\nStranger\tStranger\t2\nHunter\tHunter\t2\nStepford Wives\tStepford-Wives\t2\nStar Trek: The Eugenics Wars\tStar-Trek-The-Eugenics-Wars\t2\nHeroes in Training series\tHeroes-in-Training-series\t2\nShadow Speed\tShadow-Speed\t2\nAmerican Family Portrait series\tAmerican-Family-Portrait-series\t2\nScanguards Vampires\tScanguards-Vampires\t2\nSeer and the Sword\tSeer-and-the-Sword\t2\nLily's Crossing\tLily-s-Crossing\t2\nFather Christmas series\tFather-Christmas-series\t2\nAngel Cake\tAngel-Cake\t2\nIn the After\tIn-the-After\t2\nDanielle Steel\tDanielle-Steel\t2\nSerpent & Dove series\tSerpent-Dove-series\t2\nIllmoor Chronicles\tIllmoor-Chronicles\t2\nOh My Goth\tOh-My-Goth\t2\nTomorrow and Tomorrow\tTomorrow-and-Tomorrow\t2\nArmourer's House\tArmourer-s-House\t2\nJiggy McCue series\tJiggy-McCue-series\t2\nBloodletter's Daughter\tBloodletter-s-Daughter\t2\nPlain Truth\tPlain-Truth\t2\nEJ12 Girl Hero\tEJ12-Girl-Hero\t2\nWarcross\tWarcross\t2\nPiers Anthony\tPiers-Anthony\t2\nMagical States of America\tMagical-States-of-America\t2\nTroy High\tTroy-High\t2\nHearts of Iron\tHearts-of-Iron\t2\nWater Margin\tWater-Margin\t2\nFasting, Feasting\tFasting-Feasting\t2\nSecret Between Us\tSecret-Between-Us\t2\nBlue Nowhere\tBlue-Nowhere\t2\nA Pickpocket's Tale\tA-Pickpocket-s-Tale\t2\nCut & Run\tCut-Run\t2\nSchool for S.P.I.E.S.\tSchool-for-S-P-I-E-S\t2\nSuite Life of Zack and Cody\tSuite-Life-of-Zack-and-Cody\t2\nBitterbynde Trilogy\tBitterbynde-Trilogy\t2\nDust of 100 Dogs\tDust-of-100-Dogs\t2\nCrescent City series\tCrescent-City-series\t2\nDisco Bloodbath/Party Monster\tDisco-Bloodbath-Party-Monster\t2\nIf We Were Villains\tIf-We-Were-Villains\t2\nDorina Basarab Series\tDorina-Basarab-Series\t2\nNemesis Series\tNemesis-Series\t2\nTenant of Wildfell Hall\tTenant-of-Wildfell-Hall\t2\nPhilip Marlowe series\tPhilip-Marlowe-series\t2\nMiddlesex\tMiddlesex\t2\nGuards of the Shadowlands\tGuards-of-the-Shadowlands\t2\nFarseer Trilogy\tFarseer-Trilogy\t2\nMeditation on Space-Time\tMeditation-on-Space-Time\t2\nAesop's Fable\tAesop-s-Fable\t2\nTales of Lunamorte\tTales-of-Lunamorte\t2\nHate List\tHate-List\t2\nKGI Series\tKGI-Series\t2\nNamed series\tNamed-series\t2\nFenestra series\tFenestra-series\t2\nPower of Four Series\tPower-of-Four-Series\t2\nInvisible Monsters\tInvisible-Monsters\t2\nI Capture the Castle\tI-Capture-the-Castle\t2\nPersonal Demons\tPersonal-Demons\t2\nTimothy Wilde series\tTimothy-Wilde-series\t2\nThursday Next Novels\tThursday-Next-Novels\t2\nStory of an Hour\tStory-of-an-Hour\t2\nGender Game\tGender-Game\t2\nMidnight Louie series\tMidnight-Louie-series\t2\nTheodosia Series\tTheodosia-Series\t2\nFoliage Series\tFoliage-Series\t2\nNinja series\tNinja-series\t2\nRevolution 19\tRevolution-19\t2\nGood Neighbors\tGood-Neighbors\t2\nShakespeare's Secret\tShakespeare-s-Secret\t2\nHap and Leonard\tHap-and-Leonard\t2\nBilangan Fu Series\tBilangan-Fu-Series\t2\nVicious\tVicious\t2\nMeddling Kids\tMeddling-Kids\t2\nJelindel Chronicles\tJelindel-Chronicles\t2\nExtraordinary and Unusual Adventur...\tExtraordinary-and-Unusual-Adventures-of-Horatio-Lyle\t2\nA Symphony of Echoes\tA-Symphony-of-Echoes\t2\nAngel\tAngel\t2\nHero Series\tHero-Series\t2\nAgent Six of Hearts series\tAgent-Six-of-Hearts-series\t2\nVampire High\tVampire-High\t2\nSons of Destiny\tSons-of-Destiny\t2\nPersepolis\tPersepolis\t2\nFallen Angels\tFallen-Angels\t2\nWitchlanders\tWitchlanders\t2\nPeak\tPeak\t2\nGirl Coming in for a Landing\tGirl-Coming-in-for-a-Landing\t2\nA paglia è u focu\tA-paglia-%C3%A8-u-focu\t2\nImager Portfolio\tImager-Portfolio\t2\nThree Doors Trilogy\tThree-Doors-Trilogy\t2\nEternal\tEternal\t2\nMennyms series\tMennyms-series\t2\nRachel Riley series\tRachel-Riley-series\t2\nBrothers Karamazov\tBrothers-Karamazov\t2\nHyperion Cantos\tHyperion-Cantos\t2\nKing Rolen's Kin\tKing-Rolen-s-Kin\t2\nRephaim series\tRephaim-series\t2\nMytho\tMytho\t2\nGate of Darkness, Circle of Light\tGate-of-Darkness-Circle-of-Light\t2\nPassage, Justin Cronin\tPassage-Justin-Cronin\t2\nLesath\tLesath\t2\nNorthern Lights Series\tNorthern-Lights-Series\t2\nTwelve Houses Series\tTwelve-Houses-Series\t2\nA Dream of Sadler's Wells\tA-Dream-of-Sadler-s-Wells\t2\nTroy\tTroy\t2\nPilo Family Circus\tPilo-Family-Circus\t2\nArchived series\tArchived-series\t2\nFat Kid Rules the World\tFat-Kid-Rules-the-World\t2\nJerusalem series\tJerusalem-series\t2\nDragon Kin series\tDragon-Kin-series\t2\nSoftwire\tSoftwire\t2\nDark Secrets\tDark-Secrets\t2\nMontgomery Lake High\tMontgomery-Lake-High\t2\nReaper\tReaper\t2\nI Love You, Beth Cooper\tI-Love-You-Beth-Cooper\t2\nD-List Supervillain series\tD-List-Supervillain-series\t2\nCandle'Bre Trilogy\tCandle-Bre-Trilogy\t2\nLast Rune\tLast-Rune\t2\nWeight of Glory\tWeight-of-Glory\t2\nDragon Codex series\tDragon-Codex-series\t2\nTears of Artamon\tTears-of-Artamon\t2\nAdrian Mole series\tAdrian-Mole-series\t2\nPeony in Love\tPeony-in-Love\t2\nMiscalculations of Lightning Girl\tMiscalculations-of-Lightning-Girl\t2\nM or F?\tM-or-F\t2\nRiverside series\tRiverside-series\t2\nTainted Realm Trilogy\tTainted-Realm-Trilogy\t2\nPandava Quartet\tPandava-Quartet\t2\nBurnt Corners\tBurnt-Corners\t2\nPride and Penalties\tPride-and-Penalties\t2\nMisadventures of Tallulah Casey\tMisadventures-of-Tallulah-Casey\t2\nForgotten Beasts of Eld\tForgotten-Beasts-of-Eld\t2\nFlygirl\tFlygirl\t2\nLost Books series\tLost-Books-series\t2\nTraitor Spy Trilogy\tTraitor-Spy-Trilogy\t2\nFlowers of Evil\tFlowers-of-Evil\t2\nCrowded\tCrowded\t2\nTales of Alderley\tTales-of-Alderley\t2\nGenius Squad/Evil\tGenius-Squad-Evil\t2\nThis Side of Paradise\tThis-Side-of-Paradise\t2\nLegacy of the Aldenata\tLegacy-of-the-Aldenata\t2\nEvery Boy's Got One\tEvery-Boy-s-Got-One\t2\nDarke Academy series\tDarke-Academy-series\t2\nReal Vampires series\tReal-Vampires-series\t2\nGod Box\tGod-Box\t2\nLifeline Chronicles\tLifeline-Chronicles\t2\nHeartbreaker\tHeartbreaker\t2\nMore Than This\tMore-Than-This\t2\nWish series\tWish-series\t2\nMarket of Monsters\tMarket-of-Monsters\t2\nRuins of Fantasy\tRuins-of-Fantasy\t2\nPretty Things\tPretty-Things\t2\nShapeshifter's War\tShapeshifter-s-War\t2\nAt Risk\tAt-Risk\t2\nSétimo\tS%C3%A9timo\t2\nEarly Spring series\tEarly-Spring-series\t2\nProxy\tProxy\t2\nFaery Rebels\tFaery-Rebels\t2\nAn Old Fashioned Girl\tAn-Old-Fashioned-Girl\t2\nGarden of Shadows\tGarden-of-Shadows\t2\nOne Last Wish\tOne-Last-Wish\t2\nMultiversum\tMultiversum\t2\nSkippy Dies\tSkippy-Dies\t2\nSchool Daze Series\tSchool-Daze-Series\t2\nAlexandra Cooper series\tAlexandra-Cooper-series\t2\nAwaken Online\tAwaken-Online\t2\nSecrets of Droon Series\tSecrets-of-Droon-Series\t2\nWorld Without End\tWorld-Without-End\t2\nBoy Project\tBoy-Project\t2\nGolden/Platinum\tGolden-Platinum\t2\nBrides of the Kindred\tBrides-of-the-Kindred\t2\nWitchlands Series\tWitchlands-Series\t2\nDoctor Zhivago\tDoctor-Zhivago\t2\nBetsy-Tacy\tBetsy-Tacy\t2\nKiss of the Spider Woman\tKiss-of-the-Spider-Woman\t2\nKris Longknife saga\tKris-Longknife-saga\t2\nA Matter of Time series\tA-Matter-of-Time-series\t2\nChronicles of Thomas Covenant the ...\tChronicles-of-Thomas-Covenant-the-Unbeliever\t2\nBar Code Tattoo\tBar-Code-Tattoo\t2\nMarlowe Series\tMarlowe-Series\t2\nRestoration series\tRestoration-series\t2\nGirl Who Fell from the Sky\tGirl-Who-Fell-from-the-Sky\t2\nUgly Love\tUgly-Love\t2\nNobody's Princess/Prize\tNobody-s-Princess-Prize\t2\nHungry For You\tHungry-For-You\t2\nKnights of Arrethtrae\tKnights-of-Arrethtrae\t2\nBarnaby series\tBarnaby-series\t2\nThis Present Darkness/Piercing the...\tThis-Present-Darkness-Piercing-the-Darkness\t2\nBeyond the Western Sea series\tBeyond-the-Western-Sea-series\t2\nAustenland\tAustenland\t2\nParrish Plessis series\tParrish-Plessis-series\t2\nPoisonwood Bible\tPoisonwood-Bible\t2\nDarby O'Gill and the Little People\tDarby-O-Gill-and-the-Little-People\t2\nBroken: Originally Titled Know The...\tBroken-Originally-Titled-Know-The-Enemy\t2\nChecquy Files\tChecquy-Files\t2\nI, Coriander\tI-Coriander\t2\nTimeless Series\tTimeless-Series\t2\nStar Surgeon\tStar-Surgeon\t2\nNeverwood Chronicles\tNeverwood-Chronicles\t2\nDull Boy\tDull-Boy\t2\nCopper Sun\tCopper-Sun\t2\nI'm the King of the Castle\tI-m-the-King-of-the-Castle\t2\nMoreau series\tMoreau-series\t2\nUltraviolet\tUltraviolet\t2\nSolerna\tSolerna\t2\nViking Quest Series\tViking-Quest-Series\t2\nVision\tVision\t2\nPrincess series, Dawn Cook\tPrincess-series-Dawn-Cook\t2\nZamonia Series\tZamonia-Series\t2\nEverything's Eventual : 14 Dark Ta...\tEverything-s-Eventual-14-Dark-Tales\t2\nBody Finder series\tBody-Finder-series\t2\nLady Susan\tLady-Susan\t2\nSuite Scarlett\tSuite-Scarlett\t2\nJewel\tJewel\t2\nStrands of Starlight Tetralogy\tStrands-of-Starlight-Tetralogy\t2\nDifferent Seasons\tDifferent-Seasons\t2\nDeath in Venice\tDeath-in-Venice\t2\nNative Son\tNative-Son\t2\nDevouring\tDevouring\t2\nCindy Ella\tCindy-Ella\t2\nBronze Bow\tBronze-Bow\t2\nHow to Be Popular\tHow-to-Be-Popular\t2\nDaniel Black series\tDaniel-Black-series\t2\nBel Canto\tBel-Canto\t2\nWitches of Eileanan series\tWitches-of-Eileanan-series\t2\nGhost Huntress series\tGhost-Huntress-series\t2\nAppaloosa\tAppaloosa\t2\nGirl in the Arena\tGirl-in-the-Arena\t2\nCorean Chronicles\tCorean-Chronicles\t2\nTalisman\tTalisman\t2\nNoble Dead Saga\tNoble-Dead-Saga\t2\nWe Are the Ants\tWe-Are-the-Ants\t2\nPALAPREN-J\tPALAPREN-J\t1\nKevin and Sadie series\tKevin-and-Sadie-series\t1\nRedshirts\tRedshirts\t1\nDirk & Steele\tDirk-Steele\t1\nNature of Jade\tNature-of-Jade\t1\nMontmorency Series\tMontmorency-Series\t1\nSisters Brothers\tSisters-Brothers\t1\nInspector Lynley\tInspector-Lynley\t1\nBlood for Blood series\tBlood-for-Blood-series\t1\nEl bosque de los niños fantasma\tEl-bosque-de-los-ni%C3%B1os-fantasma\t1\nLotus Wars\tLotus-Wars\t1\nGirl Who Loved Tom Gordon\tGirl-Who-Loved-Tom-Gordon\t1\nWedding\tWedding\t1\nFive Detectives Quest\tFive-Detectives-Quest\t1\nMy Fair/Unfair Godmother\tMy-Fair-Unfair-Godmother\t1\nRivers of London series\tRivers-of-London-series\t1\nTour of the Merrimack\tTour-of-the-Merrimack\t1\nAgusta, Gone\tAgusta-Gone\t1\nTide Lords series\tTide-Lords-series\t1\nJohnny Angel\tJohnny-Angel\t1\nShadows of the Limelight\tShadows-of-the-Limelight\t1\nChangeover\tChangeover\t1\nStarscape\tStarscape\t1\nTo Nick from Jan\tTo-Nick-from-Jan\t1\nHenderson's Boys\tHenderson-s-Boys\t1\nWhat Happened to Goodbye\tWhat-Happened-to-Goodbye\t1\nHowards End\tHowards-End\t1\nMack Bolan series\tMack-Bolan-series\t1\nHero\tHero\t1\nBeauty\tBeauty\t1\nLaura Marlin Mysteries\tLaura-Marlin-Mysteries\t1\nMan Who Loved Clowns\tMan-Who-Loved-Clowns\t1\nHouse Rules\tHouse-Rules\t1\nPortal of Vaal\tPortal-of-Vaal\t1\nVäudîz tetralogía\tV%C3%A4ud%C3%AEz-tetralog%C3%ADa\t1\nJoshua Files series\tJoshua-Files-series\t1\nWater Trilogy\tWater-Trilogy\t1\nBridge Kingdom series\tBridge-Kingdom-series\t1\nS.A. Payne\tS-A-Payne\t1\nJust Henry\tJust-Henry\t1\nBreathe: A Ghost Story\tBreathe-A-Ghost-Story\t1\nTales of the Ketty Jay\tTales-of-the-Ketty-Jay\t1\nLast Descendants\tLast-Descendants\t1\nEverless\tEverless\t1\nSurf Mules\tSurf-Mules\t1\nLife in the Wood with Joni-Pip\tLife-in-the-Wood-with-Joni-Pip\t1\nHorns\tHorns\t1\nLa Celestina\tLa-Celestina\t1\nShanghai Girls\tShanghai-Girls\t1\nKricket Series\tKricket-Series\t1\nPat of Silver Bush series\tPat-of-Silver-Bush-series\t1\nConfessions of an Ugly Stepsister\tConfessions-of-an-Ugly-Stepsister\t1\nRed Dog\tRed-Dog\t1\nTriskellion series\tTriskellion-series\t1\nRevealers\tRevealers\t1\nVarney the Vampire\tVarney-the-Vampire\t1\nJosepha Sherman\tJosepha-Sherman\t1\nYear the Gypsies Came\tYear-the-Gypsies-Came\t1\nNocturne Falls Series\tNocturne-Falls-Series\t1\nEdge\tEdge\t1\nWhy We Broke Up\tWhy-We-Broke-Up\t1\nA Canticle for Leibowitz\tA-Canticle-for-Leibowitz\t1\nHow to Ruin series\tHow-to-Ruin-series\t1\nSong of Albion\tSong-of-Albion\t1\nBlood Ties\tBlood-Ties\t1\nWhat Every Girl Except Me Knows\tWhat-Every-Girl-Except-Me-Knows\t1\nSharing Knife series\tSharing-Knife-series\t1\nSundae Girl\tSundae-Girl\t1\nEye of the Needle\tEye-of-the-Needle\t1\nHamish X series\tHamish-X-series\t1\nTroll series\tTroll-series\t1\nDustbin Baby\tDustbin-Baby\t1\nElm Stone Saga\tElm-Stone-Saga\t1\nIcons\tIcons\t1\nQuigleys\tQuigleys\t1\nSpy Goddess series\tSpy-Goddess-series\t1\nIn His Arms\tIn-His-Arms\t1\nValley series\tValley-series\t1\nDritftwood\tDritftwood\t1\nAge of Five Trilogy\tAge-of-Five-Trilogy\t1\nFenrei Trilogy\tFenrei-Trilogy\t1\nOlive's Ocean\tOlive-s-Ocean\t1\nOnly Thing to Fear\tOnly-Thing-to-Fear\t1\nRuby Oliver series\tRuby-Oliver-series\t1\nBloom\tBloom\t1\nTrue Confessions of Charlotte Doyl...\tTrue-Confessions-of-Charlotte-Doyle\t1\nKenny & the Dragon\tKenny-the-Dragon\t1\nInvisible Cities\tInvisible-Cities\t1\nAnyone But You\tAnyone-But-You\t1\nKatie Price's Perfect Ponies\tKatie-Price-s-Perfect-Ponies\t1\nChronicles of Eden\tChronicles-of-Eden\t1\nRoma Sub Rosa series\tRoma-Sub-Rosa-series\t1\nAlexander the Great trilogy\tAlexander-the-Great-trilogy\t1\nParticular Sadness of Lemon Cake\tParticular-Sadness-of-Lemon-Cake\t1\nStuck in the 70s\tStuck-in-the-70s\t1\nHands of Destin series\tHands-of-Destin-series\t1\nStoneheart Trilogy\tStoneheart-Trilogy\t1\nRock Me\tRock-Me\t1\nOnly For You\tOnly-For-You\t1\nMagitech Chronicles\tMagitech-Chronicles\t1\nMurder of Crows series\tMurder-of-Crows-series\t1\nWeird Planet series\tWeird-Planet-series\t1\nBlack Swan Green\tBlack-Swan-Green\t1\nRed and the Black\tRed-and-the-Black\t1\nDark Elite series\tDark-Elite-series\t1\nWitch Hunter series\tWitch-Hunter-series\t1\nMonk and Robot Series\tMonk-and-Robot-Series\t1\nLady Grace Mysteries\tLady-Grace-Mysteries\t1\nSatanic Verses\tSatanic-Verses\t1\nCherry Heaven\tCherry-Heaven\t1\nIsland of the Wolves\tIsland-of-the-Wolves\t1\nBilly Budd\tBilly-Budd\t1\nMartin Beck series\tMartin-Beck-series\t1\nRocky Point Series\tRocky-Point-Series\t1\nIncarnate Trilogy\tIncarnate-Trilogy\t1\nRise of Atlantis\tRise-of-Atlantis\t1\nHeck series\tHeck-series\t1\nInfinity Ring series\tInfinity-Ring-series\t1\nShadow Grail Series\tShadow-Grail-Series\t1\nRansom of Red Chief\tRansom-of-Red-Chief\t1\nGirl Talk\tGirl-Talk\t1\nAdder's Bite\tAdder-s-Bite\t1\nDancing on the Edge of the Roof\tDancing-on-the-Edge-of-the-Roof\t1\nAssistant to the Villain series\tAssistant-to-the-Villain-series\t1\nIshmael\tIshmael\t1\nBoy with the Cuckoo-Clock Heart\tBoy-with-the-Cuckoo-Clock-Heart\t1\nAxis of Time Trilogy\tAxis-of-Time-Trilogy\t1\nDragonwings\tDragonwings\t1\nPuppy Place\tPuppy-Place\t1\nShe Walks in Beauty\tShe-Walks-in-Beauty\t1\nContact\tContact\t1\nAventuras de Beto e Fê\tAventuras-de-Beto-e-F%C3%AA\t1\nWind Whisperer\tWind-Whisperer\t1\nCleopatra's Daughter\tCleopatra-s-Daughter\t1\nBlackthorn Key series\tBlackthorn-Key-series\t1\nKid Sensation Series\tKid-Sensation-Series\t1\nOnce series\tOnce-series\t1\nVampire Empire\tVampire-Empire\t1\nMurkmere\tMurkmere\t1\nHive Mind series\tHive-Mind-series\t1\nGrand Tour series\tGrand-Tour-series\t1\nHellspark\tHellspark\t1\nOs Maias\tOs-Maias\t1\nLauren Holbrook Series\tLauren-Holbrook-Series\t1\nWings\tWings\t1\nChronicles of Egg\tChronicles-of-Egg\t1\nShrinking Violet\tShrinking-Violet\t1\nPuppets\tPuppets\t1\nFire of the Covenant\tFire-of-the-Covenant\t1\nTall, Dark & Dangerous Series\tTall-Dark-Dangerous-Series\t1\nHomeless Bird\tHomeless-Bird\t1\nNorwegian Wood\tNorwegian-Wood\t1\nAlmagest series\tAlmagest-series\t1\nStormbringer trilogy\tStormbringer-trilogy\t1\nDeath of Harold Heartline\tDeath-of-Harold-Heartline\t1\nMilady: Suivi de Monsieur Zéro\tMilady-Suivi-de-Monsieur-Z%C3%A9ro\t1\nNight Creatures trilogy\tNight-Creatures-trilogy\t1\nBambi\tBambi\t1\nAliss\tAliss\t1\nA Taste for Rabbit\tA-Taste-for-Rabbit\t1\nBurger Wuss\tBurger-Wuss\t1\nHalf-Moon Ranch series\tHalf-Moon-Ranch-series\t1\nDoctor Proctor series\tDoctor-Proctor-series\t1\nTalent Chronicles\tTalent-Chronicles\t1\nThousandth Floor series\tThousandth-Floor-series\t1\nOliver Nocturne Series\tOliver-Nocturne-Series\t1\nWish List\tWish-List\t1\nChangeling series\tChangeling-series\t1\nSummer King Chronicles\tSummer-King-Chronicles\t1\nFire and Thorns Trilogy\tFire-and-Thorns-Trilogy\t1\nRevelation Space series\tRevelation-Space-series\t1\nZombie Blondes\tZombie-Blondes\t1\nBronze Horseman\tBronze-Horseman\t1\nSolomon's Kitten\tSolomon-s-Kitten\t1\nFarworld series\tFarworld-series\t1\nTailchaser's Song\tTailchaser-s-Song\t1\nCupcake Queen\tCupcake-Queen\t1\nAn Involuntary King\tAn-Involuntary-King\t1\nDrakon series\tDrakon-series\t1\nInvention of Hugo Cabret\tInvention-of-Hugo-Cabret\t1\nRiders of the Apocalypse\tRiders-of-the-Apocalypse\t1\nTalisman of Set\tTalisman-of-Set\t1\nItalian Saga\tItalian-Saga\t1\nClearing\tClearing\t1\nAnimal Inn series\tAnimal-Inn-series\t1\nFever Crumb\tFever-Crumb\t1\nStar Trek: Starfleet Academy\tStar-Trek-Starfleet-Academy\t1\nInvisible Touch\tInvisible-Touch\t1\nWild Cards Series\tWild-Cards-Series\t1\nCoup de Grace\tCoup-de-Grace\t1\nSymphony of the Ages\tSymphony-of-the-Ages\t1\nNoble Warriors Trilogy\tNoble-Warriors-Trilogy\t1\nKing Rat\tKing-Rat\t1\nWedding Planner's Daughter\tWedding-Planner-s-Daughter\t1\nBellinger Sisters Series\tBellinger-Sisters-Series\t1\nWitch Hunt series\tWitch-Hunt-series\t1\nBeast\tBeast\t1\nEvery Other Day\tEvery-Other-Day\t1\nArt of Wishing\tArt-of-Wishing\t1\nCaretaker Trilogy\tCaretaker-Trilogy\t1\nArticle 5 series\tArticle-5-series\t1\nTattoo\tTattoo\t1\nGossamer\tGossamer\t1\nWonder Boys\tWonder-Boys\t1\nDay of the Triffids\tDay-of-the-Triffids\t1\nVirtuosity\tVirtuosity\t1\nBrightly Woven\tBrightly-Woven\t1\nMorning Gift\tMorning-Gift\t1\nAgainst the World\tAgainst-the-World\t1\nRozen Chronicles\tRozen-Chronicles\t1\nUnusual Universe\tUnusual-Universe\t1\nDopple Ganger Chronicles\tDopple-Ganger-Chronicles\t1\nMandy\tMandy\t1\nHigh Seas Trilogy\tHigh-Seas-Trilogy\t1\nTalonFyre Chronicles\tTalonFyre-Chronicles\t1\nWizard, The Witch, and Two Girls f...\tWizard-The-Witch-and-Two-Girls-from-Jersey\t1\nDark Moon Chronicles, Dustin Charl...\tDark-Moon-Chronicles-Dustin-Charland\t1\nLoveless, Alice Oseman\tLoveless-Alice-Oseman\t1\nDark Flight Down\tDark-Flight-Down\t1\nMagicWarper Trilogy\tMagicWarper-Trilogy\t1\nDead Rules\tDead-Rules\t1\nDarkhouse\tDarkhouse\t1\nZoe Martinique series\tZoe-Martinique-series\t1\nDancer\tDancer\t1\nHarvest\tHarvest\t1\nLost Prince\tLost-Prince\t1\nSaving Zoe\tSaving-Zoe\t1\nBonechiller\tBonechiller\t1\nDarkhaven\tDarkhaven\t1\nWitches of Karres\tWitches-of-Karres\t1\nZhukov Briefing\tZhukov-Briefing\t1\nChronicles of Chaos\tChronicles-of-Chaos\t1\nJennifer Scales Series\tJennifer-Scales-Series\t1\nGilda Joyce series\tGilda-Joyce-series\t1\nIsland Boyz\tIsland-Boyz\t1\nFat Cat\tFat-Cat\t1\nNeptune's Children\tNeptune-s-Children\t1\nLes âmes croisées\tLes-%C3%A2mes-crois%C3%A9es\t1\nCollectors’ Society\tCollectors-Society\t1\nBlair Mallory series\tBlair-Mallory-series\t1\nDay of the Drones\tDay-of-the-Drones\t1\nVow, Jessica Martinez\tVow-Jessica-Martinez\t1\nTempest\tTempest\t1\nDark Half\tDark-Half\t1\nTimeless, Alexandra Monir\tTimeless-Alexandra-Monir\t1\nDice Man\tDice-Man\t1\nHow to Ditch Your Fairy\tHow-to-Ditch-Your-Fairy\t1\nRunner\tRunner\t1\nFall Away Series\tFall-Away-Series\t1\nCay series\tCay-series\t1\nDepartment Nineteen\tDepartment-Nineteen\t1\nBruiser\tBruiser\t1\nCurse of an Angel\tCurse-of-an-Angel\t1\nProphecy of the Stones\tProphecy-of-the-Stones\t1\nCrash into Me\tCrash-into-Me\t1\nHoratio Wilkes Mysteries\tHoratio-Wilkes-Mysteries\t1\nGoing Too Far\tGoing-Too-Far\t1\nDream in Color\tDream-in-Color\t1\nAutomatic Detective\tAutomatic-Detective\t1\nDanarko\tDanarko\t1\nMagarcane\tMagarcane\t1\nSecret Life of Sparrow Delaney\tSecret-Life-of-Sparrow-Delaney\t1\nEve Trilogy\tEve-Trilogy\t1\nThank You, M'am\tThank-You-M-am\t1\nHunters of Chaos\tHunters-of-Chaos\t1\nLe Royaume de Feanolis\tLe-Royaume-de-Feanolis\t1\nEnchanters\tEnchanters\t1\nLong Live Summons\tLong-Live-Summons\t1\nElyssya\tElyssya\t1\nLex Trent Versus the Gods\tLex-Trent-Versus-the-Gods\t1\nJennie McGrady Mystery Series\tJennie-McGrady-Mystery-Series\t1\nTrue Meaning of Smekday\tTrue-Meaning-of-Smekday\t1\nTrash\tTrash\t1\nMicah Grey Trilogy\tMicah-Grey-Trilogy\t1\nCrystal Doors\tCrystal-Doors\t1\nAllie Finkle’s Rules for Girls\tAllie-Finkle-s-Rules-for-Girls\t1\nMessage in a Bottle\tMessage-in-a-Bottle\t1\nGates of Thread and Stone Series\tGates-of-Thread-and-Stone-Series\t1\nBumped\tBumped\t1\nProposition\tProposition\t1\nView from Saturday\tView-from-Saturday\t1\nLady Molly of Scotland Yard\tLady-Molly-of-Scotland-Yard\t1\nBeany Malone Series\tBeany-Malone-Series\t1\nNothing Special\tNothing-Special\t1\nBorrible Trilogy\tBorrible-Trilogy\t1\nAlfie\tAlfie\t1\nKatie Rose and Stacy Belford Serie...\tKatie-Rose-and-Stacy-Belford-Series\t1\nAbyss Surrounds Us\tAbyss-Surrounds-Us\t1\nFlight of the Storks\tFlight-of-the-Storks\t1\nMidnight Twins\tMidnight-Twins\t1\nMagister Trilogy\tMagister-Trilogy\t1\nBreath of Life series\tBreath-of-Life-series\t1\nMotion of Puppets\tMotion-of-Puppets\t1\nTamar\tTamar\t1\nIndian in the Cupboard series\tIndian-in-the-Cupboard-series\t1\nDestroyers series\tDestroyers-series\t1\nDanny the Champion of the World\tDanny-the-Champion-of-the-World\t1\nJoe's World series\tJoe-s-World-series\t1\nLola and the Boy Next Door\tLola-and-the-Boy-Next-Door\t1\nWolfgang Borchert\tWolfgang-Borchert\t1\nSeasons of the Heart series\tSeasons-of-the-Heart-series\t1\nProphecy of the Sisters Trilogy\tProphecy-of-the-Sisters-Trilogy\t1\nKindred Series\tKindred-Series\t1\nOwl in Love\tOwl-in-Love\t1\nJournals of Fire\tJournals-of-Fire\t1\nThing Around Your Neck\tThing-Around-Your-Neck\t1\nSuzanne's Diary for Nicholas\tSuzanne-s-Diary-for-Nicholas\t1\nMother Earth series\tMother-Earth-series\t1\nElemental Enmity\tElemental-Enmity\t1\nV is for Villain\tV-is-for-Villain\t1\nGrotesque\tGrotesque\t1\nHorrible Harry\tHorrible-Harry\t1\nSundays at Tiffany’s\tSundays-at-Tiffany-s\t1\nKing's Avatar\tKing-s-Avatar\t1\nElenium/Tamuli series\tElenium-Tamuli-series\t1\nBayang-bayang\tBayang-bayang\t1\nRumple Buttercup\tRumple-Buttercup\t1\nPeace, Love and Baby Ducks\tPeace-Love-and-Baby-Ducks\t1\nCanongate Myths\tCanongate-Myths\t1\nI Want to Go Home\tI-Want-to-Go-Home\t1\nWebs We Weave\tWebs-We-Weave\t1\nDancing Peel\tDancing-Peel\t1\nSwiss Family Robinson\tSwiss-Family-Robinson\t1\nDove Keeper.\tDove-Keeper\t1\nSaga Vanir\tSaga-Vanir\t1\nHawk Queen series\tHawk-Queen-series\t1\nUp In The Air series\tUp-In-The-Air-series\t1\nNo One Noticed the Cat\tNo-One-Noticed-the-Cat\t1\nBones of Faerie\tBones-of-Faerie\t1\nSaga of Recluce Series\tSaga-of-Recluce-Series\t1\nA Trial of Blood and Steel series\tA-Trial-of-Blood-and-Steel-series\t1\nHouse of Earth trilogy\tHouse-of-Earth-trilogy\t1\nCatch a Falling Star\tCatch-a-Falling-Star\t1\nCelebutantes\tCelebutantes\t1\nBard Academy Series\tBard-Academy-Series\t1\nKeystone Stables\tKeystone-Stables\t1\nWintercraft\tWintercraft\t1\nBenny Imura Series\tBenny-Imura-Series\t1\nInanimate Objects\tInanimate-Objects\t1\nDante Valentine Series\tDante-Valentine-Series\t1\nHelix\tHelix\t1\nPlanet Pirates/Dinosaur Planet ser...\tPlanet-Pirates-Dinosaur-Planet-series\t1\nPlease, let me be a Seiyuu!\tPlease-let-me-be-a-Seiyuu\t1\nSwallow You Whole\tSwallow-You-Whole\t1\nIn Search of Lost Time\tIn-Search-of-Lost-Time\t1\nBooks of Elsewhere\tBooks-of-Elsewhere\t1\nInexcusable\tInexcusable\t1\nVanishing Acts\tVanishing-Acts\t1\nFive Find-Outers\tFive-Find-Outers\t1\nCelestra Series\tCelestra-Series\t1\nSamaria series\tSamaria-series\t1\nLove & Gelato\tLove-Gelato\t1\nBirdman\tBirdman\t1\nBlue Plague series\tBlue-Plague-series\t1\nSpellslinger series\tSpellslinger-series\t1\nFuzzy series\tFuzzy-series\t1\nBirthmarked\tBirthmarked\t1\nScent of Rain and Lightning\tScent-of-Rain-and-Lightning\t1\nProblem of Pain\tProblem-of-Pain\t1\nSwoon\tSwoon\t1\nOrc Sworn\tOrc-Sworn\t1\nSnow\tSnow\t1\nPollywood\tPollywood\t1\nPrince of Nothing trilogy\tPrince-of-Nothing-trilogy\t1\nLottery\tLottery\t1\nHow To Salsa In A Sari\tHow-To-Salsa-In-A-Sari\t1\nGirl from the Well\tGirl-from-the-Well\t1\nEldritch Heart\tEldritch-Heart\t1\nSoul Enchilada\tSoul-Enchilada\t1\nBest of Me\tBest-of-Me\t1\nDax Praxx\tDax-Praxx\t1\nPerfect Forgiveness\tPerfect-Forgiveness\t1\nBoys Next Door\tBoys-Next-Door\t1\nWintersong series\tWintersong-series\t1\nA Murder for Her Majesty\tA-Murder-for-Her-Majesty\t1\nSeers of Light\tSeers-of-Light\t1\nBlue Fire Saga\tBlue-Fire-Saga\t1\nBeast of Noor\tBeast-of-Noor\t1\nRing\tRing\t1\nQueen of Babble Series\tQueen-of-Babble-Series\t1\nWatershed Trilogy\tWatershed-Trilogy\t1\nAngelic Avengers\tAngelic-Avengers\t1\nShabanu Series\tShabanu-Series\t1\nWinnie Years\tWinnie-Years\t1\nDragoneers Saga\tDragoneers-Saga\t1\nPrincess Knight, Cait Jacobs\tPrincess-Knight-Cait-Jacobs\t1\nFifth Horseman\tFifth-Horseman\t1\nLegion series\tLegion-series\t1\nIncrementalists\tIncrementalists\t1\nTruesight Trilogy\tTruesight-Trilogy\t1\nDark One Chronicles\tDark-One-Chronicles\t1\nFletch Novels\tFletch-Novels\t1\nMoriarty\tMoriarty\t1\nForget You\tForget-You\t1\nHow I Paid for College\tHow-I-Paid-for-College\t1\nFirst Law Trilogy\tFirst-Law-Trilogy\t1\nTwo Shadows\tTwo-Shadows\t1\nSeventh Carrier series\tSeventh-Carrier-series\t1\nDistance Between Us\tDistance-Between-Us\t1\nAs You Wish\tAs-You-Wish\t1\nHidden and the Maiden\tHidden-and-the-Maiden\t1\nI Shall Seal the Heavens\tI-Shall-Seal-the-Heavens\t1\nPixies and Pizzas\tPixies-and-Pizzas\t1\nMagic in Manhattan series\tMagic-in-Manhattan-series\t1\nHolly's Heart series\tHolly-s-Heart-series\t1\nRampant\tRampant\t1\nLast Book in the Universe\tLast-Book-in-the-Universe\t1\nDestroyermen Series\tDestroyermen-Series\t1\nDispossessed\tDispossessed\t1\nGreat and Terrible series\tGreat-and-Terrible-series\t1\nSon\tSon\t1\nCutler Family series\tCutler-Family-series\t1\nFelsic Current\tFelsic-Current\t1\nJoshua Dread series\tJoshua-Dread-series\t1\nGemini series\tGemini-series\t1\nCandide\tCandide\t1\nRoyal Ballet School Diaries\tRoyal-Ballet-School-Diaries\t1\nHalf a Chance\tHalf-a-Chance\t1\nDancing with the Lion Series\tDancing-with-the-Lion-Series\t1\nPhantom Tollbooth\tPhantom-Tollbooth\t1\nMy Sweet Audrina\tMy-Sweet-Audrina\t1\nBlindness\tBlindness\t1\nProtectors series\tProtectors-series\t1\nLittle Vampire\tLittle-Vampire\t1\nKate Burkholder Series\tKate-Burkholder-Series\t1\nSoldier's Heart\tSoldier-s-Heart\t1\nH.M.S. Ulysses\tH-M-S-Ulysses\t1\nHeroes and Villains series\tHeroes-and-Villains-series\t1\nVoices of Dragons\tVoices-of-Dragons\t1\nInto the Dark\tInto-the-Dark\t1\nParty\tParty\t1\nSticky Fingers\tSticky-Fingers\t1\nLes Rougon-Macquart Series\tLes-Rougon-Macquart-Series\t1\nA Jesse James Dawson Novel\tA-Jesse-James-Dawson-Novel\t1\nBad Mother's Handbook\tBad-Mother-s-Handbook\t1\nBlue Sword\tBlue-Sword\t1\nForgotten, Cat Patrick\tForgotten-Cat-Patrick\t1\nNight Train to Lisbon\tNight-Train-to-Lisbon\t1\nGustav Gloom series\tGustav-Gloom-series\t1\nCalifornia Diaries\tCalifornia-Diaries\t1\nPelican Brief\tPelican-Brief\t1\nStarquest series\tStarquest-series\t1\nPalisade Trilogy\tPalisade-Trilogy\t1\nLady in the Tower\tLady-in-the-Tower\t1\nMusic in the mountains\tMusic-in-the-mountains\t1\nLanistter Chronicles\tLanistter-Chronicles\t1\nMer Series\tMer-Series\t1\nMonster Republic series\tMonster-Republic-series\t1\nLight Beneath Ferns\tLight-Beneath-Ferns\t1\nWhen Zachary Beaver Came to Town\tWhen-Zachary-Beaver-Came-to-Town\t1\nMers Mortes\tMers-Mortes\t1\nNational Velvet\tNational-Velvet\t1\nPartner\tPartner\t1\nKeegan's Chronicles\tKeegan-s-Chronicles\t1\nEternal Ones series\tEternal-Ones-series\t1\nLeap\tLeap\t1\nWay of All Flesh\tWay-of-All-Flesh\t1\nAlpha Series\tAlpha-Series\t1\nWaking Dream\tWaking-Dream\t1\nLadybug Girl\tLadybug-Girl\t1\nTamir Trilogy\tTamir-Trilogy\t1\nPride & Puberty\tPride-Puberty\t1\nJanie Johnson series\tJanie-Johnson-series\t1\nGreat Train Robbery\tGreat-Train-Robbery\t1\nShambleau\tShambleau\t1\nKeltiad\tKeltiad\t1\nShadow Wings Trilogy\tShadow-Wings-Trilogy\t1\nColdest Winter Ever\tColdest-Winter-Ever\t1\nTombstone Digs Series\tTombstone-Digs-Series\t1\nSaving Francessca\tSaving-Francessca\t1\nPodkayne of Mars\tPodkayne-of-Mars\t1\nForensics Mysteries series\tForensics-Mysteries-series\t1\nFrost\tFrost\t1\nTurn of the Tides series\tTurn-of-the-Tides-series\t1\nSundering series\tSundering-series\t1\nPrey Series\tPrey-Series\t1\nA Different Wavelength Than Me\tA-Different-Wavelength-Than-Me\t1\nWild Numbers\tWild-Numbers\t1\nAlex Unlimited series\tAlex-Unlimited-series\t1\nIron Butterfly Series\tIron-Butterfly-Series\t1\nDuma Key\tDuma-Key\t1\nShadow of the Moon\tShadow-of-the-Moon\t1\nLa Mort du roi Tsongor\tLa-Mort-du-roi-Tsongor\t1\nChild of the Hive\tChild-of-the-Hive\t1\nSea Breeze series\tSea-Breeze-series\t1\nParallon Trilogy\tParallon-Trilogy\t1\nDiary of a Chav\tDiary-of-a-Chav\t1\nBreaking Up is Hard to Do\tBreaking-Up-is-Hard-to-Do\t1\nLisey's Story\tLisey-s-Story\t1\nSundered\tSundered\t1\nSorrows of Young Werther/Die Liede...\tSorrows-of-Young-Werther-Die-Lieden-des-jungen-Werthers\t1\nBirthdays for the Dead\tBirthdays-for-the-Dead\t1\nIvy Smoak\tIvy-Smoak\t1\nNight Shift\tNight-Shift\t1\nThird Eye\tThird-Eye\t1\nWhen Women Were Warriors\tWhen-Women-Were-Warriors\t1\nEmpress of the World\tEmpress-of-the-World\t1\nA Strong and Sudden Thaw\tA-Strong-and-Sudden-Thaw\t1\nVampire...in My Dreams\tVampire-in-My-Dreams\t1\nSacred Breath series\tSacred-Breath-series\t1\nTruest\tTruest\t1\nHumanx Commonwealth Series\tHumanx-Commonwealth-Series\t1\nDusk, Susan Gates\tDusk-Susan-Gates\t1\nAshbury/Brookfield series\tAshbury-Brookfield-series\t1\nBoys Don't Cry\tBoys-Don-t-Cry\t1\nJekel Loves Hyde\tJekel-Loves-Hyde\t1\nVampire Queen Novel\tVampire-Queen-Novel\t1\nBran Hambric\tBran-Hambric\t1\nScaramouche: A Romance of the Fren...\tScaramouche-A-Romance-of-the-French-Revolution\t1\nStrawberry Girl\tStrawberry-Girl\t1\nStrongbow Saga\tStrongbow-Saga\t1\nNever Cry Werewolf\tNever-Cry-Werewolf\t1\nUnraveling series\tUnraveling-series\t1\nBlood Soaked series\tBlood-Soaked-series\t1\nMan in the Black Suit : 4 Dark Tal...\tMan-in-the-Black-Suit-4-Dark-Tales\t1\nWeedflower\tWeedflower\t1\nBloodhound Files\tBloodhound-Files\t1\nKeepers Trilogy\tKeepers-Trilogy\t1\nOnic Empire series\tOnic-Empire-series\t1\nSnow Bride\tSnow-Bride\t1\nMorpheus Road Trilogy\tMorpheus-Road-Trilogy\t1\nPillars of Reality series\tPillars-of-Reality-series\t1\nEdilean series\tEdilean-series\t1\nFallen Angel\tFallen-Angel\t1\nInternment Chronicles\tInternment-Chronicles\t1\nRobinson Crusoe\tRobinson-Crusoe\t1\nMondays Are Red\tMondays-Are-Red\t1\nA Falcone & Driscoll Investigation\tA-Falcone-Driscoll-Investigation\t1\nScream Street series\tScream-Street-series\t1\nWellenläufer Trilogie\tWellenl%C3%A4ufer-Trilogie\t1\nUnspeakables\tUnspeakables\t1\nHigh Frontier Trilogy\tHigh-Frontier-Trilogy\t1\nRose of No Man's Land\tRose-of-No-Man-s-Land\t1\nBridge\tBridge\t1\nFour Past Midnight\tFour-Past-Midnight\t1\nVanishing Act\tVanishing-Act\t1\nEvery series\tEvery-series\t1\nKot\tKot\t1\nArt Geeks and Prom Queens\tArt-Geeks-and-Prom-Queens\t1\nKalix MacRinnalch series\tKalix-MacRinnalch-series\t1\nImmortal Ones series\tImmortal-Ones-series\t1\nDarkest Age\tDarkest-Age\t1\nHouse of Stairs\tHouse-of-Stairs\t1",
  cartoon: "Avatar: Last Airbender\tAvatar-Last-Airbender\t46400\nTeen Titans\tTeen-Titans\t41300\nMy Little Pony\tMy-Little-Pony\t32700\nTransformers/Beast Wars\tTransformers-Beast-Wars\t31300\nMiraculous: Tales of Ladybug & Cat...\tMiraculous-Tales-of-Ladybug-Cat-Noir\t26600\nDanny Phantom\tDanny-Phantom\t24100\nSouth Park\tSouth-Park\t19500\nYoung Justice\tYoung-Justice\t19500\nNinja Turtles\tNinja-Turtles\t17700\nTotal Drama series\tTotal-Drama-series\t16800\nX-Men: Evolution\tX-Men-Evolution\t16700\nLegend of Korra\tLegend-of-Korra\t15300\nGravity Falls\tGravity-Falls\t11600\nInvader Zim\tInvader-Zim\t11200\nKim Possible\tKim-Possible\t10800\nLoud House\tLoud-House\t9800\nAdventure Time\tAdventure-Time\t9400\nSteven Universe\tSteven-Universe\t8800\nPowerpuff Girls\tPowerpuff-Girls\t8700\nBen 10\tBen-10\t8300\nCode Lyoko\tCode-Lyoko\t7400\nPhineas and Ferb\tPhineas-and-Ferb\t6900\nHey Arnold\tHey-Arnold\t6900\nVoltron: Legendary Defender\tVoltron-Legendary-Defender\t6800\nNinjago\tNinjago\t6600\nWinx Club\tWinx-Club\t6500\nStar Wars: The Clone Wars\tStar-Wars-The-Clone-Wars\t5900\nTeenage Mutant Ninja Turtles\tTeenage-Mutant-Ninja-Turtles\t5800\nCodename: Kids Next Door\tCodename-Kids-Next-Door\t5400\nEd, Edd n Eddy\tEd-Edd-n-Eddy\t5000\nXiaolin Showdown\tXiaolin-Showdown\t4500\nAlvin and the Chipmunks\tAlvin-and-the-Chipmunks\t4400\nDisney\tDisney\t4000\nStar Vs. The Forces of Evil\tStar-Vs-The-Forces-of-Evil\t4000\nScooby Doo\tScooby-Doo\t3400\nSpongeBob SquarePants\tSpongeBob-SquarePants\t3400\nPenguins of Madagascar\tPenguins-of-Madagascar\t3400\nStar Wars Rebels\tStar-Wars-Rebels\t3300\nFairly OddParents\tFairly-OddParents\t3200\nOggy and the Cockroaches\tOggy-and-the-Cockroaches\t2800\nBoBoiBoy\tBoBoiBoy\t2800\nThomas the Tank Engine\tThomas-the-Tank-Engine\t2800\nHazbin Hotel\tHazbin-Hotel\t2700\nGargoyles\tGargoyles\t2700\nOwl House\tOwl-House\t2700\nGorillaz\tGorillaz\t2600\nHappy Tree Friends\tHappy-Tree-Friends\t2600\nSimpsons\tSimpsons\t2500\nSuper Robot Monkey Team\tSuper-Robot-Monkey-Team\t2400\nDaria\tDaria\t2400\nStorm Hawks\tStorm-Hawks\t2400\nSofia the First\tSofia-the-First\t2300\nRugrats/All Grown Up!\tRugrats-All-Grown-Up\t2300\nPAW Patrol\tPAW-Patrol\t2300\nJimmy Neutron\tJimmy-Neutron\t2100\nBatman the Animated Series\tBatman-the-Animated-Series\t2100\nW.I.T.C.H.\tW-I-T-C-H\t2100\nDuckTales\tDuckTales\t1900\nG. I. Joe\tG-I-Joe\t1800\nRegular Show\tRegular-Show\t1800\nAmazing World of Gumball\tAmazing-World-of-Gumball\t1700\nFamily Guy\tFamily-Guy\t1600\nEver After High\tEver-After-High\t1600\nLilo & Stitch\tLilo-Stitch\t1600\nGenerator Rex\tGenerator-Rex\t1400\nShe-Ra and the Princesses of Power\tShe-Ra-and-the-Princesses-of-Power\t1400\nBatman Beyond\tBatman-Beyond\t1400\nAnimaniacs\tAnimaniacs\t1400\nTotally Spies\tTotally-Spies\t1300\nHelluva Boss\tHelluva-Boss\t1300\nAmerican Dragon: Jake Long\tAmerican-Dragon-Jake-Long\t1300\nThunderCats\tThunderCats\t1300\nVoltron\tVoltron\t1300\nSlugterra\tSlugterra\t1200\nBoondocks\tBoondocks\t1200\nMonster High\tMonster-High\t1200\nArthur\tArthur\t1100\nLooney Tunes\tLooney-Tunes\t1100\nSWAT Kats\tSWAT-Kats\t1100\nClass of the Titans\tClass-of-the-Titans\t1000\nRick and Morty\tRick-and-Morty\t996\nDarkWing Duck\tDarkWing-Duck\t987\nGrojband\tGrojband\t982\nStatic Shock\tStatic-Shock\t976\nUltimate Spider-Man\tUltimate-Spider-Man\t971\nMighty Ducks\tMighty-Ducks\t963\nBeetlejuice\tBeetlejuice\t946\nAmphibia\tAmphibia\t930\nJackie Chan Adventures\tJackie-Chan-Adventures\t893\nMetalocalypse\tMetalocalypse\t884\nWild Kratts\tWild-Kratts\t878\nFuturama\tFuturama\t873\nBatman\tBatman\t857\nIron Man: Armored Adventures\tIron-Man-Armored-Adventures\t852\nBiker Mice From Mars\tBiker-Mice-From-Mars\t851\nFoster's Home for Imaginary Friend...\tFoster-s-Home-for-Imaginary-Friends\t819\nRandy Cunningham: 9th Grade Ninja\tRandy-Cunningham-9th-Grade-Ninja\t787\nArcher\tArcher\t762\nTrollhunters\tTrollhunters\t742\nRecess\tRecess\t730\nJane and the Dragon\tJane-and-the-Dragon\t725\nLoonatics Unleashed\tLoonatics-Unleashed\t724\nHe-Man\tHe-Man\t717\nGhost Busters (Real/Extreme)\tGhost-Busters-Real-Extreme\t699\nSmurfs\tSmurfs\t668\nReboot\tReboot\t663\nSecret Saturdays\tSecret-Saturdays\t662\n6teen\t6teen\t661\nDragon Prince\tDragon-Prince\t659\nStar Wars: The Bad Batch\tStar-Wars-The-Bad-Batch\t650\nGrim Adventures of Billy & Mandy\tGrim-Adventures-of-Billy-Mandy\t629\nEl Tigre\tEl-Tigre\t620\nGalactik Football\tGalactik-Football\t604\nSamurai Jack\tSamurai-Jack\t598\nLittlest Pet Shop\tLittlest-Pet-Shop\t575\nPucca\tPucca\t574\nTiny Toon Adventures\tTiny-Toon-Adventures\t534\nBluey\tBluey\t528\nWordGirl\tWordGirl\t510\nCare Bears\tCare-Bears\t505\nElena of Avalor\tElena-of-Avalor\t489\nT.U.F.F. Puppy\tT-U-F-F-Puppy\t486\nArcane\tArcane\t480\nReal Adventures of Jonny Quest\tReal-Adventures-of-Jonny-Quest\t474\nCourage:  The Cowardly Dog\tCourage-The-Cowardly-Dog\t472\nChaotic\tChaotic\t453\nBuzz Lightyear of Star Command\tBuzz-Lightyear-of-Star-Command\t446\nCaptain Planet\tCaptain-Planet\t439\nWolverine & the X-Men\tWolverine-the-X-Men\t430\nMilo Murphy's Law\tMilo-Murphy-s-Law\t429\nRocket Power\tRocket-Power\t427\nOK K.O.! Let's Be Heroes\tOK-K-O-Let-s-Be-Heroes\t421\nMy Life as a Teenage Robot\tMy-Life-as-a-Teenage-Robot\t420\nHuntik: Secrets & Seekers\tHuntik-Secrets-Seekers\t415\nDanger Mouse\tDanger-Mouse\t399\nWakfu\tWakfu\t394\nBob's Burgers\tBob-s-Burgers\t393\nChip 'n' Dale Rescue Rangers\tChip-n-Dale-Rescue-Rangers\t391\nDude, That's My Ghost!\tDude-That-s-My-Ghost\t388\nCamp Camp\tCamp-Camp\t384\nMr. Peabody & Sherman\tMr-Peabody-Sherman\t381\nSonic Boom\tSonic-Boom\t379\nAvengers: Earth's Mightiest Heroes\tAvengers-Earth-s-Mightiest-Heroes\t378\nAmerican Dad\tAmerican-Dad\t375\nHot Wheels: Battle Force 5\tHot-Wheels-Battle-Force-5\t374\nSpectacular Spider-Man\tSpectacular-Spider-Man\t371\nInspector Gadget\tInspector-Gadget\t371\nWander over Yonder\tWander-over-Yonder\t369\nBeavis and Butt-Head\tBeavis-and-Butt-Head\t364\nLegion of Super Heroes\tLegion-of-Super-Heroes\t357\nVeggie Tales\tVeggie-Tales\t355\nMagic School Bus\tMagic-School-Bus\t352\nEddsworld\tEddsworld\t352\nOver the Garden Wall\tOver-the-Garden-Wall\t351\nJem\tJem\t351\nKing of the Hill\tKing-of-the-Hill\t350\nMax Steel\tMax-Steel\t348\nMartin Mystery\tMartin-Mystery\t347\nHanna-Barbera\tHanna-Barbera\t342\nMurder Drones\tMurder-Drones\t330\nWhere on Earth is Carmen Sandiego\tWhere-on-Earth-is-Carmen-Sandiego\t324\nLion Guard\tLion-Guard\t320\nLiberty's Kids\tLiberty-s-Kids\t308\nX-Men\tX-Men\t308\nAmazing Digital Circus\tAmazing-Digital-Circus\t307\nGalaxy Rangers\tGalaxy-Rangers\t304\nTaleSpin\tTaleSpin\t303\nKick Buttowski: Suburban Daredevil\tKick-Buttowski-Suburban-Daredevil\t298\nCyberchase\tCyberchase\t297\nMickey Mouse & Friends\tMickey-Mouse-Friends\t293\nSesame Street\tSesame-Street\t283\nDexter's Laboratory\tDexter-s-Laboratory\t276\nMonster Buster Club\tMonster-Buster-Club\t268\nGreen Lantern: The Animated Series\tGreen-Lantern-The-Animated-Series\t268\nHilda\tHilda\t249\nCamp Lazlo\tCamp-Lazlo\t244\nDungeons and Dragons, 1983\tDungeons-and-Dragons-1983\t242\nJake and the Never Land Pirates\tJake-and-the-Never-Land-Pirates\t239\nBubble Guppies\tBubble-Guppies\t237\nFillmore\tFillmore\t237\nJohnny Test\tJohnny-Test\t235\nYin Yang Yo\tYin-Yang-Yo\t221\nMotorcity\tMotorcity\t219\nAqua Teen Hunger Force\tAqua-Teen-Hunger-Force\t216\nNFL Rush Zone\tNFL-Rush-Zone\t213\nRoad Rovers\tRoad-Rovers\t212\nDragon Booster\tDragon-Booster\t211\nWe Bare Bears\tWe-Bare-Bears\t211\nSym-Bionic Titan\tSym-Bionic-Titan\t207\nMonster Allergy\tMonster-Allergy\t206\nStar Trek: Lower Decks\tStar-Trek-Lower-Decks\t206\nSpace Ghost\tSpace-Ghost\t205\nAcceleRacers\tAcceleRacers\t201\nMonsuno\tMonsuno\t200\nKid vs Kat\tKid-vs-Kat\t196\nPinky and the Brain\tPinky-and-the-Brain\t195\nTenkai Knights\tTenkai-Knights\t190\nGhost and Molly McGee\tGhost-and-Molly-McGee\t188\nHomestar Runner\tHomestar-Runner\t187\nTom and Jerry\tTom-and-Jerry\t187\nHero: 108\tHero-108\t186\nStoked\tStoked\t184\nAs Told By Ginger\tAs-Told-By-Ginger\t183\nAtlantis\tAtlantis\t181\nZeta Project\tZeta-Project\t180\nBratz\tBratz\t176\nVillainous\tVillainous\t176\nDora the Explorer\tDora-the-Explorer\t175\nFanboy and Chum Chum\tFanboy-and-Chum-Chum\t174\nChowder\tChowder\t172\nSonic Underground\tSonic-Underground\t171\nBlue's Clues\tBlue-s-Clues\t165\nShe-Ra, Princess of Power\tShe-Ra-Princess-of-Power\t164\nGodzilla: The Series\tGodzilla-The-Series\t163\nRedakai: Conquer the Kairu\tRedakai-Conquer-the-Kairu\t162\nCombo Niños\tCombo-Ni%C3%B1os\t160\nBack at the Barnyard\tBack-at-the-Barnyard\t159\nPJ Masks\tPJ-Masks\t159\nGummi Bears\tGummi-Bears\t157\nCarmen Sandiego, 2019\tCarmen-Sandiego-2019\t156\nMummies Alive!\tMummies-Alive\t155\nA.T.O.M.: Alpha Teens on Machines\tA-T-O-M-Alpha-Teens-on-Machines\t153\nVenture Brothers\tVenture-Brothers\t153\nFinal Space\tFinal-Space\t152\nEmperor's New Groove\tEmperor-s-New-Groove\t151\nSherlock Holmes in the 22nd Centur...\tSherlock-Holmes-in-the-22nd-Century\t150\nDetentionaire\tDetentionaire\t147\nDC Super Hero Girls\tDC-Super-Hero-Girls\t143\nWild Thornberry\tWild-Thornberry\t143\nBatman: The Brave and the Bold\tBatman-The-Brave-and-the-Bold\t142\nRainbow Brite\tRainbow-Brite\t140\nLoliRock\tLoliRock\t139\nJustice League Unlimited\tJustice-League-Unlimited\t139\nCaillou\tCaillou\t138\nMagician, 1999\tMagician-1999\t135\nRocky and Bullwinkle\tRocky-and-Bullwinkle\t133\nSuperjail!\tSuperjail\t133\nAction Man\tAction-Man\t131\nAmazing Spiez!\tAmazing-Spiez\t129\nPound Puppies\tPound-Puppies\t128\nAaahh!!! Real Monsters\tAaahh-Real-Monsters\t125\nDon't Hug Me, I'm Scared\tDon-t-Hug-Me-I-m-Scared\t124\nMadness Combat\tMadness-Combat\t123\nPac-Man and the Ghostly Adventures\tPac-Man-and-the-Ghostly-Adventures\t122\nLegends of Chima\tLegends-of-Chima\t122\nCasagrandes\tCasagrandes\t122\nInvincible\tInvincible\t121\nRuby Gloom\tRuby-Gloom\t121\nFireman Sam\tFireman-Sam\t120\nUnikitty!\tUnikitty\t118\nBatman/Superman Adventures\tBatman-Superman-Adventures\t117\nNext Avengers: Heroes of Tomorrow\tNext-Avengers-Heroes-of-Tomorrow\t116\nJimmy Two-Shoes\tJimmy-Two-Shoes\t116\nRobot Boy\tRobot-Boy\t115\nDoug\tDoug\t115\nMoomins\tMoomins\t113\nHarvey Beaks\tHarvey-Beaks\t111\nBackyardigans\tBackyardigans\t111\nSkyland\tSkyland\t110\nMonkie Kid\tMonkie-Kid\t109\nRoughnecks\tRoughnecks\t108\nA.T.O.M\tA-T-O-M\t107\nFlintstones\tFlintstones\t107\nMASK\tMASK\t106\nAngel's Friends\tAngel-s-Friends\t104\nHorseland\tHorseland\t104\nSecret Show\tSecret-Show\t103\nInfinity Train\tInfinity-Train\t102\nCybersix\tCybersix\t102\nChalkZone\tChalkZone\t101\nRocko's Modern Life\tRocko-s-Modern-Life\t99\nDan Vs.\tDan-Vs\t98\nSpider-Man: The Animated Series\tSpider-Man-The-Animated-Series\t97\nTime Warp Trio\tTime-Warp-Trio\t97\nOctonauts\tOctonauts\t96\nAngry Beavers\tAngry-Beavers\t92\nRaccoons\tRaccoons\t92\nHi Hi Puffy Ami Yumi\tHi-Hi-Puffy-Ami-Yumi\t91\nDeep\tDeep\t91\nBoJack Horseman\tBoJack-Horseman\t91\nSpeed Racer: The Next Generation\tSpeed-Racer-The-Next-Generation\t90\nPenn Zero: Part-Time Hero\tPenn-Zero-Part-Time-Hero\t89\nFish Hooks\tFish-Hooks\t89\nAtomic Betty\tAtomic-Betty\t88\nMaking Fiends\tMaking-Fiends\t86\nRainbow Butterfly Unicorn Kitty\tRainbow-Butterfly-Unicorn-Kitty\t85\nKaijudo: Rise of the Duel Masters\tKaijudo-Rise-of-the-Duel-Masters\t85\nRapunzel's Tangled Adventure\tRapunzel-s-Tangled-Adventure\t84\nSheZow\tSheZow\t84\nBarbie\tBarbie\t83\nThree Delivery\tThree-Delivery\t83\nDragon Tales\tDragon-Tales\t82\nJurassic World: Camp Cretaceous\tJurassic-World-Camp-Cretaceous\t82\nCaptain N\tCaptain-N\t81\n7D\t7D\t81\nBig City Greens\tBig-City-Greens\t80\nAmazing Chan and the Chan Clan\tAmazing-Chan-and-the-Chan-Clan\t78\nCraig of the Creek\tCraig-of-the-Creek\t78\n3Below: Tales of Arcadia\t3Below-Tales-of-Arcadia\t77\nGrossology\tGrossology\t76\nA Kind of Magic\tA-Kind-of-Magic\t75\nStrawberry Shortcake series\tStrawberry-Shortcake-series\t75\nTheodore Tugboat\tTheodore-Tugboat\t73\nCasper's Scare School\tCasper-s-Scare-School\t73\nCatDog\tCatDog\t72\nMegas XLR\tMegas-XLR\t71\nParadise PD\tParadise-PD\t71\nRen & Stimpy Show\tRen-Stimpy-Show\t69\nFreakazoid\tFreakazoid\t69\nGormiti\tGormiti\t69\nClass of 3000\tClass-of-3000\t68\nMixels\tMixels\t68\nImpossibles\tImpossibles\t67\nAll Hail King Julien\tAll-Hail-King-Julien\t64\nTime Squad\tTime-Squad\t63\nHouse of Mouse\tHouse-of-Mouse\t63\nKrypto the Super Dog\tKrypto-the-Super-Dog\t62\nTai Chi Chasers\tTai-Chi-Chasers\t62\nFerngully\tFerngully\t61\nMao Mao: Heroes of Pure Heart\tMao-Mao-Heroes-of-Pure-Heart\t61\nMarvelous Misadventures of Flapjac...\tMarvelous-Misadventures-of-Flapjack\t59\nBrace Face\tBrace-Face\t59\nWayside\tWayside\t59\nDex Hamilton\tDex-Hamilton\t58\nTUGS\tTUGS\t58\nKaeloo\tKaeloo\t58\nI.N.K. Invisible Network of Kids\tI-N-K-Invisible-Network-of-Kids\t57\nMighty Max\tMighty-Max\t57\nDinosaur Train\tDinosaur-Train\t57\nClarence\tClarence\t55\nDinotrux\tDinotrux\t55\nCatscratch\tCatscratch\t54\nSilverHawks\tSilverHawks\t54\n3-2-1 Penguins!\t3-2-1-Penguins\t53\nHarley Quinn\tHarley-Quinn\t53\nLife and Times of Juniper Lee\tLife-and-Times-of-Juniper-Lee\t52\nWar Planets/Shadow Raiders\tWar-Planets-Shadow-Raiders\t52\nJohnny Bravo\tJohnny-Bravo\t52\nProud Family\tProud-Family\t51\nVampirina\tVampirina\t51\nGlitch Techs\tGlitch-Techs\t50\nBattle for Dream Island\tBattle-for-Dream-Island\t50\nMystery Skulls Animated\tMystery-Skulls-Animated\t49\nSkunk Fu!\tSkunk-Fu\t48\nMysticons\tMysticons\t48\nLegend Of Vox Machina\tLegend-Of-Vox-Machina\t48\nKipo and the Age of Wonderbeasts\tKipo-and-the-Age-of-Wonderbeasts\t48\nClifford the Big Red Dog\tClifford-the-Big-Red-Dog\t47\nTop Cat\tTop-Cat\t47\nLEGO Nexo Knights\tLEGO-Nexo-Knights\t47\nGet Ed\tGet-Ed\t46\nGoof Troop\tGoof-Troop\t45\nDragons: Rescue Riders\tDragons-Rescue-Riders\t45\nHarvey Street Kids\tHarvey-Street-Kids\t45\nAddams Family\tAddams-Family\t45\nInside Job\tInside-Job\t44\nOzzy & Drix\tOzzy-Drix\t44\nStreet Sharks\tStreet-Sharks\t44\nAlbert the Fifth Musketeer\tAlbert-the-Fifth-Musketeer\t43\nBravest Warriors\tBravest-Warriors\t43\nBucky O'Hare and the Toad Wars\tBucky-O-Hare-and-the-Toad-Wars\t42\nDelilah and Julius\tDelilah-and-Julius\t41\nSonic Prime\tSonic-Prime\t40\nSkylanders Academy\tSkylanders-Academy\t40\nSabrina, the Teenage Witch\tSabrina-the-Teenage-Witch\t39\nLeague of Super Evil\tLeague-of-Super-Evil\t39\nJosie and the Pussycats\tJosie-and-the-Pussycats\t39\nMoral Orel\tMoral-Orel\t38\nMy Adventures with Superman\tMy-Adventures-with-Superman\t38\nWild West C.O.W.-Boys of Moo Mesa\tWild-West-C-O-W-Boys-of-Moo-Mesa\t37\nDefenders of the Earth\tDefenders-of-the-Earth\t37\nFat Albert\tFat-Albert\t37\nRescuers\tRescuers\t37\nTrue and the Rainbow Kingdom\tTrue-and-the-Rainbow-Kingdom\t37\nSoul Land\tSoul-Land\t36\nUncle Grandpa\tUncle-Grandpa\t36\nFantastic Four: World's Greatest H...\tFantastic-Four-World-s-Greatest-Heroes\t36\nCuphead Show!\tCuphead-Show\t35\nExosquad\tExosquad\t35\nLucky Fred\tLucky-Fred\t35\nMarvel's Spider-Man\tMarvel-s-Spider-Man\t34\nRobot Chicken\tRobot-Chicken\t34\nSagwa, the Chinese Siamese Cat\tSagwa-the-Chinese-Siamese-Cat\t33\nEjen Ali\tEjen-Ali\t33\nSuper Hero Squad Show\tSuper-Hero-Squad-Show\t33\nChuggington\tChuggington\t33\nFranklin\tFranklin\t32\nBig Guy and Rusty the Boy Robot\tBig-Guy-and-Rusty-the-Boy-Robot\t32\nButt Ugly Martians\tButt-Ugly-Martians\t32\nBonkers\tBonkers\t32\nHailey's on It!\tHailey-s-on-It\t32\nWhatever Happened to Robot Jones?\tWhatever-Happened-to-Robot-Jones\t31\nBee and Puppycat\tBee-and-Puppycat\t31\nJetsons\tJetsons\t31\nIn a Heartbeat\tIn-a-Heartbeat\t31\nDanger Rangers\tDanger-Rangers\t30\nKablam!\tKablam\t30\nSmiling Friends\tSmiling-Friends\t30\nMucha Lucha\tMucha-Lucha\t30\nWeekenders\tWeekenders\t30\nBionic six\tBionic-six\t30\nSky Dancers\tSky-Dancers\t29\nEpithet Erased\tEpithet-Erased\t29\nKappa Mikey\tKappa-Mikey\t29\nWacky Races\tWacky-Races\t29\nMina and the Count\tMina-and-the-Count\t28\nToad Patrol\tToad-Patrol\t28\nPopeye\tPopeye\t28\nStickin' Around\tStickin-Around\t28\nGrowing Up Creepie\tGrowing-Up-Creepie\t27\nMummy: The Animated Series\tMummy-The-Animated-Series\t27\nMike, Lu & Og\tMike-Lu-Og\t27\nSpider-man Unlimited\tSpider-man-Unlimited\t27\nAdventures of Puss in Boots\tAdventures-of-Puss-in-Boots\t27\nSheep In The Big City\tSheep-In-The-Big-City\t26\nKiff\tKiff\t25\nMy Gym Partner's a Monkey\tMy-Gym-Partner-s-a-Monkey\t25\nDragon Hunters\tDragon-Hunters\t25\nZevo-3\tZevo-3\t25\nPirates of Dark Water\tPirates-of-Dark-Water\t24\nDisenchantment\tDisenchantment\t24\nZak Storm\tZak-Storm\t24\nDrawn Together\tDrawn-Together\t24\nSuperNoobs\tSuperNoobs\t24\nFrosty the Snowman\tFrosty-the-Snowman\t24\nMr. Men Show\tMr-Men-Show\t24\nAeon Flux\tAeon-Flux\t23\nShaun the Sheep\tShaun-the-Sheep\t23\nBig Mouth\tBig-Mouth\t23\nEdgar & Ellen\tEdgar-Ellen\t23\nTwelve Forever\tTwelve-Forever\t23\nDuck Dodgers\tDuck-Dodgers\t22\nStar Darlings\tStar-Darlings\t22\nSpirit Riding Free\tSpirit-Riding-Free\t22\nBerenstain Bears\tBerenstain-Bears\t22\nTrollz\tTrollz\t21\nFuture Is Wild\tFuture-Is-Wild\t21\nHome Movies\tHome-Movies\t21\nHaunted Hotel\tHaunted-Hotel\t21\nFelix the Cat\tFelix-the-Cat\t21\nReplacements\tReplacements\t21\nDinosaucers\tDinosaucers\t21\nDaniel Tiger's Neighborhood\tDaniel-Tiger-s-Neighborhood\t21\nHarvey Birdman: Attorney at Law\tHarvey-Birdman-Attorney-at-Law\t20\nLittle Einsteins\tLittle-Einsteins\t20\nTobot\tTobot\t20\nCentaurworld\tCentaurworld\t20\nChop Socky Chooks\tChop-Socky-Chooks\t20\nSuper Friends\tSuper-Friends\t20\nKid Cosmic\tKid-Cosmic\t20\nWhat If...?\tWhat-If\t20\nTeam Galaxy\tTeam-Galaxy\t19\nClone High\tClone-High\t19\nA Kitty Bobo Show\tA-Kitty-Bobo-Show\t19\nHercules: The Animated Series\tHercules-The-Animated-Series\t19\nHanazuki: Full of Treasures\tHanazuki-Full-of-Treasures\t19\nScissor Seven\tScissor-Seven\t19\nWow! Wow! Wubbzy!\tWow-Wow-Wubbzy\t19\nSpider-Man and His Amazing Friends\tSpider-Man-and-His-Amazing-Friends\t19\nStar Wars Resistance\tStar-Wars-Resistance\t18\nTick\tTick\t18\nCow and Chicken\tCow-and-Chicken\t18\nExtreme Dinosaurs\tExtreme-Dinosaurs\t18\nSnorks\tSnorks\t18\nCount Duckula\tCount-Duckula\t18\nMighty B!\tMighty-B\t17\nDino Squad\tDino-Squad\t17\nWallace & Gromit\tWallace-Gromit\t17\nSummer Camp Island\tSummer-Camp-Island\t17\nBlazing Dragons\tBlazing-Dragons\t17\nDoc McStuffins\tDoc-McStuffins\t17\nHandy Manny\tHandy-Manny\t17\nSalad Fingers\tSalad-Fingers\t16\nCleveland Show\tCleveland-Show\t16\nDogtanian and the Three Muskehound...\tDogtanian-and-the-Three-Muskehounds\t16\nNomad of Nowhere\tNomad-of-Nowhere\t16\nBraveStarr\tBraveStarr\t16\nJungle Cubs\tJungle-Cubs\t16\nClassic Jonny Quest\tClassic-Jonny-Quest\t16\nHulk and the Agents of S.M.A.S.H.\tHulk-and-the-Agents-of-S-M-A-S-H\t15\nRescue Heroes\tRescue-Heroes\t15\nSidekick\tSidekick\t15\nHollow, 2018\tHollow-2018\t15\nMiles from Tomorrowland\tMiles-from-Tomorrowland\t15\nSuper Why\tSuper-Why\t15\nOblongs\tOblongs\t15\nAvengers Assemble\tAvengers-Assemble\t15\nSunny Day\tSunny-Day\t15\nJellystone\tJellystone\t14\nMia and Me\tMia-and-Me\t14\nMighty Magiswords\tMighty-Magiswords\t14\nC.O.P.S.\tC-O-P-S\t14\nTutenstein\tTutenstein\t14\nMuppet Babies\tMuppet-Babies\t14\nSolar Opposites\tSolar-Opposites\t14\nPelswick\tPelswick\t14\n100% Wolf: Legend of the Moonstone\t100-Wolf-Legend-of-the-Moonstone\t13\nMaya and Miguel\tMaya-and-Miguel\t13\nHamster & Gretel\tHamster-Gretel\t13\nSchool for Vampires\tSchool-for-Vampires\t13\nUnderdog\tUnderdog\t13\nCentral Park\tCentral-Park\t13\nTRON: Uprising\tTRON-Uprising\t12\nBreadwinners\tBreadwinners\t12\nStarla and the Jewel Riders\tStarla-and-the-Jewel-Riders\t12\nChallenge of the GoBots\tChallenge-of-the-GoBots\t12\nUgly Americans\tUgly-Americans\t12\nUndergrads\tUndergrads\t12\nMartha Speaks\tMartha-Speaks\t12\nOnce Upon a Forest\tOnce-Upon-a-Forest\t12\nTimothy Goes to School\tTimothy-Goes-to-School\t12\nMaya and the Three\tMaya-and-the-Three\t12\nQuack Pack\tQuack-Pack\t12\nDestripando la Historia\tDestripando-la-Historia\t11\nShimmer and Shine\tShimmer-and-Shine\t11\nPepper Ann\tPepper-Ann\t11\nElinor Wonders Why\tElinor-Wonders-Why\t11\nX's\tX-s\t11\nReady Jet Go!\tReady-Jet-Go\t11\nLearning with Pibby\tLearning-with-Pibby\t11\nBuzz On Maggie\tBuzz-On-Maggie\t11\nLast Kids on Earth\tLast-Kids-on-Earth\t11\nBeverly Hills Teens\tBeverly-Hills-Teens\t10\nLove, Death & Robots\tLove-Death-Robots\t10\nAngelina Ballerina\tAngelina-Ballerina\t10\nCubix: Robots for Everyone\tCubix-Robots-for-Everyone\t10\nRegal Academy\tRegal-Academy\t10\nBots Master\tBots-Master\t10\nThundarr the Barbarian\tThundarr-the-Barbarian\t10\nUpin & Ipin\tUpin-Ipin\t10\nWelcome to the Wayne\tWelcome-to-the-Wayne\t10\nTurbo Teen\tTurbo-Teen\t10\nRobot and Monster\tRobot-and-Monster\t10\nAotu World\tAotu-World\t10\nDragon Flyz\tDragon-Flyz\t9\nFather of the Pride\tFather-of-the-Pride\t9\nMax and Ruby\tMax-and-Ruby\t9\nFritz the Cat\tFritz-the-Cat\t9\nDave the Barbarian\tDave-the-Barbarian\t9\nSuperTed\tSuperTed\t9\nPrep & Landing\tPrep-Landing\t9\nDuncanville\tDuncanville\t9\nJames Bond Jr.\tJames-Bond-Jr\t9\nRimba Racer\tRimba-Racer\t9\nWonder Woman\tWonder-Woman\t9\nMAD\tMAD\t9\nVisionaries: Knights of the Magica...\tVisionaries-Knights-of-the-Magical-Light\t9\nAlfred J. Kwak\tAlfred-J-Kwak\t9\nWickie und die starken Männer\tWickie-und-die-starken-M%C3%A4nner\t9\nRainbow High\tRainbow-High\t8\nO'Grady\tO-Grady\t8\nBunsen Is a Beast\tBunsen-Is-a-Beast\t8\nCenturions\tCenturions\t8\nKimba the White Lion\tKimba-the-White-Lion\t8\nWild Grinders\tWild-Grinders\t8\nQin's Moon\tQin-s-Moon\t8\nTeamo Supremo\tTeamo-Supremo\t8\nHero Factory\tHero-Factory\t8\nCamp Lakebottom\tCamp-Lakebottom\t8\nFrankelda's Book of Spooks\tFrankelda-s-Book-of-Spooks\t8\nTeacher's Pet, 2000\tTeacher-s-Pet-2000\t8\nBrandy & Mr. Whiskers\tBrandy-Mr-Whiskers\t8\nStreet Football\tStreet-Football\t8\nXyber 9\tXyber-9\t8\nThief and The Cobbler\tThief-and-The-Cobbler\t8\nH2O: Mermaid Adventures\tH2O-Mermaid-Adventures\t8\nScaredy Squirrel\tScaredy-Squirrel\t8\nTitan Maximum\tTitan-Maximum\t7\nWork It Out Wombats!\tWork-It-Out-Wombats\t7\nAngela Anaconda\tAngela-Anaconda\t7\nPrimal\tPrimal\t7\nPink Panther\tPink-Panther\t7\nCritic\tCritic\t7\nNight Hood\tNight-Hood\t7\nMetajets\tMetajets\t7\nHigh Guardian Spice\tHigh-Guardian-Spice\t7\nMaxx\tMaxx\t7\nRabbids Invasion\tRabbids-Invasion\t7\nPopples\tPopples\t7\nMighty Mouse\tMighty-Mouse\t7\nGabby's Dollhouse\tGabby-s-Dollhouse\t7\nPrincess Sissi\tPrincess-Sissi\t7\nSpliced\tSpliced\t7\nX-Ray and Vav\tX-Ray-and-Vav\t7\n44 Cats/Gatti\t44-Cats-Gatti\t7\nScream Street\tScream-Street\t7\nMen in Black, The Series\tMen-in-Black-The-Series\t7\nRollBots\tRollBots\t7\nJurassic World: Chaos Theory\tJurassic-World-Chaos-Theory\t7\nMy Life Me\tMy-Life-Me\t7\nSuperKitties\tSuperKitties\t6\nLloyd in Space\tLloyd-in-Space\t6\nProblem Solverz\tProblem-Solverz\t6\nWylde Pak\tWylde-Pak\t6\nHisteria!\tHisteria\t6\nMonsters at Work\tMonsters-at-Work\t6\nFantastic Four\tFantastic-Four\t6\nAllen Gregory\tAllen-Gregory\t6\nPrisoner Zero\tPrisoner-Zero\t6\nPeppa Pig\tPeppa-Pig\t6\nWorld of Quest\tWorld-of-Quest\t6\nCleopatra in Space\tCleopatra-in-Space\t6\nCreature Commandos\tCreature-Commandos\t6\nStretch Armstrong & the Flex Fight...\tStretch-Armstrong-the-Flex-Fighters\t6\nAdit Sopo Jarwo\tAdit-Sopo-Jarwo\t6\nSheriff Callie's Wild West\tSheriff-Callie-s-Wild-West\t6\nMysteries of Alfred Hedgehog\tMysteries-of-Alfred-Hedgehog\t6\nEarthworm Jim\tEarthworm-Jim\t6\nFancy Nancy\tFancy-Nancy\t5\nBlue Eye Samurai\tBlue-Eye-Samurai\t5\nStory Keepers\tStory-Keepers\t5\nNASCAR Racers\tNASCAR-Racers\t5\nGalaxy High School\tGalaxy-High-School\t5\nIt's Pony\tIt-s-Pony\t5\nLittles\tLittles\t5\nHousebroken\tHousebroken\t5\nUBOS/Ultimate Book of Spells\tUBOS-Ultimate-Book-of-Spells\t5\nPerils of Penelope Pitstop\tPerils-of-Penelope-Pitstop\t5\nPlanet Sheen\tPlanet-Sheen\t5\nTofus\tTofus\t5\nInspector\tInspector\t5\nWoody Woodpecker\tWoody-Woodpecker\t5\nLady Lovelylocks and the Pixietail...\tLady-Lovelylocks-and-the-Pixietails\t5\nWonder Pets\tWonder-Pets\t5\nMy Dad the Rock Star\tMy-Dad-the-Rock-Star\t4\nFugget About It\tFugget-About-It\t4\nMio Mao\tMio-Mao\t4\nSushi Pack\tSushi-Pack\t4\nGwain Saga\tGwain-Saga\t4\nMolly of Denail\tMolly-of-Denail\t4\nHidden Side\tHidden-Side\t4\nFred’s Head/Blaise le blasé\tFred-s-Head-Blaise-le-blas%C3%A9\t4\nEon Kid\tEon-Kid\t4\nSuperMansion\tSuperMansion\t4\nHorrible Histories\tHorrible-Histories\t4\nFreefonix\tFreefonix\t4\nDynomutt, Dog Wonder\tDynomutt-Dog-Wonder\t4\nBlood of Zeus\tBlood-of-Zeus\t4\nZip Zip\tZip-Zip\t4\nSmeshariki\tSmeshariki\t4\nSitting Ducks\tSitting-Ducks\t4\nBuddy Thunderstruck\tBuddy-Thunderstruck\t4\nJumanji\tJumanji\t4\nDogs in Space\tDogs-in-Space\t4\nWin or Lose\tWin-or-Lose\t4\nRobotomy\tRobotomy\t4\nConan the Adventurer\tConan-the-Adventurer\t3\nMr. Men Movie\tMr-Men-Movie\t3\nKipper\tKipper\t3\nBrickleberry\tBrickleberry\t3\nSpookiz\tSpookiz\t3\nTurbo Dogs\tTurbo-Dogs\t3\nGood Vibes\tGood-Vibes\t3\nAdventures of Teddy Ruxpin\tAdventures-of-Teddy-Ruxpin\t3\nRoman Holidays\tRoman-Holidays\t3\nCarl2\tCarl2\t3\nHerculoids\tHerculoids\t3\nViva Pinata\tViva-Pinata\t3\nGrizzly Tales For Gruesome Kids\tGrizzly-Tales-For-Gruesome-Kids\t3\nRated A for Awesome\tRated-A-for-Awesome\t3\nAlien Planet\tAlien-Planet\t3\nTake My Muffin\tTake-My-Muffin\t3\nMecard\tMecard\t3\nStripperella\tStripperella\t3\nOut There\tOut-There\t3\nAction League Now!\tAction-League-Now\t3\nMy Pet Monster\tMy-Pet-Monster\t3\nZeke's Pad\tZeke-s-Pad\t3\nOh Yeah! Cartoons\tOh-Yeah-Cartoons\t3\nPororo the Little Penguin\tPororo-the-Little-Penguin\t3\nSuper 4\tSuper-4\t3\nButch Cassidy\tButch-Cassidy\t2\nCoconut Fred's Fruit Salad Island\tCoconut-Fred-s-Fruit-Salad-Island\t2\nArchibald the Koala\tArchibald-the-Koala\t2\nBossy Bear\tBossy-Bear\t2\nSchoolhouse Rock!\tSchoolhouse-Rock\t2\nKong: King of the Apes\tKong-King-of-the-Apes\t2\nF is for Family\tF-is-for-Family\t2\nOliver & Company\tOliver-Company\t2\nGameoverse\tGameoverse\t2\nJentry Chau vs. The Underworld\tJentry-Chau-vs-The-Underworld\t2\nHello Kitty and Friends Supercute ...\tHello-Kitty-and-Friends-Supercute-Adventures\t2\nAuto-B-Good\tAuto-B-Good\t2\nEltingville\tEltingville\t2\nPeep and the Big Wide World\tPeep-and-the-Big-Wide-World\t2\nCramp Twins\tCramp-Twins\t2\nTennessee Tuxedo and His Tales\tTennessee-Tuxedo-and-His-Tales\t2\nTiteuf\tTiteuf\t2\nPecola\tPecola\t2\nHighlander: The Animated Series\tHighlander-The-Animated-Series\t2\nMy Goldfish Is Evil\tMy-Goldfish-Is-Evil\t2\nKing Arthur and the Knights of Jus...\tKing-Arthur-and-the-Knights-of-Justice\t2\nAnnoying Orange\tAnnoying-Orange\t2\nPresident Curtis\tPresident-Curtis\t2\nRubbadubbers\tRubbadubbers\t2\nMighty Nein\tMighty-Nein\t2\nUsavich\tUsavich\t2\nPantheon, 2022\tPantheon-2022\t2\nBunny Maloney\tBunny-Maloney\t2\nLupo the Butcher\tLupo-the-Butcher\t2\nSpace Goofs\tSpace-Goofs\t2\nMike Tyson Mysteries\tMike-Tyson-Mysteries\t2\nGigantosaurus\tGigantosaurus\t2\nCro\tCro\t2\nMiddlemost Post\tMiddlemost-Post\t2\nCode Monkeys\tCode-Monkeys\t2\nNella the Princess Knight\tNella-the-Princess-Knight\t2\nGaslight District\tGaslight-District\t2\nRob the Robot\tRob-the-Robot\t2\nLarva\tLarva\t2\nBobby's World\tBobby-s-World\t2\nTak & the Power of Juju\tTak-the-Power-of-Juju\t2\nKoala Brothers\tKoala-Brothers\t2\nAngelmouse\tAngelmouse\t1\nAstroblast!\tAstroblast\t1\nWhat About Mimi?\tWhat-About-Mimi\t1\nStar Trek: Prodigy\tStar-Trek-Prodigy\t1\nAtomic Puppet\tAtomic-Puppet\t1\nOlivia\tOlivia\t1\nBaskervilles\tBaskervilles\t1\nStargate Infinity\tStargate-Infinity\t1\nHero Elementry\tHero-Elementry\t1\nVixen\tVixen\t1\nWelcome to Doozy\tWelcome-to-Doozy\t1\nP.J. Sparkles\tP-J-Sparkles\t1\nSquirrel Boy\tSquirrel-Boy\t1\nStar Wars: Maul - Shadow Lord\tStar-Wars-Maul-Shadow-Lord\t1\nKaput and Zosky\tKaput-and-Zosky\t1\nRock, Paper, Scissors\tRock-Paper-Scissors\t1\nVictor and Valentino\tVictor-and-Valentino\t1\nInternecion Cube\tInternecion-Cube\t1\n12 oz. Mouse\t12-oz-Mouse\t1\nI Am Weasel\tI-Am-Weasel\t1\nWallykazam\tWallykazam\t1\nDinoCore\tDinoCore\t1\nPeter Pan and the Pirates\tPeter-Pan-and-the-Pirates\t1\nTuca & Bertie\tTuca-Bertie\t1\nBob The Builder\tBob-The-Builder\t1\nPuppy in My Pocket: Adventures in ...\tPuppy-in-My-Pocket-Adventures-in-Pocketville\t1\nLet's Go Luna!\tLet-s-Go-Luna\t1\nDay My Butt Went Psycho!\tDay-My-Butt-Went-Psycho\t1\nMission Hill\tMission-Hill\t1\nGoode Family\tGoode-Family\t1\nSecret World of Benjamin Bear\tSecret-World-of-Benjamin-Bear\t1\nKarma's World\tKarma-s-World\t1\nBrothers Grunt\tBrothers-Grunt\t1\nTrick Moon\tTrick-Moon\t1\nGo, Dog, Go\tGo-Dog-Go\t1\nCostume Quest\tCostume-Quest\t1\nKnights of Guinevere\tKnights-of-Guinevere\t1\nSylvanian Families\tSylvanian-Families\t1\nSpacePOP\tSpacePOP\t1\nTelemonster\tTelemonster\t1\nRose Petal Place\tRose-Petal-Place\t1\nCreature Cases\tCreature-Cases\t1\nBallmastrz 9009\tBallmastrz-9009\t1\nStuGo\tStuGo\t1\nMy Big Big Friend\tMy-Big-Big-Friend\t1\nJungle Bunch: To the Rescue\tJungle-Bunch-To-the-Rescue\t1\nGo! Go! Moba Boy!\tGo-Go-Moba-Boy\t1\nLil' Bush\tLil-Bush\t1\nBibi Blocksberg\tBibi-Blocksberg\t1\nPearlie\tPearlie\t1\nGet Ace\tGet-Ace\t1\nTayo the Little Bus\tTayo-the-Little-Bus\t1\nSit Down, Shut Up\tSit-Down-Shut-Up\t1\nKitti Katz\tKitti-Katz\t1\nHey Duggee\tHey-Duggee\t1\nSali Mali\tSali-Mali\t1\nDooly the Little Dinosaur\tDooly-the-Little-Dinosaur\t1\nAround the World with Willy Fog\tAround-the-World-with-Willy-Fog\t1\nRocket Robin Hood\tRocket-Robin-Hood\t1",
  comic: "Batman\tBatman\t20900\nHomestuck\tHomestuck\t16000\nX-Men\tX-Men\t14100\nSpider-Man\tSpider-Man\t9500\nJustice League\tJustice-League\t7400\nMarvel\tMarvel\t5600\nDC Superheroes\tDC-Superheroes\t4700\nIron Man\tIron-Man\t4200\nAvengers\tAvengers\t2800\nTeen Titans\tTeen-Titans\t1800\nJhonen Vasquez\tJhonen-Vasquez\t1700\nSuperman\tSuperman\t1700\nHellboy\tHellboy\t1400\nPeanuts\tPeanuts\t1100\nUmbrella Academy\tUmbrella-Academy\t1100\nNightwing\tNightwing\t1100\nWatchmen\tWatchmen\t996\nCalvin & Hobbes\tCalvin-Hobbes\t921\nV for Vendetta\tV-for-Vendetta\t793\nSandman\tSandman\t763\nYoung Justice\tYoung-Justice\t723\nDeadpool\tDeadpool\t694\nYoung Avengers\tYoung-Avengers\t686\nSupergirl\tSupergirl\t659\nAdventures of Tintin\tAdventures-of-Tintin\t583\nGarfield\tGarfield\t557\nHanna is not a Boy's Name\tHanna-is-not-a-Boy-s-Name\t487\nLegion of Super Heroes\tLegion-of-Super-Heroes\t463\nFlash\tFlash\t442\nElfQuest\tElfQuest\t423\nTeenage Mutant Ninja Turtles\tTeenage-Mutant-Ninja-Turtles\t407\nKick-Ass\tKick-Ass\t404\nDC Elseworlds\tDC-Elseworlds\t403\nThor\tThor\t391\nCaptain America\tCaptain-America\t390\nLosers\tLosers\t380\nGreen Lantern\tGreen-Lantern\t325\nUltimate Marvel\tUltimate-Marvel\t307\nScott Pilgrim\tScott-Pilgrim\t275\nJohnny the Homicidal Maniac\tJohnny-the-Homicidal-Maniac\t269\nWalking Dead\tWalking-Dead\t266\nRunaways\tRunaways\t226\nIncredible Hulk\tIncredible-Hulk\t220\nWonder Woman\tWonder-Woman\t211\nFantastic Four\tFantastic-Four\t203\nRed Hood and the Outlaws\tRed-Hood-and-the-Outlaws\t198\nGhost Rider\tGhost-Rider\t186\nPunisher\tPunisher\t184\nRobin\tRobin\t158\nOrder of the Stick\tOrder-of-the-Stick\t154\nDaredevil\tDaredevil\t152\nStand Still. Stay Silent\tStand-Still-Stay-Silent\t148\nSin City\tSin-City\t142\nSpawn\tSpawn\t140\nLackadaisy\tLackadaisy\t118\nRomantically Apocalyptic\tRomantically-Apocalyptic\t118\nBittersweet Candy Bowl\tBittersweet-Candy-Bowl\t116\nSuperboy\tSuperboy\t114\nVG Cats\tVG-Cats\t108\nStarfighter\tStarfighter\t107\nTwo Kinds\tTwo-Kinds\t107\nGeneration X\tGeneration-X\t102\nGrim Tales\tGrim-Tales\t101\nCrow\tCrow\t99\nCheck, Please!\tCheck-Please\t97\nAmulet\tAmulet\t96\n300\t300\t94\nAsterix\tAsterix\t94\nGirl Genius\tGirl-Genius\t93\nExcalibur\tExcalibur\t92\nHousepets!\tHousepets\t92\nFables\tFables\t87\nWildstorm Heroes\tWildstorm-Heroes\t82\nAmalgam Comics\tAmalgam-Comics\t79\nVertigo\tVertigo\t78\nBirds Of Prey\tBirds-Of-Prey\t76\nHellblazer\tHellblazer\t73\nStar Wars\tStar-Wars\t71\nAquaman\tAquaman\t69\nA Matter of Life and Death\tA-Matter-of-Life-and-Death\t68\nLeague of Extraordinary Gentlemen\tLeague-of-Extraordinary-Gentlemen\t68\nX-Force\tX-Force\t63\nSatan and Me\tSatan-and-Me\t62\n30 Days of Night\t30-Days-of-Night\t62\nRoman Dirge\tRoman-Dirge\t60\nGreen Arrow\tGreen-Arrow\t60\nGen13\tGen13\t59\nHoneydew Syndrome\tHoneydew-Syndrome\t58\nScandinavia and the World\tScandinavia-and-the-World\t57\nMarvel Zombies\tMarvel-Zombies\t56\nGlass Scientists\tGlass-Scientists\t54\nAva's Demon\tAva-s-Demon\t53\nZoophobia\tZoophobia\t52\nSpirou et Fantasio\tSpirou-et-Fantasio\t47\nLes tuniques bleues\tLes-tuniques-bleues\t44\nI Luv Halloween\tI-Luv-Halloween\t43\nGunnerkrigg Court\tGunnerkrigg-Court\t43\nLes Légendaires\tLes-L%C3%A9gendaires\t41\nBizenghast\tBizenghast\t41\nBeano\tBeano\t40\nNo Rest for the Wicked\tNo-Rest-for-the-Wicked\t40\nMs. Marvel\tMs-Marvel\t39\nJustice Society of America\tJustice-Society-of-America\t39\n99\t99\t39\nCaptain Marvel/Shazam\tCaptain-Marvel-Shazam\t38\nBone\tBone\t38\nProperty of Hate\tProperty-of-Hate\t37\nParanatural\tParanatural\t36\nUncle Scrooge\tUncle-Scrooge\t35\nLore Olympus\tLore-Olympus\t34\nDoom Patrol\tDoom-Patrol\t34\nSpy vs Spy\tSpy-vs-Spy\t34\nWarrior U\tWarrior-U\t32\nTeahouse\tTeahouse\t31\nDreamer\tDreamer\t31\nSaga\tSaga\t31\nDuck Avenger\tDuck-Avenger\t29\nBetter Days\tBetter-Days\t28\nRed Sonja\tRed-Sonja\t27\nA Contract With God\tA-Contract-With-God\t27\nNimona\tNimona\t27\nPower Girl\tPower-Girl\t24\nFoxtrot\tFoxtrot\t24\nMonica Adventures\tMonica-Adventures\t23\nDarkness\tDarkness\t23\nGold Digger\tGold-Digger\t23\nScrambled ~We Are Scrambled!~\tScrambled-We-Are-Scrambled\t23\nBig Nate\tBig-Nate\t23\nAfraid of Monsters\tAfraid-of-Monsters\t22\nLenore the Cute Little Dead Girl\tLenore-the-Cute-Little-Dead-Girl\t22\nInverloch\tInverloch\t22\nPearls Before Swine\tPearls-Before-Swine\t22\nEl Goonish Shive\tEl-Goonish-Shive\t21\nDreamKeepers\tDreamKeepers\t21\nDeathstroke the Terminator\tDeathstroke-the-Terminator\t21\nJourney into Mystery\tJourney-into-Mystery\t20\nAvengers Academy\tAvengers-Academy\t20\nBlue Beetle\tBlue-Beetle\t20\nDilbert\tDilbert\t19\nSlightly Damned\tSlightly-Damned\t19\nGotham City Sirens\tGotham-City-Sirens\t19\nI Love Yoo\tI-Love-Yoo\t18\nTodd Allison and the Petunia Viole...\tTodd-Allison-and-the-Petunia-Violet\t18\nHawkeye\tHawkeye\t18\nNew Warriors\tNew-Warriors\t18\nUsagi Yojimbo\tUsagi-Yojimbo\t17\nDennis the Menace\tDennis-the-Menace\t17\nGrey is...\tGrey-is\t16\nAlan Ford\tAlan-Ford\t15\nErma\tErma\t15\nNamesake\tNamesake\t14\nLooking for Group\tLooking-for-Group\t14\nArchipelago\tArchipelago\t14\nLove is in the Bag\tLove-is-in-the-Bag\t14\nMoon Girl and Devil Dinosaur\tMoon-Girl-and-Devil-Dinosaur\t13\nAmerican Vampire\tAmerican-Vampire\t12\nPhantom\tPhantom\t12\nMasque of the Red Death\tMasque-of-the-Red-Death\t12\nWicked + The Divine\tWicked-The-Divine\t12\nInvisibles\tInvisibles\t12\nMouse Guard\tMouse-Guard\t12\nMisfile\tMisfile\t12\nAnime Club\tAnime-Club\t12\nTurok\tTurok\t12\nSchool Days\tSchool-Days\t11\nPenny Arcade\tPenny-Arcade\t11\nWinters In Lavelle\tWinters-In-Lavelle\t11\n8-Bit Theater\t8-Bit-Theater\t11\nCandelabres\tCandelabres\t11\nSilver Eye\tSilver-Eye\t10\nGrimm Fairy Tales\tGrimm-Fairy-Tales\t10\nHouse of Mystery\tHouse-of-Mystery\t10\nPowers\tPowers\t10\nRoom of Swords\tRoom-of-Swords\t9\nWitchblade\tWitchblade\t9\nZatanna\tZatanna\t9\nNiels\tNiels\t9\nAuthority\tAuthority\t9\nDominic Deegan\tDominic-Deegan\t8\nLucky Luke\tLucky-Luke\t8\nCrimson\tCrimson\t8\nSpirit\tSpirit\t8\nGet Fuzzy\tGet-Fuzzy\t8\nHack/Slash\tHack-Slash\t8\nLuann\tLuann\t7\nWyliman\tWyliman\t7\nNova\tNova\t7\nAnimal Man\tAnimal-Man\t7\nMichel Vaillant\tMichel-Vaillant\t7\nDoc Savage\tDoc-Savage\t7\nHaru-Sari\tHaru-Sari\t7\nQuestionable Content\tQuestionable-Content\t7\nQuestion\tQuestion\t7\nWildstorm Universe\tWildstorm-Universe\t6\nMarvel 1602\tMarvel-1602\t6\nEmpowered\tEmpowered\t6\nVampire Hunter Jude\tVampire-Hunter-Jude\t6\nRed Lantern\tRed-Lantern\t6\nAstounding Wolf-Man\tAstounding-Wolf-Man\t6\nAstro City\tAstro-City\t6\nAll-Star Western\tAll-Star-Western\t6\nMy Dear Cold-Blooded King\tMy-Dear-Cold-Blooded-King\t5\nCrossGen\tCrossGen\t5\nAmazing Screw-on Head\tAmazing-Screw-on-Head\t5\nGarden\tGarden\t5\nSecret Warriors\tSecret-Warriors\t5\nAlex + Ada\tAlex-Ada\t5\nDick Tracy\tDick-Tracy\t5\nUnScience Fiction\tUnScience-Fiction\t5\nXKCD\tXKCD\t5\nLocke & Key\tLocke-Key\t5\nR.U. Screwed\tR-U-Screwed\t4\nAmory Wars\tAmory-Wars\t4\nGeek and Girly\tGeek-and-Girly\t4\nAlbion\tAlbion\t4\nStrangers In Paradise\tStrangers-In-Paradise\t4\nCourtney Crumrin\tCourtney-Crumrin\t4\nMonsterkind\tMonsterkind\t4\nMask\tMask\t4\nTrying Human\tTrying-Human\t4\nFor Better or For Worse\tFor-Better-or-For-Worse\t4\nDan and Mab's Furry Adventures\tDan-and-Mab-s-Furry-Adventures\t4\nMinor Acts of Heroism\tMinor-Acts-of-Heroism\t4\nDripping Mascara\tDripping-Mascara\t4\nTarot: Witch of the Black Rose\tTarot-Witch-of-the-Black-Rose\t4\nAtomic Robo\tAtomic-Robo\t4\nBlue Monday\tBlue-Monday\t4\nNinja High School\tNinja-High-School\t4\nAnya's Ghost\tAnya-s-Ghost\t4\nGo Get a Roomie\tGo-Get-a-Roomie\t4\nNusantaRanger\tNusantaRanger\t4\nJohan et Pirlouit\tJohan-et-Pirlouit\t3\nBroken Plot Device\tBroken-Plot-Device\t3\nGloomverse\tGloomverse\t3\nBad Kids Go To Hell\tBad-Kids-Go-To-Hell\t3\nExiles\tExiles\t3\nHouse of Secrets\tHouse-of-Secrets\t3\nFlash Gordon\tFlash-Gordon\t3\nBend\tBend\t3\nCastle Swimmer\tCastle-Swimmer\t3\nLove and Tentacles\tLove-and-Tentacles\t3\nSenorita Cometa\tSenorita-Cometa\t3\nSraith Pictiúr\tSraith-Picti%C3%BAr\t3\nKnite\tKnite\t3\nLittle Nemo in Slumberland\tLittle-Nemo-in-Slumberland\t3\nKevin and Kell\tKevin-and-Kell\t3\nWorld of Quest\tWorld-of-Quest\t3\nBaby Blues\tBaby-Blues\t3\nNeutro\tNeutro\t3\nSunstone\tSunstone\t3\nCaptain Carrot and His Amazing Zoo...\tCaptain-Carrot-and-His-Amazing-Zoo-Crew\t3\nSpinnerette\tSpinnerette\t3\nCucumber Quest\tCucumber-Quest\t3\nMajor Thunder\tMajor-Thunder\t3\nTank Girl\tTank-Girl\t2\nPoison Elves\tPoison-Elves\t2\nApocalyptic Horseplay\tApocalyptic-Horseplay\t2\nBig Guy and Rusty the Boy Robot\tBig-Guy-and-Rusty-the-Boy-Robot\t2\nSandra and Woo\tSandra-and-Woo\t2\nA Guest in the House\tA-Guest-in-the-House\t2\nChickenhare\tChickenhare\t2\nHand Jumper\tHand-Jumper\t2\nBloom County\tBloom-County\t2\nPogo\tPogo\t2\nLi'l Abner\tLi-l-Abner\t2\nPooch Cafe\tPooch-Cafe\t2\nAbandoned Empress\tAbandoned-Empress\t2\nBuckles\tBuckles\t2\nOdd Girl Out\tOdd-Girl-Out\t2\nPrincess Princess\tPrincess-Princess\t2\nSister Claire\tSister-Claire\t2\nUnOrdinary\tUnOrdinary\t2\nOutsider\tOutsider\t2\nTop Ten\tTop-Ten\t2\nGuardian Ghost\tGuardian-Ghost\t2\nMagience\tMagience\t2\nDoonesbury\tDoonesbury\t2\nEmily the Strange\tEmily-the-Strange\t2\nUber\tUber\t2\nAnimosity\tAnimosity\t2\nSkin Deep\tSkin-Deep\t2\nLife in Hell\tLife-in-Hell\t1\nFu’s Quest for Ramen\tFu-s-Quest-for-Ramen\t1\nCaptain Canuck\tCaptain-Canuck\t1\nElves\tElves\t1\nGlobal Frequency\tGlobal-Frequency\t1\nPrecocious\tPrecocious\t1\nMonica's Gang\tMonica-s-Gang\t1\nShades of Gray\tShades-of-Gray\t1\nTomorrow Stories\tTomorrow-Stories\t1\nProject Superpowers\tProject-Superpowers\t1\nCyanide and Happiness\tCyanide-and-Happiness\t1\nBoxer Hockey\tBoxer-Hockey\t1\nSavage Dragon\tSavage-Dragon\t1\nJudge Dredd\tJudge-Dredd\t1\nValerian and Laureline\tValerian-and-Laureline\t1\nI'm the Grim Reaper\tI-m-the-Grim-Reaper\t1\nLocus\tLocus\t1\nEerie Cuties\tEerie-Cuties\t1\nTwo Rooks\tTwo-Rooks\t1\nPirate Penguin vs Ninja Chicken\tPirate-Penguin-vs-Ninja-Chicken\t1\nCastle Waiting\tCastle-Waiting\t1\nCrossed\tCrossed\t1\nTown of RiverRacks\tTown-of-RiverRacks\t1\nEvus\tEvus\t1\nExtinctioners\tExtinctioners\t1\nFajita\tFajita\t1\nISOLA\tISOLA\t1\nHappily Ever Afterwards\tHappily-Ever-Afterwards\t1\nJump Start\tJump-Start\t1\nGoon\tGoon\t1\nOzy and Millie\tOzy-and-Millie\t1\nI Hate Fairyland\tI-Hate-Fairyland\t1\nMiss Abbott and the Doctor\tMiss-Abbott-and-the-Doctor\t1\nVentura City Drifters\tVentura-City-Drifters\t1\nDiabolik\tDiabolik\t1\nAntihero for Hire\tAntihero-for-Hire\t1\nTo You Who Swallowed a Star\tTo-You-Who-Swallowed-a-Star\t1\nSore Thumbs\tSore-Thumbs\t1\nMaterial Girl\tMaterial-Girl\t1\nInternet Explorer\tInternet-Explorer\t1\nFar Side\tFar-Side\t1\nGod Country\tGod-Country\t1\nKiss Number 8\tKiss-Number-8\t1\nBeyond the Western Deep\tBeyond-the-Western-Deep\t1",
  game: "Pokémon\tPok%C3%A9mon\t108000\nKingdom Hearts\tKingdom-Hearts\t74100\nSonic the Hedgehog\tSonic-the-Hedgehog\t44300\nFinal Fantasy VII\tFinal-Fantasy-VII\t40900\nLegend of Zelda\tLegend-of-Zelda\t33600\nDragon Age\tDragon-Age\t21500\nMass Effect\tMass-Effect\t20500\nFire Emblem\tFire-Emblem\t20100\nResident Evil\tResident-Evil\t13700\nSuper Smash Brothers\tSuper-Smash-Brothers\t13300\nFinal Fantasy VIII\tFinal-Fantasy-VIII\t12700\nElder Scrolls series\tElder-Scrolls-series\t12600\nMario\tMario\t12200\nUndertale\tUndertale\t10000\nPersona Series\tPersona-Series\t9900\nHalo\tHalo\t9600\nHarvest Moon\tHarvest-Moon\t9300\nAce Attorney series\tAce-Attorney-series\t9200\nFive Nights at Freddy's\tFive-Nights-at-Freddy-s\t8700\nFallout\tFallout\t8700\nAssassin's Creed\tAssassin-s-Creed\t8000\nWarcraft\tWarcraft\t7600\nMinecraft\tMinecraft\t7500\nLeague of Legends\tLeague-of-Legends\t7300\nMega Man\tMega-Man\t7200\nWarhammer\tWarhammer\t6600\nStar Wars\tStar-Wars\t6400\nDevil May Cry\tDevil-May-Cry\t6200\nTales of Symphonia\tTales-of-Symphonia\t6200\nFinal Fantasy X\tFinal-Fantasy-X\t5600\nDanganronpa\tDanganronpa\t5400\nOverwatch\tOverwatch\t3900\nTekken\tTekken\t3800\nStar Fox\tStar-Fox\t3700\nGenshin Impact\tGenshin-Impact\t3700\nFinal Fantasy XIII\tFinal-Fantasy-XIII\t3600\nFinal Fantasy I-VI\tFinal-Fantasy-I-VI\t3500\nFinal Fantasy X-2\tFinal-Fantasy-X-2\t3500\nTeam Fortress 2\tTeam-Fortress-2\t3500\nLeft 4 Dead\tLeft-4-Dead\t3400\nSpyro the Dragon\tSpyro-the-Dragon\t3400\nTouhou Project\tTouhou-Project\t3300\nFinal Fantasy IX\tFinal-Fantasy-IX\t3200\nMortal Kombat\tMortal-Kombat\t3200\nSilent Hill\tSilent-Hill\t3100\nPortal\tPortal\t3000\nDungeons and Dragons\tDungeons-and-Dragons\t3000\nGolden Sun\tGolden-Sun\t2900\nLife is Strange\tLife-is-Strange\t2900\nCall of Duty\tCall-of-Duty\t2900\nJak and Daxter\tJak-and-Daxter\t2700\nKirby\tKirby\t2600\nFinal Fantasy XII\tFinal-Fantasy-XII\t2600\nMetal Gear\tMetal-Gear\t2500\nDynasty Warriors\tDynasty-Warriors\t2500\nElsword\tElsword\t2500\nProfessor Layton\tProfessor-Layton\t2400\nFinal Fantasy XV\tFinal-Fantasy-XV\t2400\nMy Candy Love\tMy-Candy-Love\t2400\nKing of Fighters\tKing-of-Fighters\t2100\nStarCraft\tStarCraft\t2000\nGrand Theft Auto\tGrand-Theft-Auto\t2000\nDestiny\tDestiny\t2000\nWorld Ends With You\tWorld-Ends-With-You\t1900\nTales of the Abyss\tTales-of-the-Abyss\t1900\nBioShock\tBioShock\t1900\nSuikoden\tSuikoden\t1800\nTomb Raider\tTomb-Raider\t1800\nWalking Dead\tWalking-Dead\t1800\nMegami Tensei\tMegami-Tensei\t1800\nSly Cooper\tSly-Cooper\t1800\nHyperdimension Neptunia\tHyperdimension-Neptunia\t1700\nSoul Calibur\tSoul-Calibur\t1700\nJoker/Clover/Heart no Kuni no Alic...\tJoker-Clover-Heart-no-Kuni-no-Alice\t1700\nStar Ocean\tStar-Ocean\t1700\nAnimal Crossing\tAnimal-Crossing\t1600\nMystic Messenger\tMystic-Messenger\t1600\nLast of Us\tLast-of-Us\t1600\nHigurashi/Umineko series\tHigurashi-Umineko-series\t1600\nInazuma Eleven\tInazuma-Eleven\t1600\nCastlevania\tCastlevania\t1600\nNeopets\tNeopets\t1600\nStreet Fighter\tStreet-Fighter\t1500\nFable\tFable\t1500\nEarthbound\tEarthbound\t1500\nMetroid\tMetroid\t1500\nSplatoon\tSplatoon\t1400\nBorderlands\tBorderlands\t1400\nTales of Vesperia\tTales-of-Vesperia\t1400\nBionicle\tBionicle\t1400\nRatchet and Clank\tRatchet-and-Clank\t1400\nDetroit: Become Human\tDetroit-Become-Human\t1400\nHalf-Life\tHalf-Life\t1400\nAzur Lane\tAzur-Lane\t1400\nRagnarok Online\tRagnarok-Online\t1300\nBaldur's Gate\tBaldur-s-Gate\t1300\nMaple Story\tMaple-Story\t1300\nDark Souls\tDark-Souls\t1300\nDead or Alive\tDead-or-Alive\t1300\nLegacy of Kain\tLegacy-of-Kain\t1100\nDissidia: Final Fantasy\tDissidia-Final-Fantasy\t1100\nWorld of Darkness series\tWorld-of-Darkness-series\t1100\nBlazBlue\tBlazBlue\t1100\nSlender\tSlender\t1100\nIb\tIb\t1000\nDoki Doki Literature Club\tDoki-Doki-Literature-Club\t1000\nDiablo\tDiablo\t995\nCorpse Party\tCorpse-Party\t991\nBully\tBully\t968\nRune Factory: A Fantasy Harvest Mo...\tRune-Factory-A-Fantasy-Harvest-Moon\t937\nMonster Hunter\tMonster-Hunter\t929\nWitcher\tWitcher\t927\nFinal Fantasy XIV\tFinal-Fantasy-XIV\t923\nMagic: The Gathering\tMagic-The-Gathering\t914\nRed Dead Redemption\tRed-Dead-Redemption\t911\nRuneScape\tRuneScape\t907\nGears of War\tGears-of-War\t903\nKid Icarus\tKid-Icarus\t890\nChrono Trigger\tChrono-Trigger\t885\nXenosaga\tXenosaga\t881\nKantai Collection\tKantai-Collection\t878\nLegend of Dragoon\tLegend-of-Dragoon\t868\nCrash Bandicoot\tCrash-Bandicoot\t855\nAce Combat\tAce-Combat\t854\nSaints Row\tSaints-Row\t828\nTouken Ranbu\tTouken-Ranbu\t825\nUncharted series\tUncharted-series\t805\nDRAMAtical Murder\tDRAMAtical-Murder\t797\nBatman: Arkham series\tBatman-Arkham-series\t788\nSims\tSims\t780\nDoom\tDoom\t776\nStardew Valley\tStardew-Valley\t766\nBendy and the Ink Machine\tBendy-and-the-Ink-Machine\t758\nFinal Fantasy XIII-2\tFinal-Fantasy-XIII-2\t729\nDisgaea\tDisgaea\t727\nNeverwinter Nights\tNeverwinter-Nights\t724\nAmerican McGee's Alice\tAmerican-McGee-s-Alice\t721\nOkami\tOkami\t713\nTrauma Center\tTrauma-Center\t710\nGrand Chase\tGrand-Chase\t697\nUntil Dawn\tUntil-Dawn\t671\nCommand & Conquer\tCommand-Conquer\t666\nChoices\tChoices\t661\nFatal Frame\tFatal-Frame\t661\nBanjo-Kazooie\tBanjo-Kazooie\t655\nSkylanders\tSkylanders\t650\nPsychonauts\tPsychonauts\t650\nX-Com\tX-Com\t647\nChrono Cross\tChrono-Cross\t646\nPhantasy Star\tPhantasy-Star\t640\nFinal Fantasy Versus XIII\tFinal-Fantasy-Versus-XIII\t624\nFar Cry\tFar-Cry\t622\nMechwarrior/Battletech\tMechwarrior-Battletech\t621\nGuilty Gear\tGuilty-Gear\t611\nDance Central\tDance-Central\t600\nArknights\tArknights\t588\nMinecraft: Story Mode\tMinecraft-Story-Mode\t557\nCause of Death\tCause-of-Death\t543\nWizard101\tWizard101\t542\nDishonored\tDishonored\t539\nWarframe\tWarframe\t538\ninFAMOUS\tinFAMOUS\t537\nRoblox\tRoblox\t533\nFinal Fantasy: Tactics\tFinal-Fantasy-Tactics\t527\nLegend of Heroes\tLegend-of-Heroes\t517\nPrototype\tPrototype\t510\nRainbow Six series\tRainbow-Six-series\t508\nGuild Wars\tGuild-Wars\t506\nVampire: The Masquerade\tVampire-The-Masquerade\t496\nDragon Quest Series\tDragon-Quest-Series\t495\nSamurai Warriors\tSamurai-Warriors\t492\nWild Arms\tWild-Arms\t489\nNiGHTS\tNiGHTS\t473\nNier\tNier\t468\nGod of War\tGod-of-War\t462\nBreath of Fire\tBreath-of-Fire\t461\nDeltarune\tDeltarune\t456\nTales of Xillia\tTales-of-Xillia\t454\nAmnesia: The Dark Descent\tAmnesia-The-Dark-Descent\t446\nXenoblade Chronicles\tXenoblade-Chronicles\t443\nYandere Simulator\tYandere-Simulator\t439\nCyberpunk 2077\tCyberpunk-2077\t433\nDead Space\tDead-Space\t430\nFinal Fantasy XI\tFinal-Fantasy-XI\t427\nFate/Grand Order\tFate-Grand-Order\t422\nMana series\tMana-series\t418\nFinal Fantasy: Crystal Chronicles\tFinal-Fantasy-Crystal-Chronicles\t417\nFusion Fall\tFusion-Fall\t408\nPikmin\tPikmin\t407\nArmored Core\tArmored-Core\t402\nSenran Kagura\tSenran-Kagura\t402\nClub Penguin\tClub-Penguin\t398\nMonster Rancher series\tMonster-Rancher-series\t396\nBloody Roar\tBloody-Roar\t389\nBaten Kaitos\tBaten-Kaitos\t384\nDonkey Kong Country\tDonkey-Kong-Country\t382\nPoppy Playtime\tPoppy-Playtime\t380\nXenogears\tXenogears\t377\nHonkai: Star Rail\tHonkai-Star-Rail\t376\nKatawa Shoujo\tKatawa-Shoujo\t375\nBloodborne\tBloodborne\t375\nSono Hanabira ni Kuchizuke wo\tSono-Hanabira-ni-Kuchizuke-wo\t373\nToontown\tToontown\t360\nDisney: Twisted Wonderland\tDisney-Twisted-Wonderland\t359\nSkies of Arcadia\tSkies-of-Arcadia\t358\nHogwarts Legacy\tHogwarts-Legacy\t356\nJet Grind Radio\tJet-Grind-Radio\t354\nDead by Daylight\tDead-by-Daylight\t352\nMyst/Riven\tMyst-Riven\t347\nBravely Default\tBravely-Default\t337\nDark Cloud\tDark-Cloud\t336\nAdvance Wars\tAdvance-Wars\t333\nDarksiders\tDarksiders\t331\nDon't Starve\tDon-t-Starve\t321\nValkyria Chronicles\tValkyria-Chronicles\t321\nShadow Hearts\tShadow-Hearts\t317\nStar Trek Online\tStar-Trek-Online\t316\nHonkai Impact 3rd\tHonkai-Impact-3rd\t314\nTales of Zestiria\tTales-of-Zestiria\t311\nSSX Tricky\tSSX-Tricky\t311\nCuphead\tCuphead\t311\nYo-Kai Watch\tYo-Kai-Watch\t308\nEverQuest\tEverQuest\t306\nGirls' Frontline\tGirls-Frontline\t303\nTerraria\tTerraria\t301\nPrince of Persia\tPrince-of-Persia\t300\nOutlast\tOutlast\t295\nFinal Fantasy: Tactics Advance\tFinal-Fantasy-Tactics-Advance\t294\nTales of Graces\tTales-of-Graces\t292\nXenoblade Chronicles 2\tXenoblade-Chronicles-2\t291\nXenoblade Chronicles X\tXenoblade-Chronicles-X\t289\nHitman\tHitman\t282\nOctopath Traveler\tOctopath-Traveler\t280\nEvil Within\tEvil-Within\t279\nMobile Legends: Bang bang\tMobile-Legends-Bang-bang\t279\nHollow Knight\tHollow-Knight\t275\nTitanfall\tTitanfall\t270\nPlants vs. Zombies\tPlants-vs-Zombies\t269\nGods Eater Burst\tGods-Eater-Burst\t267\nShadowrun\tShadowrun\t266\nFinal Fantasy Type-0\tFinal-Fantasy-Type-0\t265\nGaia Online\tGaia-Online\t263\nDeus Ex\tDeus-Ex\t262\nNancy Drew series\tNancy-Drew-series\t258\nAdventure Quest\tAdventure-Quest\t254\nHeavy Rain\tHeavy-Rain\t249\nValkyrie Profile\tValkyrie-Profile\t247\nDragonFable\tDragonFable\t247\nRayman\tRayman\t245\nLunar series\tLunar-series\t244\nTales of Legendia\tTales-of-Legendia\t244\nCity of Heroes\tCity-of-Heroes\t231\nLuigi's Mansion\tLuigi-s-Mansion\t228\nAngry Birds\tAngry-Birds\t224\nFossil Fighters\tFossil-Fighters\t224\nF.E.A.R.\tF-E-A-R\t223\nPuyo Puyo\tPuyo-Puyo\t223\nBe My Princess\tBe-My-Princess\t220\nDrakengard\tDrakengard\t220\nShadow of the Colossus\tShadow-of-the-Colossus\t218\nShall We Date series\tShall-We-Date-series\t217\nDota 2\tDota-2\t215\nElden Ring\tElden-Ring\t212\nZenless Zone Zero\tZenless-Zone-Zero\t209\nOFF\tOFF\t208\nBrave Frontier\tBrave-Frontier\t208\nSkullgirls\tSkullgirls\t207\nLightning Returns: Final Fantasy X...\tLightning-Returns-Final-Fantasy-XIII\t206\nEternal Sonata\tEternal-Sonata\t206\nDance Dance Revolution\tDance-Dance-Revolution\t206\nAveyond\tAveyond\t205\nBlue Dragon\tBlue-Dragon\t204\nEldarya\tEldarya\t203\nIdolmaster\tIdolmaster\t200\nHuniePop\tHuniePop\t199\nBlue Archive\tBlue-Archive\t198\nBayonetta\tBayonetta\t194\nWolf Among Us\tWolf-Among-Us\t193\nParasite Eve\tParasite-Eve\t190\nZero Escape series\tZero-Escape-series\t187\nKissed by the Baddest Bidder\tKissed-by-the-Baddest-Bidder\t186\nKlonoa\tKlonoa\t184\nDead Rising\tDead-Rising\t183\nEtrian Odyssey\tEtrian-Odyssey\t182\nArcana: A Mystic Romance\tArcana-A-Mystic-Romance\t181\nBungou to Alchemist\tBungou-to-Alchemist\t181\nBattlefield\tBattlefield\t180\nTo the Moon\tTo-the-Moon\t180\nMana Khemia: Alchemists of Al-Revi...\tMana-Khemia-Alchemists-of-Al-Revis\t179\nBomberman\tBomberman\t178\nOverlord\tOverlord\t177\nConker's Bad Fur Day\tConker-s-Bad-Fur-Day\t175\nAngels of Death\tAngels-of-Death\t173\nWario Ware Inc.\tWario-Ware-Inc\t172\nDiabolik Lovers : Haunted Dark Bri...\tDiabolik-Lovers-Haunted-Dark-Bridal\t171\nGhost Trick: Phantom Detective\tGhost-Trick-Phantom-Detective\t170\nHorizon Zero Dawn\tHorizon-Zero-Dawn\t170\nInjustice\tInjustice\t169\nWatch Dogs\tWatch-Dogs\t169\nMabinogi\tMabinogi\t169\nJade Empire\tJade-Empire\t166\nFor Honor\tFor-Honor\t166\nFreedom Planet\tFreedom-Planet\t163\nAmong Us\tAmong-Us\t163\nMonster Girl Quest\tMonster-Girl-Quest\t162\nApex Legends\tApex-Legends\t159\nLast Story\tLast-Story\t159\nA Hat in Time\tA-Hat-in-Time\t159\nLittle Nightmares\tLittle-Nightmares\t158\nS.T.A.L.K.E.R.\tS-T-A-L-K-E-R\t156\nThief\tThief\t155\nThreads of Fate\tThreads-of-Fate\t155\nTales of Destiny\tTales-of-Destiny\t154\nFortnite\tFortnite\t153\nPong\tPong\t153\nCave Story\tCave-Story\t152\nNight in the Woods\tNight-in-the-Woods\t151\nMetro 2033\tMetro-2033\t151\nYume Nikki\tYume-Nikki\t150\nFragile Dreams\tFragile-Dreams\t148\n.flow\tflow\t147\nRiviera\tRiviera\t147\nMirror's Edge\tMirror-s-Edge\t144\nShantae\tShantae\t143\nTwisted Metal\tTwisted-Metal\t142\nTales of Berseria\tTales-of-Berseria\t141\nTetris\tTetris\t141\nOMORI\tOMORI\t141\nShining Force\tShining-Force\t141\nVoltage Dating Sims\tVoltage-Dating-Sims\t140\nCookie Run\tCookie-Run\t140\nTenchu\tTenchu\t140\nTales of Phantasia\tTales-of-Phantasia\t140\nWarriors Orochi\tWarriors-Orochi\t138\nMad Father\tMad-Father\t137\nMax Payne\tMax-Payne\t137\nMarvel vs Capcom\tMarvel-vs-Capcom\t137\nDragon's Dogma\tDragon-s-Dogma\t137\nCivilization Series\tCivilization-Series\t136\nRadiata Stories\tRadiata-Stories\t136\nPirate101\tPirate101\t135\nLego\tLego\t133\nNeed for Speed series\tNeed-for-Speed-series\t132\nWitch's House\tWitch-s-House\t131\nOdin Sphere\tOdin-Sphere\t131\nEnsemble Stars\tEnsemble-Stars\t130\nHatoful Boyfriend\tHatoful-Boyfriend\t130\nD4DJ\tD4DJ\t129\nOkage\tOkage\t127\nYakuza\tYakuza\t125\nAcquittal: Induction\tAcquittal-Induction\t124\nNi No Kuni\tNi-No-Kuni\t123\nVindictus\tVindictus\t121\nSplinter Cell\tSplinter-Cell\t120\nGray Garden\tGray-Garden\t120\nSpider-Man, PS4\tSpider-Man-PS4\t120\nARK: Survival Evolved\tARK-Survival-Evolved\t119\nMuv-Luv\tMuv-Luv\t119\nTokimeki Memorial\tTokimeki-Memorial\t119\nTotal War series\tTotal-War-series\t119\nEpic Mickey\tEpic-Mickey\t118\nYggdra Union\tYggdra-Union\t117\nLast Remnant\tLast-Remnant\t117\nHaunting Ground\tHaunting-Ground\t116\nDarkest Dungeon\tDarkest-Dungeon\t116\nSnowboard Kids\tSnowboard-Kids\t116\nClock Tower\tClock-Tower\t116\nParappa the Rapper\tParappa-the-Rapper\t116\nSEGA Superstars\tSEGA-Superstars\t115\nAion\tAion\t115\nPerfect Dark\tPerfect-Dark\t115\nGrandia\tGrandia\t114\nUnreal Tournament\tUnreal-Tournament\t114\nNo More Heroes\tNo-More-Heroes\t114\nHomeworld\tHomeworld\t113\nDrawn to Life\tDrawn-to-Life\t113\nDragon Nest\tDragon-Nest\t112\nPunch-Out!!\tPunch-Out\t111\nMedal of Honor\tMedal-of-Honor\t111\nHeroes of the Storm\tHeroes-of-the-Storm\t111\nFriday Night Funkin’\tFriday-Night-Funkin\t111\nKillzone\tKillzone\t111\nHenry Stickmin Collection\tHenry-Stickmin-Collection\t110\nVagrant Story\tVagrant-Story\t110\nOddworld\tOddworld\t107\nIdentity V\tIdentity-V\t106\nLux-Pain\tLux-Pain\t105\nSuper Robot Wars\tSuper-Robot-Wars\t104\nSummon Night\tSummon-Night\t102\nMinesweeper\tMinesweeper\t101\nAlan Wake\tAlan-Wake\t101\nSaGa Frontier\tSaGa-Frontier\t100\nArmy of Two\tArmy-of-Two\t100\nHades\tHades\t100\nClue\tClue\t100\nPayday: The Heist\tPayday-The-Heist\t100\nSmite\tSmite\t99\nMonkey Island\tMonkey-Island\t98\nSpore\tSpore\t97\nApe Escape\tApe-Escape\t97\nEVE Online\tEVE-Online\t97\nYogventures!\tYogventures\t97\nPirates in Love\tPirates-in-Love\t96\nIkemen series\tIkemen-series\t96\nBeyond: Two Souls\tBeyond-Two-Souls\t95\nBinding of Isaac\tBinding-of-Isaac\t94\nWorld of Tanks\tWorld-of-Tanks\t94\nPlayStation All-Stars Battle Royal...\tPlayStation-All-Stars-Battle-Royale\t94\nWhite Knight Chronicles\tWhite-Knight-Chronicles\t94\nStarry Sky\tStarry-Sky\t94\nTokimeki Memorial Girl's Side\tTokimeki-Memorial-Girl-s-Side\t93\nPac-Man\tPac-Man\t92\nRhythm Thief\tRhythm-Thief\t91\nWadanohara and the Great Blue Sea\tWadanohara-and-the-Great-Blue-Sea\t90\nF-Zero\tF-Zero\t90\nFinal Fantasy XVI\tFinal-Fantasy-XVI\t90\nFatal Fury\tFatal-Fury\t90\nAdventureQuest Worlds\tAdventureQuest-Worlds\t89\nRule of Rose\tRule-of-Rose\t89\nHotel Dusk: Room 215\tHotel-Dusk-Room-215\t89\nStanley Parable\tStanley-Parable\t88\nL.A. Noire\tL-A-Noire\t88\nDying Light\tDying-Light\t87\nNicktoons Unite!\tNicktoons-Unite\t87\nRival Schools\tRival-Schools\t86\nCoffin of Andy and Leyley\tCoffin-of-Andy-and-Leyley\t85\nGoddess of Victory: Nikke\tGoddess-of-Victory-Nikke\t84\nTales of the World: Radiant Mythol...\tTales-of-the-World-Radiant-Mythology\t84\nBust A Move/Groove\tBust-A-Move-Groove\t84\nJedi Knight\tJedi-Knight\t84\n100% Orange Juice\t100-Orange-Juice\t83\nViva Piñata\tViva-Pi%C3%B1ata\t83\nZombies, Run!\tZombies-Run\t83\nBouncer\tBouncer\t82\nBrawl Stars\tBrawl-Stars\t82\nLove Sick\tLove-Sick\t80\nBoktai\tBoktai\t80\nAlpha Centauri\tAlpha-Centauri\t80\nLegend of Legaia\tLegend-of-Legaia\t80\nMount&Blade\tMount-Blade\t79\nAtelier series\tAtelier-series\t79\nRifts\tRifts\t78\nArc The Lad\tArc-The-Lad\t77\nLost Odyssey\tLost-Odyssey\t77\nAvalon Code\tAvalon-Code\t77\nIco\tIco\t77\nTimecrest\tTimecrest\t76\nSam & Max\tSam-Max\t76\nEpic Battle Fantasy\tEpic-Battle-Fantasy\t76\nDispatch\tDispatch\t76\nFTL\tFTL\t76\nMr. Love series\tMr-Love-series\t75\nAzure Striker Gunvolt\tAzure-Striker-Gunvolt\t75\nYandere\tYandere\t74\nHatsune Miku: Colorful Stage!\tHatsune-Miku-Colorful-Stage\t73\nHearts of Iron\tHearts-of-Iron\t73\nStellaris\tStellaris\t73\nAyakashi: Ghost Guild\tAyakashi-Ghost-Guild\t72\nGranblue Fantasy\tGranblue-Fantasy\t72\nGrimGrimoire\tGrimGrimoire\t72\nSubNautica\tSubNautica\t72\nFinal Fantasy Tactics A2: Grimoire...\tFinal-Fantasy-Tactics-A2-Grimoire-of-the-Rift\t72\nOri and the Blind Forest\tOri-and-the-Blind-Forest\t72\nDivision\tDivision\t72\nEl Shaddai: Ascension of the Metat...\tEl-Shaddai-Ascension-of-the-Metatron\t72\nGrim Fandango\tGrim-Fandango\t71\nPathfinder RPG\tPathfinder-RPG\t71\nSally Face\tSally-Face\t71\nWolfQuest\tWolfQuest\t71\nIce Climber\tIce-Climber\t70\nMagical Diary\tMagical-Diary\t70\nHotline Miami\tHotline-Miami\t69\nStarbound\tStarbound\t69\nBlack and White\tBlack-and-White\t69\nGarten of Banban\tGarten-of-Banban\t68\nLittle Busters\tLittle-Busters\t67\nGalerians\tGalerians\t67\nDC Universe Online\tDC-Universe-Online\t66\nQuake\tQuake\t65\nARMS\tARMS\t64\nSpectrobes\tSpectrobes\t63\nBrütal Legend\tBr%C3%BCtal-Legend\t63\nJourney\tJourney\t62\nDayZ\tDayZ\t62\nSoul Nomad & the World Eaters\tSoul-Nomad-the-World-Eaters\t62\nUltima\tUltima\t62\nDino Crisis\tDino-Crisis\t62\nCatherine\tCatherine\t61\nSecret World\tSecret-World\t61\nPlanetSide\tPlanetSide\t61\nResistance: Fall of Man\tResistance-Fall-of-Man\t61\nMetal Slug\tMetal-Slug\t60\nXenoblade Chronicles 3\tXenoblade-Chronicles-3\t60\nWebkinz\tWebkinz\t58\nEcco the Dolphin\tEcco-the-Dolphin\t58\nMafia\tMafia\t58\nFantasy Life\tFantasy-Life\t58\nLove Island The Game\tLove-Island-The-Game\t57\nMiddle-earth\tMiddle-earth\t57\nLufia\tLufia\t57\nEternal Darkness\tEternal-Darkness\t57\nRecord of Agarest War\tRecord-of-Agarest-War\t57\nKatamari Damacy\tKatamari-Damacy\t57\nAura Kingdom\tAura-Kingdom\t57\nZone of The Enders\tZone-of-The-Enders\t57\nCreatures\tCreatures\t56\nHigh School Story\tHigh-School-Story\t56\nPillars of Eternity\tPillars-of-Eternity\t56\nHollywood U\tHollywood-U\t56\nJet Force Gemini\tJet-Force-Gemini\t56\nDungeon Keeper\tDungeon-Keeper\t56\nGuitar Hero\tGuitar-Hero\t56\nMy Forged Wedding\tMy-Forged-Wedding\t55\nPrincess Debut\tPrincess-Debut\t55\nMySims\tMySims\t55\nRumble Roses\tRumble-Roses\t55\nMarathon\tMarathon\t54\nAr tonelico series\tAr-tonelico-series\t54\nResonance of Fate\tResonance-of-Fate\t54\nPaladins\tPaladins\t53\nDream Daddy: A Dad Dating Simulato...\tDream-Daddy-A-Dad-Dating-Simulator\t53\nDead Island\tDead-Island\t53\nBen Drowned\tBen-Drowned\t53\nOneShot\tOneShot\t53\nLost Saga\tLost-Saga\t53\nDemon's Souls\tDemon-s-Souls\t52\nClash of Clans\tClash-of-Clans\t52\nProject Wingman\tProject-Wingman\t52\nFreeSpace\tFreeSpace\t52\nTime Crisis series\tTime-Crisis-series\t52\nLove Letter From Thief X\tLove-Letter-From-Thief-X\t51\nMoe! Ninja Girls\tMoe-Ninja-Girls\t51\nMagical Starsign\tMagical-Starsign\t51\nCode Realize: Guardian of Rebirth\tCode-Realize-Guardian-of-Rebirth\t51\nHelltaker\tHelltaker\t51\nKiller Instinct\tKiller-Instinct\t51\nLord of the Rings Online\tLord-of-the-Rings-Online\t50\nUnderworld Capital Incident\tUnderworld-Capital-Incident\t50\nLove and Deepspace\tLove-and-Deepspace\t50\nCriminal Case\tCriminal-Case\t50\nGhost Recon series\tGhost-Recon-series\t49\nKichiku Megane\tKichiku-Megane\t49\nOnmyoji\tOnmyoji\t49\nBastion\tBastion\t49\nDust: An Elysian Tail\tDust-An-Elysian-Tail\t49\nKingdoms of Amalur\tKingdoms-of-Amalur\t48\nWolfenstein series\tWolfenstein-series\t48\nLuminous Arc\tLuminous-Arc\t48\nOxenfree\tOxenfree\t48\nTriangle Strategy\tTriangle-Strategy\t47\nInfinite Undiscovery\tInfinite-Undiscovery\t47\nShovel Knight\tShovel-Knight\t47\nClair Obscur: Expedition 33\tClair-Obscur-Expedition-33\t47\nFlight Rising\tFlight-Rising\t47\nMy Time at Portia\tMy-Time-at-Portia\t46\nPerfect World\tPerfect-World\t46\nShenmue\tShenmue\t46\nBeyond Good & Evil\tBeyond-Good-Evil\t46\nElite Beat Agents\tElite-Beat-Agents\t46\nDungeon Fighter Online\tDungeon-Fighter-Online\t45\nWing Commander\tWing-Commander\t45\nMagna Carta\tMagna-Carta\t45\nKiss x Kiss: Seirei Gakuen\tKiss-x-Kiss-Seirei-Gakuen\t44\nHarry Potter: Hogwarts Mystery\tHarry-Potter-Hogwarts-Mystery\t44\nGod Eater\tGod-Eater\t44\nControl\tControl\t44\nA3!\tA3\t44\nCult of the Lamb\tCult-of-the-Lamb\t43\nHelldivers\tHelldivers\t43\nHeroes of Might and Magic\tHeroes-of-Might-and-Magic\t43\nDark Parables\tDark-Parables\t42\nLongest Journey\tLongest-Journey\t42\nFreelancer\tFreelancer\t42\nTransformice\tTransformice\t42\nTown of Salem\tTown-of-Salem\t41\nTomodachi Life\tTomodachi-Life\t41\nMiitopia\tMiitopia\t41\nSolatorobo: Red The Hunter\tSolatorobo-Red-The-Hunter\t41\nLegend of the Five Rings\tLegend-of-the-Five-Rings\t41\nMogeko Castle\tMogeko-Castle\t41\nTotal Annihilation\tTotal-Annihilation\t41\nLobotomy Corporation\tLobotomy-Corporation\t41\nCode Vein\tCode-Vein\t41\nStreets of Rage\tStreets-of-Rage\t40\nMy Sweet Bodyguard\tMy-Sweet-Bodyguard\t40\nGravity Rush\tGravity-Rush\t40\nAir\tAir\t40\nProject DIVA\tProject-DIVA\t40\nKing's Quest\tKing-s-Quest\t40\n10 Days With My Devil\t10-Days-With-My-Devil\t40\nArmy Men\tArmy-Men\t40\nBlazBlue: Cross Tag Battle\tBlazBlue-Cross-Tag-Battle\t40\nAlien: Isolation\tAlien-Isolation\t40\nAsura's Wrath\tAsura-s-Wrath\t40\nHorizon Forbidden West\tHorizon-Forbidden-West\t39\nStyle Savvy\tStyle-Savvy\t39\nSoul Blazer Series\tSoul-Blazer-Series\t39\nForest of Drizzling Rain\tForest-of-Drizzling-Rain\t39\nDark Pictures Anthology\tDark-Pictures-Anthology\t39\nA Witch's Tale\tA-Witch-s-Tale\t39\nCounter-Strike\tCounter-Strike\t39\nTransistor\tTransistor\t39\nCrysis\tCrysis\t38\nQuest For Glory\tQuest-For-Glory\t38\nLittleBIGPlanet\tLittleBIGPlanet\t38\nCinderella Phenomenon\tCinderella-Phenomenon\t38\nYs series\tYs-series\t37\nMidnight Cinderella\tMidnight-Cinderella\t37\nHouse of the Dead/Zombie Revenge\tHouse-of-the-Dead-Zombie-Revenge\t37\nMercenaries\tMercenaries\t37\nShadow of Destiny\tShadow-of-Destiny\t37\nSekiro: Shadows Die Twice\tSekiro-Shadows-Die-Twice\t37\nDandy's World\tDandy-s-World\t36\nEnslaved: Odyssey to the West\tEnslaved-Odyssey-to-the-West\t36\nCrusader Kings\tCrusader-Kings\t36\nDeemo\tDeemo\t36\nProfessor Layton vs. Phoenix Wrigh...\tProfessor-Layton-vs-Phoenix-Wright-Ace-Attorney\t36\nLollipop Chainsaw\tLollipop-Chainsaw\t36\nGabriel Knight\tGabriel-Knight\t35\nKiller 7\tKiller-7\t35\nA Vampyre Story\tA-Vampyre-Story\t35\nRF Online\tRF-Online\t35\nPrey\tPrey\t35\nRed Faction\tRed-Faction\t35\nBaldi's Basics in Education and Le...\tBaldi-s-Basics-in-Education-and-Learning\t35\nSeduce Me\tSeduce-Me\t35\nPoptropica\tPoptropica\t34\nAo Oni\tAo-Oni\t34\nMediEvil\tMediEvil\t34\nTamagotchi\tTamagotchi\t34\nTales of Arise\tTales-of-Arise\t34\nTy the Tasmanian Tiger\tTy-the-Tasmanian-Tiger\t34\nAngelique\tAngelique\t34\nTears of Themis\tTears-of-Themis\t34\nAct Of War\tAct-Of-War\t34\nEndWar\tEndWar\t33\nOni\tOni\t33\nUnder Night In-Birth\tUnder-Night-In-Birth\t33\nMonster Prom\tMonster-Prom\t33\nBloodRayne\tBloodRayne\t33\nValorant\tValorant\t32\nWuthering Waves\tWuthering-Waves\t32\nSpiral Knights\tSpiral-Knights\t32\nTimesplitters\tTimesplitters\t32\nZero Wing\tZero-Wing\t32\nMighty No. 9\tMighty-No-9\t32\nIn Your Arms Tonight\tIn-Your-Arms-Tonight\t31\nTemple Run\tTemple-Run\t31\nSurviving High School\tSurviving-High-School\t31\nEvolve\tEvolve\t31\nDuke Nukem\tDuke-Nukem\t31\nDwarf Fortress\tDwarf-Fortress\t31\nDisco Elysium\tDisco-Elysium\t31\nWildStar\tWildStar\t31\nTera\tTera\t31\nKerbal Space Program\tKerbal-Space-Program\t30\nNo Man's Sky\tNo-Man-s-Sky\t30\nEndless Ocean\tEndless-Ocean\t30\nRhythm Heaven\tRhythm-Heaven\t30\nDarkness\tDarkness\t29\nNinja Gaiden\tNinja-Gaiden\t29\nAnimal Jam\tAnimal-Jam\t28\nTak\tTak\t28\nCustom Robo\tCustom-Robo\t28\nShadowverse\tShadowverse\t28\nSolitaire\tSolitaire\t28\nMorenatsu\tMorenatsu\t28\nDestroy All Humans!\tDestroy-All-Humans\t28\nNotice Me Senpai\tNotice-Me-Senpai\t28\nDeadly Premonition\tDeadly-Premonition\t28\nTrace Memory\tTrace-Memory\t27\nStar-Crossed Myth\tStar-Crossed-Myth\t27\nRadiant Historia\tRadiant-Historia\t27\nBatman: The Telltale Series\tBatman-The-Telltale-Series\t27\nAscension\tAscension\t27\nAzure Dreams\tAzure-Dreams\t27\nBattleborn\tBattleborn\t27\nDivinity: Original Sin\tDivinity-Original-Sin\t27\nS4 League\tS4-League\t27\nRogue Galaxy\tRogue-Galaxy\t26\nViewtiful Joe\tViewtiful-Joe\t26\n123 Slaughter Me Street\t123-Slaughter-Me-Street\t26\nSIGNALIS\tSIGNALIS\t26\n7 Days to Die\t7-Days-to-Die\t26\nSubway Surfers\tSubway-Surfers\t26\nSiren/Forbidden Siren\tSiren-Forbidden-Siren\t26\nAsagao Academy\tAsagao-Academy\t26\nBug Fables\tBug-Fables\t26\nBattle Spirits\tBattle-Spirits\t25\nFate/Extra\tFate-Extra\t25\nHappy Wheels\tHappy-Wheels\t25\nAngels with Scaly Wings\tAngels-with-Scaly-Wings\t25\nFolklore\tFolklore\t25\nEvolution\tEvolution\t25\nWolf\tWolf\t24\nWipeout\tWipeout\t24\nKilling Floor\tKilling-Floor\t24\nWorld in Conflict\tWorld-in-Conflict\t24\nClueFinders\tClueFinders\t24\nLost In Blue\tLost-In-Blue\t24\nBattleCON\tBattleCON\t24\nWii Sports Resort\tWii-Sports-Resort\t24\nSands of Destruction\tSands-of-Destruction\t24\nDofus\tDofus\t24\nKameo: Elements of Power\tKameo-Elements-of-Power\t24\n1BitHeart\t1BitHeart\t24\nLetter\tLetter\t24\nSplatterhouse\tSplatterhouse\t24\nCompany of Heroes\tCompany-of-Heroes\t24\nFinal Fantasy: Record Keeper\tFinal-Fantasy-Record-Keeper\t24\nLa Pucelle\tLa-Pucelle\t24\nMisao\tMisao\t23\nChampions Online\tChampions-Online\t23\nRewrite\tRewrite\t23\nSupreme Commander\tSupreme-Commander\t23\nFlyFF\tFlyFF\t23\nMoonlight Peaks\tMoonlight-Peaks\t23\nSettlers series\tSettlers-series\t23\nPath of Exile\tPath-of-Exile\t23\nDisney Infinity\tDisney-Infinity\t23\nFear & Hunger\tFear-Hunger\t23\nFlappy Bird\tFlappy-Bird\t23\nPower Stone\tPower-Stone\t23\nSummoners War\tSummoners-War\t23\nSins of a Solar Empire\tSins-of-a-Solar-Empire\t23\nSpace Channel 5\tSpace-Channel-5\t23\nEmil Chronicle Online\tEmil-Chronicle-Online\t23\nPuzzle & Dragons\tPuzzle-Dragons\t23\nStarfield\tStarfield\t23\nDark Age Of Camelot\tDark-Age-Of-Camelot\t23\nEscape Velocity\tEscape-Velocity\t22\nBlood\tBlood\t22\nPenumbra\tPenumbra\t22\nScribblenauts\tScribblenauts\t22\nLive A Live\tLive-A-Live\t22\nObsCure\tObsCure\t22\nMaster of Orion\tMaster-of-Orion\t22\nSOMA\tSOMA\t22\nLineage\tLineage\t22\nFrostpunk\tFrostpunk\t22\nDragon Quest Builders\tDragon-Quest-Builders\t22\nMoshi Monsters\tMoshi-Monsters\t22\nEnzai: Falsely Accused\tEnzai-Falsely-Accused\t22\nTalking Friends\tTalking-Friends\t22\nLast Guardian\tLast-Guardian\t22\nDragon City\tDragon-City\t22\nFairy Fencer F\tFairy-Fencer-F\t21\nPizza Tower\tPizza-Tower\t21\nBroken Sword\tBroken-Sword\t21\nLucky Dog 1\tLucky-Dog-1\t21\nKingdom Come: Deliverance\tKingdom-Come-Deliverance\t21\nShinobi\tShinobi\t21\nMarvel Rivals\tMarvel-Rivals\t21\n1000xRESIST\t1000xRESIST\t21\nPyre\tPyre\t21\nLong Live the Queen\tLong-Live-the-Queen\t21\nTales of Innocence\tTales-of-Innocence\t21\nBad Apple Wars\tBad-Apple-Wars\t21\nEnchanted Arms\tEnchanted-Arms\t21\nRimWorld\tRimWorld\t21\nSparkster\tSparkster\t20\nMajesty\tMajesty\t20\nBattle Arena Toshinden\tBattle-Arena-Toshinden\t20\nSamurai Showdown\tSamurai-Showdown\t20\nQuantum Break\tQuantum-Break\t20\nOuter Wilds\tOuter-Wilds\t20\nQuarry\tQuarry\t20\nStar Citizen\tStar-Citizen\t20\nGrowlanser\tGrowlanser\t20\nStella Glow\tStella-Glow\t20\nFreedom Fighters\tFreedom-Fighters\t20\nElite\tElite\t20\n2Moons\t2Moons\t20\nDeadlands\tDeadlands\t20\nSpace Station 13\tSpace-Station-13\t20\nCastle Crashers\tCastle-Crashers\t20\nHundred Line -Last Defense Academy...\tHundred-Line-Last-Defense-Academy\t20\nMystical Ninja: Goemon\tMystical-Ninja-Goemon\t19\nOsu! Tatakae! Ouendan\tOsu-Tatakae-Ouendan\t19\nDante's Inferno\tDante-s-Inferno\t19\nLaTale\tLaTale\t19\nPunishing: Gray Raven\tPunishing-Gray-Raven\t19\nSpec Ops series\tSpec-Ops-series\t19\nMagi-Nation\tMagi-Nation\t19\nTrue Crime\tTrue-Crime\t19\nProject Zomboid\tProject-Zomboid\t19\nNeighbours from Hell\tNeighbours-from-Hell\t19\nCrazy Taxi\tCrazy-Taxi\t19\nFallen London\tFallen-London\t19\nArmello\tArmello\t19\nPhantom Brave\tPhantom-Brave\t18\nZenonia\tZenonia\t18\nSyphon Filter\tSyphon-Filter\t18\nDeath Stranding\tDeath-Stranding\t18\nCollar x Malice\tCollar-x-Malice\t18\nProject X Zone\tProject-X-Zone\t18\nLamento: Beyond the Void\tLamento-Beyond-the-Void\t18\nPoker Night at the Inventory\tPoker-Night-at-the-Inventory\t18\nBlinx\tBlinx\t18\nThousand Arms\tThousand-Arms\t18\nRain World\tRain-World\t18\nUltrakill\tUltrakill\t18\nPrincess Maker\tPrincess-Maker\t18\nAnthem\tAnthem\t18\nDragalia Lost\tDragalia-Lost\t18\nArcana Heart\tArcana-Heart\t18\nVirtua Fighter\tVirtua-Fighter\t18\nDandelion - Wishes Brought to You\tDandelion-Wishes-Brought-to-You\t18\nNeko Atsume: Kitty Collector\tNeko-Atsume-Kitty-Collector\t18\nDrakan\tDrakan\t18\nSkiFree\tSkiFree\t18\nMyth\tMyth\t18\nFree Realms\tFree-Realms\t18\nPolice Quest\tPolice-Quest\t17\nVirtual Families\tVirtual-Families\t17\nClosers\tClosers\t17\nHexepta: Logic Hack\tHexepta-Logic-Hack\t17\nSphinx and the Cursed Mummy\tSphinx-and-the-Cursed-Mummy\t17\nGone Home\tGone-Home\t17\nTime Hollow\tTime-Hollow\t17\nKanon\tKanon\t17\nTraveller\tTraveller\t17\nDragonVale\tDragonVale\t17\nChaos Rings\tChaos-Rings\t17\n60 Parsecs!\t60-Parsecs\t17\nMuramasa: The Demon Blade\tMuramasa-The-Demon-Blade\t17\nLimbus Company\tLimbus-Company\t17\n13 Sentinels: Aegis Rim\t13-Sentinels-Aegis-Rim\t17\nClash Royale\tClash-Royale\t17\nRealms of Kaos\tRealms-of-Kaos\t17\nBloons Tower Defense\tBloons-Tower-Defense\t17\nDragon Cave\tDragon-Cave\t17\nWonderful 101\tWonderful-101\t17\nNefarious\tNefarious\t16\nCrackdown\tCrackdown\t16\nRemember Me\tRemember-Me\t16\nSlime Rancher\tSlime-Rancher\t16\nSea of Thieves\tSea-of-Thieves\t16\nFinally, in Love Again\tFinally-in-Love-Again\t16\nState of Decay\tState-of-Decay\t16\nLISA\tLISA\t16\nGothic\tGothic\t16\nGrim Dawn\tGrim-Dawn\t16\nManhunt\tManhunt\t16\nNostalgia\tNostalgia\t16\nTrapped series\tTrapped-series\t16\nStrife\tStrife\t16\nStar Control\tStar-Control\t16\nMy Singing Monsters\tMy-Singing-Monsters\t16\nRiddle School\tRiddle-School\t16\nDead Frontier\tDead-Frontier\t16\nEuropa Universalis\tEuropa-Universalis\t16\nAlone in the Dark\tAlone-in-the-Dark\t16\nNuclear Throne\tNuclear-Throne\t16\nPlague Inc.\tPlague-Inc\t16\nJazz Jackrabbit\tJazz-Jackrabbit\t15\nOuter Worlds\tOuter-Worlds\t15\nArma\tArma\t15\nUrban Rivals\tUrban-Rivals\t15\nOne Must Fall\tOne-Must-Fall\t15\nDiddy Kong Racing\tDiddy-Kong-Racing\t15\nSleeping Dogs\tSleeping-Dogs\t15\nVainglory\tVainglory\t15\nEden Eternal\tEden-Eternal\t15\nFaçade\tFa%C3%A7ade\t15\nFood Fantasy\tFood-Fantasy\t15\nIcewind Dale\tIcewind-Dale\t15\nHarukanaru Toki no Naka de\tHarukanaru-Toki-no-Naka-de\t15\nAge of Empires\tAge-of-Empires\t15\nEclipse Phase\tEclipse-Phase\t15\nSuffering\tSuffering\t15\nPrimal\tPrimal\t15\nKenshi\tKenshi\t15\nJust Cause\tJust-Cause\t15\nGran Turismo\tGran-Turismo\t15\nDuskwood\tDuskwood\t15\nFinal Fight\tFinal-Fight\t15\nBladestorm: The Hundred Years' War\tBladestorm-The-Hundred-Years-War\t15\nX Universe\tX-Universe\t15\nJumpStart\tJumpStart\t15\nCalling\tCalling\t15\nYour Turn To Die\tYour-Turn-To-Die\t15\nGrand Fantasia\tGrand-Fantasia\t15\nAlice mare\tAlice-mare\t15\nGhost of Tsushima\tGhost-of-Tsushima\t14\nCrooked Man\tCrooked-Man\t14\nAgain\tAgain\t14\nTokyo Mirage Sessions #FE\tTokyo-Mirage-Sessions-FE\t14\nLost Planet\tLost-Planet\t14\nHarvestella\tHarvestella\t14\nKnights in the Nightmare\tKnights-in-the-Nightmare\t14\nEnchanted in the Moonlight\tEnchanted-in-the-Moonlight\t14\nCrypt of the NecroDancer\tCrypt-of-the-NecroDancer\t14\nScion\tScion\t14\nSuperbrothers: Sword and Sworcery ...\tSuperbrothers-Sword-and-Sworcery-EP\t14\nAsteroids\tAsteroids\t14\nRudra no Hihou\tRudra-no-Hihou\t14\nLemmings\tLemmings\t14\nSpace Engineers\tSpace-Engineers\t14\nDragon Rage\tDragon-Rage\t13\nInfinity Blade\tInfinity-Blade\t13\nConception\tConception\t13\nPirates of the Caribbean Online\tPirates-of-the-Caribbean-Online\t13\nBullet Witch\tBullet-Witch\t13\nElite Dangerous\tElite-Dangerous\t13\nDislyte\tDislyte\t13\nAncient Anguish\tAncient-Anguish\t13\nFear Effect\tFear-Effect\t13\nRift\tRift\t13\nAbsolute Obedience\tAbsolute-Obedience\t13\nShadow Era\tShadow-Era\t13\nTony Hawk series\tTony-Hawk-series\t13\nA Way Out\tA-Way-Out\t13\nHouse in Fata Morgana\tHouse-in-Fata-Morgana\t13\nCoral Island\tCoral-Island\t13\nLies of P\tLies-of-P\t13\nVampyr\tVampyr\t13\nLong Dark\tLong-Dark\t13\nRance\tRance\t13\nTouch Detective\tTouch-Detective\t12\nDivine Divinity\tDivine-Divinity\t12\nLegendary Starfy\tLegendary-Starfy\t12\nScarlet Nexus\tScarlet-Nexus\t12\nKindred Spirits on the Roof\tKindred-Spirits-on-the-Roof\t12\nWe Happy Few\tWe-Happy-Few\t12\nWorms\tWorms\t12\nder Langrisser\tder-Langrisser\t12\nOur Two Bedroom Story\tOur-Two-Bedroom-Story\t12\nBrothers: A Tale of Two Sons\tBrothers-A-Tale-of-Two-Sons\t12\nSpooky's Jump Scare Mansion\tSpooky-s-Jump-Scare-Mansion\t12\nSweet Pool\tSweet-Pool\t12\nRocket League\tRocket-League\t12\nEnter the Gungeon\tEnter-the-Gungeon\t12\nDouble Dragon\tDouble-Dragon\t12\n19XX series\t19XX-series\t12\nSoccer Spirits\tSoccer-Spirits\t12\nFinal Fantasy Brave Exvius\tFinal-Fantasy-Brave-Exvius\t12\nHalf-Minute Hero\tHalf-Minute-Hero\t12\nLittle Fighter\tLittle-Fighter\t12\nHello Neighbor\tHello-Neighbor\t12\nCrimson Skies\tCrimson-Skies\t12\nMagistream\tMagistream\t12\nChain Chronicle\tChain-Chronicle\t12\nPresentable Liberty\tPresentable-Liberty\t12\nMakai Kingdom\tMakai-Kingdom\t12\nCondemned series\tCondemned-series\t11\nLast Blade\tLast-Blade\t11\nLeisure Suit Larry\tLeisure-Suit-Larry\t11\nRhapsody: A Musical Adventure\tRhapsody-A-Musical-Adventure\t11\nHowrse\tHowrse\t11\nSystem Shock\tSystem-Shock\t11\nCat Lady\tCat-Lady\t11\nMarvel: Ultimate Alliance\tMarvel-Ultimate-Alliance\t11\nGeneforge\tGeneforge\t11\nFlipnote Studio\tFlipnote-Studio\t11\nPandora's Tower\tPandora-s-Tower\t11\nMasquerade Kiss\tMasquerade-Kiss\t11\nZoombinis\tZoombinis\t11\nSunless Sea\tSunless-Sea\t11\nZoo Tycoon\tZoo-Tycoon\t11\nOZMAFIA!!\tOZMAFIA\t11\nStick War\tStick-War\t11\nMad World\tMad-World\t11\nTales of Hearts\tTales-of-Hearts\t11\nBaroque\tBaroque\t11\nBodyguards\tBodyguards\t11\nTokyo Xanadu\tTokyo-Xanadu\t11\nChild of Light\tChild-of-Light\t11\nAnarchy Online\tAnarchy-Online\t11\nBlade & Soul\tBlade-Soul\t11\nEarth Defense Force\tEarth-Defense-Force\t11\nIron Lung\tIron-Lung\t10\nStarfire\tStarfire\t10\nThis War of Mine\tThis-War-of-Mine\t10\nNaughty Bear\tNaughty-Bear\t10\nNationStates\tNationStates\t10\nIndigo Park\tIndigo-Park\t10\nNights of Azure\tNights-of-Azure\t10\nFirewatch\tFirewatch\t10\nAdvent Rising\tAdvent-Rising\t10\nWorld of Mystic Wiz\tWorld-of-Mystic-Wiz\t10\nGenji\tGenji\t10\nPoPoLoCrois\tPoPoLoCrois\t10\nCry of Fear\tCry-of-Fear\t10\nContra\tContra\t10\nAllods Online\tAllods-Online\t10\nSaya no Uta\tSaya-no-Uta\t10\nEdna & Harvey\tEdna-Harvey\t10\nArc Rise Fantasia\tArc-Rise-Fantasia\t10\nAnimal Boyfriend\tAnimal-Boyfriend\t10\nWay of the Samurai\tWay-of-the-Samurai\t10\nAvernum\tAvernum\t10\nBoyfriend to Death\tBoyfriend-to-Death\t10\nLegend of the Cryptids\tLegend-of-the-Cryptids\t10\nChocobo series\tChocobo-series\t10\nWario Land\tWario-Land\t10\nBubble Bobble\tBubble-Bobble\t10\nGotham Knights\tGotham-Knights\t10\nIzuna: Legend of the Unemployed Ni...\tIzuna-Legend-of-the-Unemployed-Ninja\t10\nEver Oasis\tEver-Oasis\t10\nDreamy Days in West Tokyo\tDreamy-Days-in-West-Tokyo\t9\nAlbatross18/Pangya\tAlbatross18-Pangya\t9\nInvisible, Inc.\tInvisible-Inc\t9\nBrothers in Arms\tBrothers-in-Arms\t9\nGunstar Heroes\tGunstar-Heroes\t9\nLost Dimension\tLost-Dimension\t9\nUnicorn Overlord\tUnicorn-Overlord\t9\nQuest 64\tQuest-64\t9\nArcheAge\tArcheAge\t9\nMurdered: Soul Suspect\tMurdered-Soul-Suspect\t9\nScandal in the Spotlight\tScandal-in-the-Spotlight\t9\nMary Skelter: Nightmares\tMary-Skelter-Nightmares\t9\nGreedFall\tGreedFall\t9\nDream of Mirror Online\tDream-of-Mirror-Online\t9\nPapers, Please\tPapers-Please\t9\nKane and Lynch\tKane-and-Lynch\t9\nBattlezone\tBattlezone\t9\nBella Sara\tBella-Sara\t9\nMomodora series\tMomodora-series\t9\nCross Edge\tCross-Edge\t9\nEvil Genius\tEvil-Genius\t9\nFreedom Wars\tFreedom-Wars\t9\nShaiya\tShaiya\t9\nHeroscape\tHeroscape\t9\nMelty Blood\tMelty-Blood\t9\nLittle King's Story\tLittle-King-s-Story\t9\nTokyo Afterschool Summoners\tTokyo-Afterschool-Summoners\t9\nOnimusha\tOnimusha\t9\nSeveral shades of Sadism\tSeveral-shades-of-Sadism\t9\nAstral Chain\tAstral-Chain\t9\nGuardian Tales\tGuardian-Tales\t9\nBilly Hatcher and the Giant Egg\tBilly-Hatcher-and-the-Giant-Egg\t9\nDies Irae\tDies-Irae\t9\nTorchlight\tTorchlight\t9\nStrider\tStrider\t9\nMonument Valley\tMonument-Valley\t9\nCeleste\tCeleste\t9\nSunrider\tSunrider\t9\nOgre Battle\tOgre-Battle\t8\nIstaria: Chronicles of the Gifted\tIstaria-Chronicles-of-the-Gifted\t8\nAge of Wonders\tAge-of-Wonders\t8\nACE Academy\tACE-Academy\t8\nMarvel's Avengers\tMarvel-s-Avengers\t8\nFriday the 13th: The Game\tFriday-the-13th-The-Game\t8\nEversion\tEversion\t8\nAlien Hominid\tAlien-Hominid\t8\nPrimal Rage\tPrimal-Rage\t8\nSky: Children of the Light\tSky-Children-of-the-Light\t8\nHomefront\tHomefront\t8\nDragon's Crown\tDragon-s-Crown\t8\nHeavenly Sword\tHeavenly-Sword\t8\nTell Me Why\tTell-Me-Why\t8\nPom Gets Wi-Fi\tPom-Gets-Wi-Fi\t8\nLove Nikki-Dress UP Queen\tLove-Nikki-Dress-UP-Queen\t8\nChzo Mythos\tChzo-Mythos\t8\nEndless Space\tEndless-Space\t8\nUmJammer Lammy\tUmJammer-Lammy\t8\nBubsy\tBubsy\t8\nGhost Master\tGhost-Master\t8\nCoffee Talk\tCoffee-Talk\t8\nCandyland\tCandyland\t8\nSuper Monkey Ball\tSuper-Monkey-Ball\t8\nAnima: Beyond Fantasy\tAnima-Beyond-Fantasy\t8\nAlpha Protocol\tAlpha-Protocol\t8\n40 Winks\t40-Winks\t8\nGod Hand\tGod-Hand\t8\nPlanescape: Torment\tPlanescape-Torment\t8\nChuck E Cheese's Party Games\tChuck-E-Cheese-s-Party-Games\t8\nChaos Legion\tChaos-Legion\t7\nBrigandine\tBrigandine\t7\nRusty Hearts\tRusty-Hearts\t7\nGhostbusters\tGhostbusters\t7\nGuess Who?\tGuess-Who\t7\nAkiba’s Trip\tAkiba-s-Trip\t7\nOregon Trail\tOregon-Trail\t7\nCommander Keen\tCommander-Keen\t7\nHustle Cat\tHustle-Cat\t7\nI-Chu\tI-Chu\t7\nWe Know the Devil\tWe-Know-the-Devil\t7\nSyberia\tSyberia\t7\nSection 8\tSection-8\t7\nDiner Dash\tDiner-Dash\t7\nWET\tWET\t7\nCrossCode\tCrossCode\t7\nOneChanbara series\tOneChanbara-series\t7\nKana: Imouto\tKana-Imouto\t7\nUrban Dead\tUrban-Dead\t7\nVectorman\tVectorman\t7\nDragons and Titans\tDragons-and-Titans\t7\nManiac Mansion\tManiac-Mansion\t7\nLuna Online\tLuna-Online\t7\nThem's Fightin' Herds\tThem-s-Fightin-Herds\t7\nBloodstained: Ritual of the Night\tBloodstained-Ritual-of-the-Night\t7\nHellgate: London\tHellgate-London\t7\nBoom Beach\tBoom-Beach\t7\nMugen Souls\tMugen-Souls\t7\nBeauty and the War\tBeauty-and-the-War\t7\nDungeon Siege\tDungeon-Siege\t7\nChibi-Robo!\tChibi-Robo\t7\nInfinite Space\tInfinite-Space\t7\nVictoria\tVictoria\t7\nDeath end re;Quest\tDeath-end-re-Quest\t7\nLeague of Angels\tLeague-of-Angels\t7\nDauntless\tDauntless\t7\nHogwarts Live\tHogwarts-Live\t7\nZ.H.P.\tZ-H-P\t7\nDevil Maker: Tokyo\tDevil-Maker-Tokyo\t7\nStar Stable\tStar-Stable\t7\nTyranny\tTyranny\t6\nPath to Nowhere\tPath-to-Nowhere\t6\nJade Cocoon\tJade-Cocoon\t6\nEinhander\tEinhander\t6\nForce of Will\tForce-of-Will\t6\nTuring Test\tTuring-Test\t6\nWar of the Monsters\tWar-of-the-Monsters\t6\nLonely Wolf Treat Series\tLonely-Wolf-Treat-Series\t6\nSyndicate\tSyndicate\t6\nMadden NFL\tMadden-NFL\t6\nHunt: Showdown\tHunt-Showdown\t6\nGarnet Cradle\tGarnet-Cradle\t6\nGUN\tGUN\t6\nTree of Savior\tTree-of-Savior\t6\nFurcadia\tFurcadia\t6\nPsi Ops\tPsi-Ops\t6\nLioden\tLioden\t6\nIngress\tIngress\t6\nChaos Wars\tChaos-Wars\t6\nDementium\tDementium\t6\nSea of Stars\tSea-of-Stars\t6\nAltered Beast\tAltered-Beast\t6\nMeteos\tMeteos\t6\nLifeSigns: Surgical Unit/Hospital ...\tLifeSigns-Surgical-Unit-Hospital-Affair\t6\nSunset Overdrive\tSunset-Overdrive\t6\nTattletail\tTattletail\t6\nPetz\tPetz\t6\nWitch and the Hundred Knight\tWitch-and-the-Hundred-Knight\t6\nLegend of Grimrock\tLegend-of-Grimrock\t6\nRage\tRage\t6\nConfrontation\tConfrontation\t6\nBroken Age\tBroken-Age\t6\nSoul Sacrifice\tSoul-Sacrifice\t6\nAngel's Feather\tAngel-s-Feather\t6\nForsaken World\tForsaken-World\t6\nVandal Hearts\tVandal-Hearts\t6\nTalisman\tTalisman\t6\nNetHack\tNetHack\t6\nInfantry\tInfantry\t6\nGungnir\tGungnir\t6\nNeverwinter\tNeverwinter\t6\nAbsolver\tAbsolver\t6\nBlue Force\tBlue-Force\t6\nNioh\tNioh\t6\nBlack\tBlack\t6\nInscryption\tInscryption\t6\nLove Magic\tLove-Magic\t6\nOne Night at Flumpty's\tOne-Night-at-Flumpty-s\t6\nMetal Arms\tMetal-Arms\t6\nGauntlet\tGauntlet\t6\nManeater\tManeater\t6\nFinal Fantasy: The 4 Heroes of Lig...\tFinal-Fantasy-The-4-Heroes-of-Light\t6\nDark Savior\tDark-Savior\t5\nRaze\tRaze\t5\nDays Gone\tDays-Gone\t5\nLaika: Aged Through Blood\tLaika-Aged-Through-Blood\t5\nParagon\tParagon\t5\nCultist Simulator\tCultist-Simulator\t5\nKingdom of Loathing\tKingdom-of-Loathing\t5\nDaemon X Machina\tDaemon-X-Machina\t5\nSpider-Man: Shattered Dimensions\tSpider-Man-Shattered-Dimensions\t5\nSexy Brutale\tSexy-Brutale\t5\nPitfall\tPitfall\t5\nJisei series\tJisei-series\t5\nBattle Cats\tBattle-Cats\t5\nEvony\tEvony\t5\nRed Orchestra\tRed-Orchestra\t5\nBlackthorne\tBlackthorne\t5\nVirtual Villagers\tVirtual-Villagers\t5\nPhantom of Inferno\tPhantom-of-Inferno\t5\nMetaphor: ReFantazio\tMetaphor-ReFantazio\t5\nBulletstorm\tBulletstorm\t5\nCode Name: S.T.E.A.M.\tCode-Name-S-T-E-A-M\t5\nAgents of Mayhem\tAgents-of-Mayhem\t5\nSteambot Chronicles/Bumpy Trot\tSteambot-Chronicles-Bumpy-Trot\t5\nBrawlhalla\tBrawlhalla\t5\nDeathloop\tDeathloop\t5\nUninvited\tUninvited\t5\nMouseHunt\tMouseHunt\t5\nCooking Mama\tCooking-Mama\t5\nZombiU\tZombiU\t5\nBreed\tBreed\t5\nLoveLive! School idol festival\tLoveLive-School-idol-festival\t5\nTrench Crusade\tTrench-Crusade\t5\nMetro PD\tMetro-PD\t5\nIji\tIji\t5\nNickelodeon All-Star Brawl\tNickelodeon-All-Star-Brawl\t5\nThomas Was Alone\tThomas-Was-Alone\t5\nAwesomenauts\tAwesomenauts\t5\nIron Harvest\tIron-Harvest\t5\nUniverse at War\tUniverse-at-War\t5\nBrute Force\tBrute-Force\t5\nDungeon Defenders\tDungeon-Defenders\t5\nMy World, My Way\tMy-World-My-Way\t5\nPathologic\tPathologic\t5\nMechquest\tMechquest\t5\nMandrake Boys\tMandrake-Boys\t5\nWasteland\tWasteland\t5\nTalos Principle\tTalos-Principle\t5\nDeception series\tDeception-series\t5\nSonny\tSonny\t5\nA Knight's Devotion\tA-Knight-s-Devotion\t5\nHarry Potter: Magic Awakened\tHarry-Potter-Magic-Awakened\t5\nBetrayal in Antara\tBetrayal-in-Antara\t5\nBlack Desert Online\tBlack-Desert-Online\t5\nHyper Light Drifter\tHyper-Light-Drifter\t5\nRobocraft\tRobocraft\t5\nBlockland\tBlockland\t5\nAPB: Reloaded\tAPB-Reloaded\t5\nKnack\tKnack\t5\nKindergarten\tKindergarten\t5\nSin and Punishment\tSin-and-Punishment\t5\nBugsnax\tBugsnax\t5\nSatisfactory\tSatisfactory\t5\nJeanne d'Arc\tJeanne-d-Arc\t5\nRed Ninja\tRed-Ninja\t5\nSecret of Evermore\tSecret-of-Evermore\t5\nSkate\tSkate\t5\nDeep Rock Galactic\tDeep-Rock-Galactic\t5\nTo Leave\tTo-Leave\t5\nFuga: Melodies of Steel\tFuga-Melodies-of-Steel\t5\nA Touch Of Evil\tA-Touch-Of-Evil\t5\nFuri\tFuri\t5\nJudgment\tJudgment\t5\nVA-11 Hall-A: Cyberpunk Bartender ...\tVA-11-Hall-A-Cyberpunk-Bartender-Action\t5\nSingularity\tSingularity\t5\nClass of '09\tClass-of-09\t5\nDoctor Lautrec and the Forgotten K...\tDoctor-Lautrec-and-the-Forgotten-Knights\t5\nEternal Eden\tEternal-Eden\t5\nPursuit Force\tPursuit-Force\t5\nPlayerUnknown's Battlegrounds\tPlayerUnknown-s-Battlegrounds\t5\nOf Orcs and Men/Styx\tOf-Orcs-and-Men-Styx\t4\nImpossible Creatures\tImpossible-Creatures\t4\nHow to Survive\tHow-to-Survive\t4\nEmpire Earth\tEmpire-Earth\t4\nStartropics\tStartropics\t4\nLost Vikings\tLost-Vikings\t4\nEscape from Tarkov\tEscape-from-Tarkov\t4\nClayFighters\tClayFighters\t4\nForza Motorsport\tForza-Motorsport\t4\nSaboteur\tSaboteur\t4\nWorld Heroes\tWorld-Heroes\t4\nRain\tRain\t4\nUntitled Goose Game\tUntitled-Goose-Game\t4\nDragon's Lair\tDragon-s-Lair\t4\nRe:Kinder\tRe-Kinder\t4\nTwilight Romance\tTwilight-Romance\t4\nAyakashi Gohan\tAyakashi-Gohan\t4\nMetal Waltz\tMetal-Waltz\t4\nGame Dev Story\tGame-Dev-Story\t4\nJade Dynasty\tJade-Dynasty\t4\nIf My Heart had Wings\tIf-My-Heart-had-Wings\t4\nDragon Ball Legends\tDragon-Ball-Legends\t4\nTeaching Feeling\tTeaching-Feeling\t4\nInterstellar Marines\tInterstellar-Marines\t4\nInfinity: A Skirmish Game\tInfinity-A-Skirmish-Game\t4\nChuChu Rocket!\tChuChu-Rocket\t4\nRisk of Rain\tRisk-of-Rain\t4\nTrove\tTrove\t4\nDeponia\tDeponia\t4\nJurassic World Evolution\tJurassic-World-Evolution\t4\nSniper Elite\tSniper-Elite\t4\nDefense Witches\tDefense-Witches\t4\nAI: The Somnium Files\tAI-The-Somnium-Files\t4\nA Plague Tale: Innocence\tA-Plague-Tale-Innocence\t4\nLove Drops\tLove-Drops\t4\nStarFront\tStarFront\t4\nBlaseball\tBlaseball\t4\nActraiser\tActraiser\t4\nPajama Sam\tPajama-Sam\t4\nDarkwood\tDarkwood\t4\nSmash Champs\tSmash-Champs\t4\nIAF\tIAF\t4\nInnocent Life\tInnocent-Life\t4\nPostal\tPostal\t4\nJurassic Park: The Game\tJurassic-Park-The-Game\t4\nBrave Fencer Musashi\tBrave-Fencer-Musashi\t4\nAge of Conan\tAge-of-Conan\t4\nLucid9\tLucid9\t4\nDevil Kings\tDevil-Kings\t4\nYooka-Laylee\tYooka-Laylee\t4\nTails series\tTails-series\t4\nSift Heads\tSift-Heads\t4\nRidge Racer\tRidge-Racer\t4\nConduit\tConduit\t4\nMagicka\tMagicka\t4\nBurnout series\tBurnout-series\t4\nBrain Dead 13\tBrain-Dead-13\t4\nDisney Dreamlight Valley\tDisney-Dreamlight-Valley\t4\nSpellForce\tSpellForce\t4\nOGame\tOGame\t4\nRealm of the Mad God\tRealm-of-the-Mad-God\t4\nSubeta\tSubeta\t4\nDangerous Fellows\tDangerous-Fellows\t4\nAtmosfear\tAtmosfear\t4\nde Blob\tde-Blob\t4\nMermaid Swamp\tMermaid-Swamp\t4\nSword of Mana\tSword-of-Mana\t4\nNEKOPARA\tNEKOPARA\t4\nStronghold\tStronghold\t4\nCookie Clicker\tCookie-Clicker\t4\nAkinator\tAkinator\t4\nDungeons\tDungeons\t4\nHi-Fi RUSH\tHi-Fi-RUSH\t4\nCandy Crush Saga\tCandy-Crush-Saga\t4\nConcrete Genie\tConcrete-Genie\t4\nEver 17\tEver-17\t4\nMini Ninjas\tMini-Ninjas\t4\nSweet Amoris\tSweet-Amoris\t4\nTechnomancer\tTechnomancer\t4\nThrill Kill\tThrill-Kill\t4\nImscared\tImscared\t4\nWorld of Goo\tWorld-of-Goo\t4\nStray\tStray\t4\nBattle Bears\tBattle-Bears\t4\nChangeling\tChangeling\t3\nBlasphemous\tBlasphemous\t3\nAlter Aeon\tAlter-Aeon\t3\nFault - Milestone\tFault-Milestone\t3\nBackbone\tBackbone\t3\nBad Piggies\tBad-Piggies\t3\nLust in Terror Manor\tLust-in-Terror-Manor\t3\nTwin Skies\tTwin-Skies\t3\nHaze\tHaze\t3\nTales of VS.\tTales-of-VS\t3\nFront Mission\tFront-Mission\t3\nChoo Choo Charles\tChoo-Choo-Charles\t3\nJagged Alliance\tJagged-Alliance\t3\nSpace Quest\tSpace-Quest\t3\nBilly Vs. SNAKEMAN\tBilly-Vs-SNAKEMAN\t3\nQuantum Conundrum\tQuantum-Conundrum\t3\nIndivisible\tIndivisible\t3\nLast Door\tLast-Door\t3\nImmortals Fenyx Rising\tImmortals-Fenyx-Rising\t3\nManic Miner\tManic-Miner\t3\nShadows of the Damned\tShadows-of-the-Damned\t3\nIn the Groove\tIn-the-Groove\t3\nHill Dyed Rose Madder\tHill-Dyed-Rose-Madder\t3\nGolden Axe\tGolden-Axe\t3\nFlower Shop: Winter in Fairbrook\tFlower-Shop-Winter-in-Fairbrook\t3\nStellar Blade\tStellar-Blade\t3\nTropico\tTropico\t3\nRide to Hell: Retribution\tRide-to-Hell-Retribution\t3\nRedfall\tRedfall\t3\nProject I.G.I.\tProject-I-G-I\t3\nUnlight\tUnlight\t3\nHellblade: Senua's Sacrifice\tHellblade-Senua-s-Sacrifice\t3\nRivals of Aether\tRivals-of-Aether\t3\nNARC\tNARC\t3\nDead to Rights\tDead-to-Rights\t3\nToukiden\tToukiden\t3\nTrue Love Sweet Lies\tTrue-Love-Sweet-Lies\t3\nIconoclasts\tIconoclasts\t3\nAnother Eden: The Cat Beyond Time ...\tAnother-Eden-The-Cat-Beyond-Time-and-Space\t3\nZork\tZork\t3\nSentinels of the Multiverse\tSentinels-of-the-Multiverse\t3\nChanged\tChanged\t3\nAkizukin to Mayoi no Mori\tAkizukin-to-Mayoi-no-Mori\t3\nNamco × Capcom\tNamco-Capcom\t3\nKanuchi: Kuroki Tsubasa no Shou\tKanuchi-Kuroki-Tsubasa-no-Shou\t3\nGladius\tGladius\t3\nLoom\tLoom\t3\nSilhouette Mirage\tSilhouette-Mirage\t3\nEhrgeiz\tEhrgeiz\t3\nXonotic\tXonotic\t3\nA Foretold Affair\tA-Foretold-Affair\t3\nColony Wars\tColony-Wars\t3\nTrue Fear\tTrue-Fear\t3\nMischief Makers\tMischief-Makers\t3\nFactorio\tFactorio\t3\nSpelunky\tSpelunky\t3\nPilotwings\tPilotwings\t3\nHave a Nice Death\tHave-a-Nice-Death\t3\nOrder of the Griffin\tOrder-of-the-Griffin\t3\nCallisto Protocol\tCallisto-Protocol\t3\nValis\tValis\t3\nBrink\tBrink\t3\nBattlerite\tBattlerite\t3\nBlack Survival\tBlack-Survival\t3\nN3: Ninety-Nine Nights\tN3-Ninety-Nine-Nights\t3\nWar Thunder\tWar-Thunder\t3\nOPUS: Echo of Starsong\tOPUS-Echo-of-Starsong\t3\nVexx\tVexx\t3\nPostknight\tPostknight\t3\nMidnight Club\tMidnight-Club\t3\nManga Fighter\tManga-Fighter\t3\nRollerCoaster Tycoon\tRollerCoaster-Tycoon\t3\nTwilight Syndrome\tTwilight-Syndrome\t3\nSkyforge\tSkyforge\t3\nComa\tComa\t3\nCall of Cthulhu: Dark Corners of t...\tCall-of-Cthulhu-Dark-Corners-of-the-Earth\t3\nZombie Kill of the Week\tZombie-Kill-of-the-Week\t3\nCity Girl Life\tCity-Girl-Life\t3\nBreakdown\tBreakdown\t3\nourWorld\tourWorld\t3\nDriver\tDriver\t3\nLifeline\tLifeline\t3\nKid Chameleon\tKid-Chameleon\t3\nScrolls\tScrolls\t3\nLast Stand - Dead Zone\tLast-Stand-Dead-Zone\t3\nExtracurricular Activities\tExtracurricular-Activities\t3\nMagician's Quest: Mysterious Times\tMagician-s-Quest-Mysterious-Times\t3\nSeduced in the Sleepless City\tSeduced-in-the-Sleepless-City\t3\nCataclysm: Dark Days Ahead\tCataclysm-Dark-Days-Ahead\t3\nClive Barker's Jericho\tClive-Barker-s-Jericho\t3\nGrey Goo\tGrey-Goo\t3\nSexy Beach\tSexy-Beach\t3\nExtermination\tExtermination\t3\nTales of the Shire\tTales-of-the-Shire\t3\nRed Dead Revolver\tRed-Dead-Revolver\t3\nAero Fighters\tAero-Fighters\t3\nCloé's Requiem\tClo%C3%A9-s-Requiem\t3\nWitch's Heart\tWitch-s-Heart\t3\nCastle Age\tCastle-Age\t3\nIn Stars and Time\tIn-Stars-and-Time\t3\nKinetica\tKinetica\t3\nLegend of the Green Dragon\tLegend-of-the-Green-Dragon\t3\nRoom\tRoom\t3\nEcho Night: Beyond\tEcho-Night-Beyond\t3\nBlackwell series\tBlackwell-series\t3\nZack & Wiki\tZack-Wiki\t3\nSINoALICE\tSINoALICE\t3\nFruit Ninja\tFruit-Ninja\t3\nDracula: Origin\tDracula-Origin\t3\nAgony\tAgony\t3\nFighting Vipers\tFighting-Vipers\t3\nGunz: The Duel\tGunz-The-Duel\t2\nINSIDE\tINSIDE\t2\nGallop Racer\tGallop-Racer\t2\nTech Romancer\tTech-Romancer\t2\nDisaster Report/Raw Danger\tDisaster-Report-Raw-Danger\t2\nGlover\tGlover\t2\nAI War: Fleet Command\tAI-War-Fleet-Command\t2\nMonster Racers\tMonster-Racers\t2\nMace: The Dark Ages\tMace-The-Dark-Ages\t2\nPath\tPath\t2\nAlicia Online\tAlicia-Online\t2\nHarem Collector\tHarem-Collector\t2\nBlur\tBlur\t2\nAggressors of Dark Kombat\tAggressors-of-Dark-Kombat\t2\nCabela’s Big Game Hunter\tCabela-s-Big-Game-Hunter\t2\nHeart of the Woods\tHeart-of-the-Woods\t2\nCris Tales\tCris-Tales\t2\nDamnation\tDamnation\t2\nBeing a DIK\tBeing-a-DIK\t2\nKamihime Project\tKamihime-Project\t2\nStarlancer\tStarlancer\t2\nSabbat of the Witch\tSabbat-of-the-Witch\t2\nFind Love or Die Trying\tFind-Love-or-Die-Trying\t2\nEmily is Away\tEmily-is-Away\t2\nOffice Lover\tOffice-Lover\t2\nHot Shots Golf/Tennis\tHot-Shots-Golf-Tennis\t2\nWarmachine\tWarmachine\t2\nSO​L: Exodus\tSO-L-Exodus\t2\nBound by Flame\tBound-by-Flame\t2\nMind Zero\tMind-Zero\t2\nNetrunner\tNetrunner\t2\nOmega Quintet\tOmega-Quintet\t2\nFreedom Force\tFreedom-Force\t2\nLads in Distress\tLads-in-Distress\t2\nPlanetoid\tPlanetoid\t2\nAlundra\tAlundra\t2\nCrystalline\tCrystalline\t2\nArea-X\tArea-X\t2\nEternal Senia\tEternal-Senia\t2\nRose Guns Days\tRose-Guns-Days\t2\nStrike Suit Zero\tStrike-Suit-Zero\t2\nI.M. Meen\tI-M-Meen\t2\nCthulhu Saves the World\tCthulhu-Saves-the-World\t2\nDefiance\tDefiance\t2\nPocket God\tPocket-God\t2\nShadowgate\tShadowgate\t2\nLost in Harmony\tLost-in-Harmony\t2\nMiniature wargaming\tMiniature-wargaming\t2\nLords of the Fallen\tLords-of-the-Fallen\t2\nEverybody's Gone to the Rapture\tEverybody-s-Gone-to-the-Rapture\t2\nGunpoint\tGunpoint\t2\nTwilight:2000\tTwilight-2000\t2\nOthercide\tOthercide\t2\nU.N. Squadron\tU-N-Squadron\t2\nRun Like Hell\tRun-Like-Hell\t2\nDonor\tDonor\t2\nKuon\tKuon\t2\nOut of This World/Another World\tOut-of-This-World-Another-World\t2\nDragon Saga\tDragon-Saga\t2\nTwo Point Hospital\tTwo-Point-Hospital\t2\nGarry's Mod\tGarry-s-Mod\t2\nPirates! Gold\tPirates-Gold\t2\nValheim\tValheim\t2\nPragmata\tPragmata\t2\nHunter: The Reckoning\tHunter-The-Reckoning\t2\nRetroMud\tRetroMud\t2\nGotcha Force\tGotcha-Force\t2\nDark Eye\tDark-Eye\t2\nLone Wolf\tLone-Wolf\t2\nLapse\tLapse\t2\nYear Walk\tYear-Walk\t2\nStarsector\tStarsector\t2\nJuiced\tJuiced\t2\nVampire Night\tVampire-Night\t2\nNumina\tNumina\t2\nFuse\tFuse\t2\nMindJack\tMindJack\t2\nSpace Empires\tSpace-Empires\t2\nSpace Invaders\tSpace-Invaders\t2\nKensei: Sacred Fist\tKensei-Sacred-Fist\t2\nYOU and ME and HER: A Love Story\tYOU-and-ME-and-HER-A-Love-Story\t2\nMars: War Logs\tMars-War-Logs\t2\nE.Y.E: Divine Cybermancy\tE-Y-E-Divine-Cybermancy\t2\nYesterday\tYesterday\t2\nSmackdown! vs RAW\tSmackdown-vs-RAW\t2\nGranado Espada\tGranado-Espada\t2\nDink Smallwood\tDink-Smallwood\t2\nKing's Field\tKing-s-Field\t2\nCafe Enchante\tCafe-Enchante\t2\nEvil Night\tEvil-Night\t2\nAge of Wushu\tAge-of-Wushu\t2\nSplit Second\tSplit-Second\t2\nNameless - The one thing you must ...\tNameless-The-one-thing-you-must-recall\t2\nHostile Waters\tHostile-Waters\t2\nZombicide\tZombicide\t2\nLost Kingdoms\tLost-Kingdoms\t2\nCounterSide\tCounterSide\t2\nHigh School Hook Ups\tHigh-School-Hook-Ups\t2\nSinking City\tSinking-City\t2\nAlternity\tAlternity\t2\nMappy\tMappy\t2\nFantasy War Tactics\tFantasy-War-Tactics\t2\nUnfinished Swan\tUnfinished-Swan\t2\nWild Guns\tWild-Guns\t2\nDesert Nightmare\tDesert-Nightmare\t2\nReady 2 Rumble Boxing\tReady-2-Rumble-Boxing\t2\nHundred Swords\tHundred-Swords\t2\nGame of Sultans\tGame-of-Sultans\t2\nELEX\tELEX\t2\nSummoner\tSummoner\t2\nSerious Sam\tSerious-Sam\t2\nFur Fighters\tFur-Fighters\t2\nSAS: Zombie Assault\tSAS-Zombie-Assault\t2\nMagical Cat Adventure\tMagical-Cat-Adventure\t2\nChaos Zero Nightmare\tChaos-Zero-Nightmare\t2\nSilver Chaos\tSilver-Chaos\t2\nImadoki no Vampire: Bloody Bride\tImadoki-no-Vampire-Bloody-Bride\t2\nShadow Warrior\tShadow-Warrior\t2\nIvy the Kiwi?\tIvy-the-Kiwi\t2\nBlacklight\tBlacklight\t2\nThere Is No Game: Wrong Dimension\tThere-Is-No-Game-Wrong-Dimension\t2\nWorld's Dawn\tWorld-s-Dawn\t2\nThrone of Darkness\tThrone-of-Darkness\t2\nClash of Kings\tClash-of-Kings\t2\nBahamut Lagoon\tBahamut-Lagoon\t2\neCritters\teCritters\t2\nLe secret d’henri\tLe-secret-d-henri\t2\nZeno Clash\tZeno-Clash\t2\nSorcery, inkle\tSorcery-inkle\t2\nVoice of Cards: The Isle Dragon Ro...\tVoice-of-Cards-The-Isle-Dragon-Roars\t2\nSecond Sight\tSecond-Sight\t2\nMotorStorm\tMotorStorm\t2\nStarsiege\tStarsiege\t2\nKool-Aid Man\tKool-Aid-Man\t2\nAstro Bot\tAstro-Bot\t2\nFurry Pirates\tFurry-Pirates\t2\nDragon's Blade series\tDragon-s-Blade-series\t2\nFiesta\tFiesta\t2\nItadaki Street series\tItadaki-Street-series\t2\nTornado Outbreak\tTornado-Outbreak\t2\nUrban Reign\tUrban-Reign\t2\nMarvel's Midnight Suns\tMarvel-s-Midnight-Suns\t2\nARC Raiders\tARC-Raiders\t2\nInterstate '76\tInterstate-76\t2\nFuzion Frenzy\tFuzion-Frenzy\t2\nMark of Kri\tMark-of-Kri\t2\nSymphonica: Grand Maestro\tSymphonica-Grand-Maestro\t2\nGitaroo Man\tGitaroo-Man\t2\nUniversal Combat\tUniversal-Combat\t2\nDestiny Stone\tDestiny-Stone\t2\nCall Of Juarez series\tCall-Of-Juarez-series\t2\nWaku Waku 7\tWaku-Waku-7\t2\nCosmic Carnage\tCosmic-Carnage\t2\nYomawari\tYomawari\t2\nDysfunctional Systems\tDysfunctional-Systems\t2\nKings of Paradise\tKings-of-Paradise\t2\nBattle Realms\tBattle-Realms\t2\nMDK\tMDK\t2\nViscera Cleanup\tViscera-Cleanup\t2\nAngels online\tAngels-online\t2\nLusternia\tLusternia\t2\nExcitebike 64\tExcitebike-64\t2\nTrisphee\tTrisphee\t2\nWinback\tWinback\t2\nHideAndSeek\tHideAndSeek\t2\nAnticlove\tAnticlove\t2\nWarlords Battlecry\tWarlords-Battlecry\t1\nAkiba's Beat\tAkiba-s-Beat\t1\nNicole\tNicole\t1\nMiriani\tMiriani\t1\nNoel The Mortal Fate\tNoel-The-Mortal-Fate\t1\nVib-Ribbon\tVib-Ribbon\t1\nMissile Command\tMissile-Command\t1\nPuppeteer\tPuppeteer\t1\nLovers of Aether\tLovers-of-Aether\t1\nDarius series\tDarius-series\t1\nAstyanax\tAstyanax\t1\nHexyz Force\tHexyz-Force\t1\nGreat Tournament\tGreat-Tournament\t1\nHammer & Sickle\tHammer-Sickle\t1\nBlood Soup\tBlood-Soup\t1\nCave\tCave\t1\nHelmet Heroes\tHelmet-Heroes\t1\nElona\tElona\t1\nValhalla Knights\tValhalla-Knights\t1\nHunted: The Demon's Forge\tHunted-The-Demon-s-Forge\t1\nRed Steel\tRed-Steel\t1\nPop'n Music\tPop-n-Music\t1\nKingdoms at War\tKingdoms-at-War\t1\nHeartache 101 ~Sour into Sweet~\tHeartache-101-Sour-into-Sweet\t1\nBeat Hazard\tBeat-Hazard\t1\nGilded Shadows\tGilded-Shadows\t1\nThis Is the Police\tThis-Is-the-Police\t1\nLiar's Bar\tLiar-s-Bar\t1\nSable\tSable\t1\nI am Setsuna\tI-am-Setsuna\t1\nRealmz\tRealmz\t1\nLucy -The Eternity She Wished For-\tLucy-The-Eternity-She-Wished-For\t1\nCrusaders Quest\tCrusaders-Quest\t1\nMonaco: What's Yours Is Mine\tMonaco-What-s-Yours-Is-Mine\t1\nLunia: Record of Lunia War\tLunia-Record-of-Lunia-War\t1\nOctodad\tOctodad\t1\nPit People\tPit-People\t1\nCosmonious High\tCosmonious-High\t1\nKohan\tKohan\t1\nAoi Shiro\tAoi-Shiro\t1\nSoma Spirits: Rebalance\tSoma-Spirits-Rebalance\t1\nKatana ZERO\tKatana-ZERO\t1\nSpace: 1889\tSpace-1889\t1\nTrickster Online\tTrickster-Online\t1\nNexus: The Jupiter Incident\tNexus-The-Jupiter-Incident\t1\nANNO: Mutationem\tANNO-Mutationem\t1\nJourney to Silius\tJourney-to-Silius\t1\nN.O.V.A.\tN-O-V-A\t1\nLondon Detective Story\tLondon-Detective-Story\t1\nProdigy\tProdigy\t1\nBlazing Angels\tBlazing-Angels\t1\nStar Sonata\tStar-Sonata\t1\nDead State\tDead-State\t1\nGynoug\tGynoug\t1\nAmagami\tAmagami\t1\nSteal!\tSteal\t1\nRemnants of Skystone\tRemnants-of-Skystone\t1\nPandemonium!\tPandemonium\t1\nOrcs Must Die!\tOrcs-Must-Die\t1\nAidyn Chronicles: The First Mage\tAidyn-Chronicles-The-First-Mage\t1\nRabi-Ribi\tRabi-Ribi\t1\nPax Imperia\tPax-Imperia\t1\nVirtua Cop\tVirtua-Cop\t1\nSymphonic Rain\tSymphonic-Rain\t1\nBattleBlock Theater\tBattleBlock-Theater\t1\nLost Eidolons\tLost-Eidolons\t1\nIrisu Syndrome\tIrisu-Syndrome\t1\nExpeditions: Rome\tExpeditions-Rome\t1\nFighters Destiny\tFighters-Destiny\t1\nPanzer Dragoon Orta\tPanzer-Dragoon-Orta\t1\nHard Time\tHard-Time\t1\nLove Academy\tLove-Academy\t1\nLacey's Flash Games\tLacey-s-Flash-Games\t1\nZombie Exodus\tZombie-Exodus\t1\nCharlie Murder\tCharlie-Murder\t1\nDetective Case and Clown Bot\tDetective-Case-and-Clown-Bot\t1\nAstroneer\tAstroneer\t1\nRobo Rally\tRobo-Rally\t1\nLethal League\tLethal-League\t1\nBloomtown: A Different Story\tBloomtown-A-Different-Story\t1\nBlack Sigil\tBlack-Sigil\t1\nArx Fatalis\tArx-Fatalis\t1\nSlay the Princess\tSlay-the-Princess\t1\nAsheron's Call\tAsheron-s-Call\t1\nSword of the Sea\tSword-of-the-Sea\t1\nLovePlus\tLovePlus\t1\nHer Love in the Force\tHer-Love-in-the-Force\t1\nReigns\tReigns\t1\nRengoku\tRengoku\t1\nTerra Battle\tTerra-Battle\t1\nBeast Master and Prince\tBeast-Master-and-Prince\t1\nMusketeer: Le Sang des Chevaliers\tMusketeer-Le-Sang-des-Chevaliers\t1\nMetal Combat\tMetal-Combat\t1\nPsychic Force\tPsychic-Force\t1\nSir, You Are Being Hunted\tSir-You-Are-Being-Hunted\t1\nToo Human\tToo-Human\t1\nStellar Dawn\tStellar-Dawn\t1\nNeverDead\tNeverDead\t1\nRépublique\tR%C3%A9publique\t1\nVitamin X Evolution\tVitamin-X-Evolution\t1\nOversoul\tOversoul\t1\nCampfire Legends\tCampfire-Legends\t1\nRE: Alistair++\tRE-Alistair\t1\nQueville\tQueville\t1\nLock's Quest\tLock-s-Quest\t1\nTriggerheart Exelica\tTriggerheart-Exelica\t1\nFall from Heaven\tFall-from-Heaven\t1\nHatsukare: Renai Debut Senge!\tHatsukare-Renai-Debut-Senge\t1\nCrush Crush\tCrush-Crush\t1\nSorcery\tSorcery\t1\nBlush Blush\tBlush-Blush\t1\nOkashi na Shima no Peter Pan - Swe...\tOkashi-na-Shima-no-Peter-Pan-Sweet-Never-Land\t1\nBad Medicine: Infectious Teachers\tBad-Medicine-Infectious-Teachers\t1\nTerra Invicta\tTerra-Invicta\t1\nOrder: 1886\tOrder-1886\t1\nTwinBee\tTwinBee\t1\nVVVVVV\tVVVVVV\t1\nKamarathin\tKamarathin\t1\nBeatdown: Fists of Vengeance\tBeatdown-Fists-of-Vengeance\t1\nStormrise\tStormrise\t1\nHell Pie\tHell-Pie\t1\nHow To Date A Magical Girl!\tHow-To-Date-A-Magical-Girl\t1\nNightshade\tNightshade\t1\nDead Head Fred\tDead-Head-Fred\t1\nAlliance Alive\tAlliance-Alive\t1\nAnother Crab's Treasure\tAnother-Crab-s-Treasure\t1\nHenry Hatsworth\tHenry-Hatsworth\t1\nEphemeral Fantasia\tEphemeral-Fantasia\t1\nAsylum - Psychiatry for Abused Cud...\tAsylum-Psychiatry-for-Abused-Cuddly-Toys\t1\nStatopia\tStatopia\t1\nMalifaux\tMalifaux\t1\nYohoho! Puzzle Pirates\tYohoho-Puzzle-Pirates\t1\nHuman Resource Machine\tHuman-Resource-Machine\t1\nJump Force\tJump-Force\t1\nDoko Demo Issyo\tDoko-Demo-Issyo\t1\nEverlasting Summer\tEverlasting-Summer\t1\nFran Bow\tFran-Bow\t1\nX-Blades\tX-Blades\t1\nMadness\tMadness\t1\nFractured Space\tFractured-Space\t1\nMessenger\tMessenger\t1\nInspector Parker\tInspector-Parker\t1\nDengeki Stryker\tDengeki-Stryker\t1\nFortune Summoners\tFortune-Summoners\t1\nMafia42\tMafia42\t1\nFantasy X Runners\tFantasy-X-Runners\t1\nVapour\tVapour\t1\nTwo Worlds\tTwo-Worlds\t1\nPainkiller\tPainkiller\t1\nSword of the Stars\tSword-of-the-Stars\t1\nDark Sector\tDark-Sector\t1\nCrossFire: Rival Factions\tCrossFire-Rival-Factions\t1\nAllegiance\tAllegiance\t1\nMeridian\tMeridian\t1\nInfinite Crisis\tInfinite-Crisis\t1\nBanished\tBanished\t1\nPeriod Cube: Shackles of Amadeus\tPeriod-Cube-Shackles-of-Amadeus\t1\nCold Fear\tCold-Fear\t1\nFausts Alptraum\tFausts-Alptraum\t1\nLost Ark\tLost-Ark\t1\nDreaming Mary\tDreaming-Mary\t1\nLeviathan: The Last Day of the Dec...\tLeviathan-The-Last-Day-of-the-Decade\t1\nAry and the Secret of Seasons\tAry-and-the-Secret-of-Seasons\t1\nAnimal Inspector\tAnimal-Inspector\t1\nPaladin's Quest\tPaladin-s-Quest\t1\nHeart of Darkness\tHeart-of-Darkness\t1\nTorg\tTorg\t1\nJust Shapes & Beats\tJust-Shapes-Beats\t1\nLegendary\tLegendary\t1\nFrontlines\tFrontlines\t1\nHenchman Story\tHenchman-Story\t1\nCity of Love: Paris\tCity-of-Love-Paris\t1\nMordheim\tMordheim\t1\nComix Zone\tComix-Zone\t1\nMOE Can Change\tMOE-Can-Change\t1\nConquer Online\tConquer-Online\t1\nKiss Me on Clover Hill\tKiss-Me-on-Clover-Hill\t1\nTower of Fantasy\tTower-of-Fantasy\t1\nEudemons Online\tEudemons-Online\t1\nKingdom Under Fire\tKingdom-Under-Fire\t1\nSimon the Sorcerer\tSimon-the-Sorcerer\t1\nMidnight Castle\tMidnight-Castle\t1\nPlanetbase\tPlanetbase\t1\nVoices of the Void\tVoices-of-the-Void\t1\nKathy Rain\tKathy-Rain\t1\nStray Gods: The Roleplaying Musica...\tStray-Gods-The-Roleplaying-Musical\t1\nKnight Online\tKnight-Online\t1\nMy Sweet Stalker\tMy-Sweet-Stalker\t1\nSOS\tSOS\t1\nManhunter\tManhunter\t1\nSalt and Sanctuary\tSalt-and-Sanctuary\t1\nBeyond the Beyond\tBeyond-the-Beyond\t1\nEvergrace\tEvergrace\t1\nFae Farm\tFae-Farm\t1\nOffice lovers\tOffice-lovers\t1\nLocoRoco\tLocoRoco\t1\nSword of Etheria/OZ/Chains of Powe...\tSword-of-Etheria-OZ-Chains-of-Power\t1\nPet Society\tPet-Society\t1\nTurrican\tTurrican\t1\nHaven\tHaven\t1\nGolden Treasure: The Great Green\tGolden-Treasure-The-Great-Green\t1\nWilliam and Sly\tWilliam-and-Sly\t1\nTrepang2\tTrepang2\t1\nOn Your Tail\tOn-Your-Tail\t1\nShank\tShank\t1\nBionic Commando\tBionic-Commando\t1\nBurger Shop\tBurger-Shop\t1\nSeal Online\tSeal-Online\t1\nDeca Sports\tDeca-Sports\t1\nWitchSpring\tWitchSpring\t1\nKingdom Rush\tKingdom-Rush\t1\nEarth 2140/2150/2160\tEarth-2140-2150-2160\t1\nPixel Gun 3D\tPixel-Gun-3D\t1\nYanderella\tYanderella\t1\nDragon Ball Fusions\tDragon-Ball-Fusions\t1\nTachyon: The Fringe\tTachyon-The-Fringe\t1\nGetaway\tGetaway\t1\nHypnospace Outlaw\tHypnospace-Outlaw\t1\nSherlock Holmes: Crimes & Punishme...\tSherlock-Holmes-Crimes-Punishments\t1\nRhythm Doctor\tRhythm-Doctor\t1\nVanquish\tVanquish\t1\nDisney Heroes: Battle Mode\tDisney-Heroes-Battle-Mode\t1\nXenowerk\tXenowerk\t1\nNightmare Creatures\tNightmare-Creatures\t1\nVanguard Bandits\tVanguard-Bandits\t1\nWizardry series\tWizardry-series\t1\nOnigiri\tOnigiri\t1\nSuperhot\tSuperhot\t1\nAdventure Bar Story\tAdventure-Bar-Story\t1\nStar Stealing Prince\tStar-Stealing-Prince\t1",
  misc: "Wrestling\tWrestling\t44300\nMisc. Books\tMisc-Books\t26700\nX-overs\tX-overs\t22000\nVocaloid\tVocaloid\t20100\nMisc. Plays/Musicals\tMisc-Plays-Musicals\t17700\nWeb Shows\tWeb-Shows\t14400\nMisc. Tv Shows\tMisc-Tv-Shows\t13500\nMisc. Movies\tMisc-Movies\t10900\nAnime X-overs\tAnime-X-overs\t10700\nMisc. Anime/Manga\tMisc-Anime-Manga\t9900\nMisc. Games\tMisc-Games\t9600\nMythology\tMythology\t5300\nParodies and Spoofs\tParodies-and-Spoofs\t4800\nBook X-overs\tBook-X-overs\t4200\nBuffy X-overs\tBuffy-X-overs\t4200\nMisc. Cartoons\tMisc-Cartoons\t4000\nCartoon X-overs\tCartoon-X-overs\t4000\nGreek Mythology\tGreek-Mythology\t4000\nMisc. Comics\tMisc-Comics\t3500\nSailor Moon X-overs\tSailor-Moon-X-overs\t3000\nGame X-overs\tGame-X-overs\t2900\nManhwa/Korean Comics/만화\tManhwa-Korean-Comics-%EB%A7%8C%ED%99%94\t2500\nRed vs. Blue\tRed-vs-Blue\t2500\nGundam Wing/Sailor Moon\tGundam-Wing-Sailor-Moon\t2400\nManHua/Chinese Comics/漫画\tManHua-Chinese-Comics-%E6%BC%AB%E7%94%BB\t2200\nMarching Band\tMarching-Band\t2000\nRadio Dramas\tRadio-Dramas\t2000\nTV X-overs\tTV-X-overs\t2000\nDigimon/Pokemon\tDigimon-Pokemon\t1300\nMovie X-overs\tMovie-X-overs\t1300\nFinal Fantasy X-overs\tFinal-Fantasy-X-overs\t1100\nDragon Ball Z/Sailor Moon\tDragon-Ball-Z-Sailor-Moon\t1100\nSCP Foundation Mythos\tSCP-Foundation-Mythos\t434\nNorse Mythology\tNorse-Mythology\t427\nHololive\tHololive\t321\nJapanese Mythology\tJapanese-Mythology\t272\nHypnosis Mic/ヒプノシスマイク\tHypnosis-Mic-%E3%83%92%E3%83%97%E3%83%8E%E3%82%B7%E3%82%B9%E3%83%9E%E3%82%A4%E3%82%AF\t234\nWelcome to Night Vale\tWelcome-to-Night-Vale\t191\nEgyptian Mythology\tEgyptian-Mythology\t161\nSanrio\tSanrio\t103\n17776/What Football Will Look Like...\t17776-What-Football-Will-Look-Like-in-the-Future\t98\nFinnish Mythology\tFinnish-Mythology\t38\nCanaanite Mythology\tCanaanite-Mythology\t37\nEstonian Mythology\tEstonian-Mythology\t29",
  movie: "Star Wars\tStar-Wars\t61300\nAvengers\tAvengers\t52400\nPirates of the Caribbean\tPirates-of-the-Caribbean\t20400\nHow to Train Your Dragon\tHow-to-Train-Your-Dragon\t19700\nX-Men: The Movie\tX-Men-The-Movie\t18500\nHigh School Musical\tHigh-School-Musical\t17700\nRise of the Guardians\tRise-of-the-Guardians\t14200\nStar Trek: 2009\tStar-Trek-2009\t14100\nFrozen\tFrozen\t12800\nThor\tThor\t12400\nLabyrinth\tLabyrinth\t10000\nCaptain America\tCaptain-America\t7700\nPitch Perfect\tPitch-Perfect\t7500\nTransformers\tTransformers\t7500\nNewsies\tNewsies\t7100\nBatman Begins/Dark Knight\tBatman-Begins-Dark-Knight\t6800\nCamp Rock\tCamp-Rock\t6400\nZootopia\tZootopia\t6100\nKung Fu Panda\tKung-Fu-Panda\t5400\nLion King\tLion-King\t5000\nTangled\tTangled\t4300\nDescendants, 2015\tDescendants-2015\t4000\nInception\tInception\t3600\nAliens/Predator\tAliens-Predator\t3500\nBig Hero 6\tBig-Hero-6\t3400\nMatrix\tMatrix\t3300\nFast and the Furious\tFast-and-the-Furious\t3200\nTitanic\tTitanic\t3000\nSweeney Todd\tSweeney-Todd\t2900\nGodzilla\tGodzilla\t2800\nJurassic Park\tJurassic-Park\t2800\nAlice in Wonderland, 2010\tAlice-in-Wonderland-2010\t2700\nWreck-It Ralph\tWreck-It-Ralph\t2600\nJames Bond\tJames-Bond\t2600\nAlpha and Omega\tAlpha-and-Omega\t2300\nCovenant\tCovenant\t2200\nBeauty and the Beast\tBeauty-and-the-Beast\t2200\nSky High\tSky-High\t2000\nCars\tCars\t2000\nKing Arthur\tKing-Arthur\t2000\nSherlock Holmes\tSherlock-Holmes\t1900\nGuardians of the Galaxy\tGuardians-of-the-Galaxy\t1900\nRio\tRio\t1900\nNightmare Before Christmas\tNightmare-Before-Christmas\t1800\nPhantom of the Opera\tPhantom-of-the-Opera\t1800\nMummy\tMummy\t1800\nToy Story\tToy-Story\t1700\nPitch Black/Chronicles of Riddick\tPitch-Black-Chronicles-of-Riddick\t1700\nMoulin Rouge\tMoulin-Rouge\t1700\nLost Boys\tLost-Boys\t1600\nFantastic Beasts and Where to Find...\tFantastic-Beasts-and-Where-to-Find-Them\t1600\nAvatar\tAvatar\t1600\nSilence of the Lambs/Hannibal/Red ...\tSilence-of-the-Lambs-Hannibal-Red-Dragon-Hannibal-Rising\t1500\nVan Helsing\tVan-Helsing\t1500\nMighty Ducks\tMighty-Ducks\t1500\nIncredibles\tIncredibles\t1500\nAlexander\tAlexander\t1500\nAladdin\tAladdin\t1400\nJust My Luck\tJust-My-Luck\t1400\nSound of Music\tSound-of-Music\t1400\nTreasure Planet\tTreasure-Planet\t1400\nUnderworld\tUnderworld\t1400\nMegamind\tMegamind\t1400\nLittle Mermaid\tLittle-Mermaid\t1400\nFour Brothers\tFour-Brothers\t1400\nPeter Pan\tPeter-Pan\t1300\nBoondock Saints\tBoondock-Saints\t1300\nSuperman\tSuperman\t1300\nIce Age\tIce-Age\t1300\nA Nightmare on Elm Street\tA-Nightmare-on-Elm-Street\t1300\nShrek\tShrek\t1300\nRocky Horror\tRocky-Horror\t1200\nBack to the Future\tBack-to-the-Future\t1200\nSaw\tSaw\t1100\nPrincess Diaries\tPrincess-Diaries\t1100\nRepo! The Genetic Opera\tRepo-The-Genetic-Opera\t1100\nTron\tTron\t1000\nLand Before Time\tLand-Before-Time\t1000\nK-Pop Demon Hunters\tK-Pop-Demon-Hunters\t981\nBrokeback Mountain\tBrokeback-Mountain\t977\nTroy, 2004\tTroy-2004\t976\nBreakfast Club\tBreakfast-Club\t961\nHalloween\tHalloween\t960\nSuicide Squad\tSuicide-Squad\t957\nPacific Rim\tPacific-Rim\t952\nNational Treasure\tNational-Treasure\t950\nMulan\tMulan\t945\nIT\tIT\t942\nStand By Me\tStand-By-Me\t931\nTinkerbell\tTinkerbell\t927\nTrolls\tTrolls\t920\nEncanto\tEncanto\t919\nTerminator\tTerminator\t917\nResident Evil series\tResident-Evil-series\t901\nSchool of Rock\tSchool-of-Rock\t855\nDespicable Me\tDespicable-Me\t847\nBalto\tBalto\t835\n9\t9\t828\nMonsters Inc.\tMonsters-Inc\t827\nAcross the Universe, 2007\tAcross-the-Universe-2007\t827\nIndiana Jones\tIndiana-Jones\t818\nMaleficent\tMaleficent\t818\nLXG\tLXG\t801\nFantastic 4\tFantastic-4\t797\nNight at the Museum\tNight-at-the-Museum\t740\nScream\tScream\t731\nZombies\tZombies\t714\nBrave, 2012\tBrave-2012\t705\nGreat Mouse Detective\tGreat-Mouse-Detective\t698\nRed Eye\tRed-Eye\t684\nKingsman: The Secret Service\tKingsman-The-Secret-Service\t683\nA Cinderella Story\tA-Cinderella-Story\t661\nGhostbusters\tGhostbusters\t656\nMission: Impossible\tMission-Impossible\t647\nDead Poets Society\tDead-Poets-Society\t633\nAddams Family\tAddams-Family\t627\nCinderella\tCinderella\t624\nFriday the 13th\tFriday-the-13th\t618\nBatman, 1989\tBatman-1989\t611\nHotel Transylvania\tHotel-Transylvania\t609\nCorpse Bride\tCorpse-Bride\t608\nHunchback of Notre Dame\tHunchback-of-Notre-Dame\t597\nLemonade Mouth\tLemonade-Mouth\t597\nBlade\tBlade\t591\nInside Out\tInside-Out\t590\nDawn of the Dead\tDawn-of-the-Dead\t580\n13 Tzameti\t13-Tzameti\t572\nMeet the Robinsons\tMeet-the-Robinsons\t559\nChild's Play\tChild-s-Play\t525\nCoco\tCoco\t524\nx-men\tx-men\t522\nBattle Royale\tBattle-Royale\t521\nPrincess and the Frog\tPrincess-and-the-Frog\t516\nHairspray\tHairspray\t516\nConstantine\tConstantine\t512\nSing, 2016\tSing-2016\t500\nFinal Destination\tFinal-Destination\t489\nPearl Harbor\tPearl-Harbor\t481\nFinding Nemo\tFinding-Nemo\t471\nBarbie\tBarbie\t469\nA-Team\tA-Team\t463\nOnce Upon a Time in Mexico\tOnce-Upon-a-Time-in-Mexico\t461\nEdward Scissorhands\tEdward-Scissorhands\t456\nDracula\tDracula\t454\nAlice in Wonderland\tAlice-in-Wonderland\t454\nBolt\tBolt\t451\nBourne series\tBourne-series\t450\nA Walk to Remember\tA-Walk-to-Remember\t448\nWALL-E\tWALL-E\t448\nPatriot\tPatriot\t448\nWizard of Oz\tWizard-of-Oz\t444\nA Bugs Life\tA-Bugs-Life\t435\nMary Poppins\tMary-Poppins\t426\nOcean's 11\tOcean-s-11\t422\nPocahontas\tPocahontas\t418\nMan From U.N.C.L.E.\tMan-From-U-N-C-L-E\t418\nNow You See Me\tNow-You-See-Me\t412\nAnastasia\tAnastasia\t409\n101/102 Dalmatians\t101-102-Dalmatians\t404\nStep Up\tStep-Up\t386\nInglourious Basterds\tInglourious-Basterds\t384\nMadagascar\tMadagascar\t383\nPlanet of the Apes\tPlanet-of-the-Apes\t370\nRing, 1998\tRing-1998\t361\nMad Max\tMad-Max\t354\n13 Ghosts\t13-Ghosts\t353\nHercules\tHercules\t352\nMoana\tMoana\t347\nMonsters vs. Aliens\tMonsters-vs-Aliens\t346\nCrow\tCrow\t337\nMaster and Commander\tMaster-and-Commander\t331\nJungle Book\tJungle-Book\t330\nSecret Window\tSecret-Window\t325\nSnow White and the Seven Dwarfs\tSnow-White-and-the-Seven-Dwarfs\t321\nGrease\tGrease\t320\nRoad to Eldorado\tRoad-to-Eldorado\t316\nBlack Panther\tBlack-Panther\t312\nPrince of Persia\tPrince-of-Persia\t311\nFight Club\tFight-Club\t310\nSleeping Beauty\tSleeping-Beauty\t306\nZombieland\tZombieland\t304\nKing Kong\tKing-Kong\t304\nMen In Black\tMen-In-Black\t303\nMoon Child\tMoon-Child\t301\nCruel Intentions\tCruel-Intentions\t301\nHellraiser\tHellraiser\t300\nLego Movie\tLego-Movie\t297\nSt. Trinian's\tSt-Trinian-s\t295\nSnow White and the Huntsman\tSnow-White-and-the-Huntsman\t292\nSpider-Man: Into the Spider-Verse\tSpider-Man-Into-the-Spider-Verse\t289\nBollywood\tBollywood\t288\nSorcerer's Apprentice, 2010\tSorcerer-s-Apprentice-2010\t288\nHorton Hears a Who\tHorton-Hears-a-Who\t288\n10 Things I Hate About You\t10-Things-I-Hate-About-You\t284\nVelvet Goldmine\tVelvet-Goldmine\t284\nOver the Hedge\tOver-the-Hedge\t282\nDoctor Strange\tDoctor-Strange\t281\nBook of Life\tBook-of-Life\t279\nEpic\tEpic\t279\nLittle Vampire, 2000\tLittle-Vampire-2000\t276\nTop Gun\tTop-Gun\t267\nGladiator\tGladiator\t267\nVenom\tVenom\t264\nFright Night\tFright-Night\t261\nBatman v Superman: Dawn of Justice\tBatman-v-Superman-Dawn-of-Justice\t261\nEvil Dead/Army of Darkness\tEvil-Dead-Army-of-Darkness\t258\nTarzan\tTarzan\t248\nBeetlejuice\tBeetlejuice\t247\nWest Side Story\tWest-Side-Story\t246\nPrince of Egypt\tPrince-of-Egypt\t243\nCasper\tCasper\t242\nPrincess Bride\tPrincess-Bride\t238\nEragon\tEragon\t232\nCheaper by the Dozen\tCheaper-by-the-Dozen\t231\nMean Girls\tMean-Girls\t230\nTexas Chainsaw Massacre\tTexas-Chainsaw-Massacre\t230\nMamma Mia!\tMamma-Mia\t229\nLast of the Mohicans\tLast-of-the-Mohicans\t229\nHeathers\tHeathers\t229\nStrange Magic\tStrange-Magic\t225\nWho Framed Roger Rabbit\tWho-Framed-Roger-Rabbit\t225\nSanta Clause\tSanta-Clause\t224\nSaving Private Ryan\tSaving-Private-Ryan\t223\nAnnie\tAnnie\t216\nEnchanted\tEnchanted\t214\nKill Bill\tKill-Bill\t214\nWonder Woman\tWonder-Woman\t213\nLuca, 2021\tLuca-2021\t211\nBad Guys\tBad-Guys\t210\nG.I. Joe: The Rise of Cobra\tG-I-Joe-The-Rise-of-Cobra\t210\nKarate Kid\tKarate-Kid\t210\nSecret of Moonacre\tSecret-of-Moonacre\t207\nA Goofy Movie\tA-Goofy-Movie\t206\nJumper\tJumper\t204\nDirty Dancing\tDirty-Dancing\t203\nA Knight's Tale\tA-Knight-s-Tale\t203\nExpendables\tExpendables\t201\nEver After\tEver-After\t201\nDeath Sentence\tDeath-Sentence\t201\nSandlot\tSandlot\t200\nShe's the Man\tShe-s-the-Man\t199\nI Am Number Four\tI-Am-Number-Four\t196\nJupiter Ascending\tJupiter-Ascending\t192\nGinger Snaps\tGinger-Snaps\t192\nOsmosis Jones\tOsmosis-Jones\t192\nDistrict 9\tDistrict-9\t189\nKevin Smith\tKevin-Smith\t188\nKingdom of Heaven\tKingdom-of-Heaven\t186\nSpirit\tSpirit\t182\nOutsiders, 1983\tOutsiders-1983\t180\nPrincess Protection Program\tPrincess-Protection-Program\t180\nDogma\tDogma\t177\nLady and the Tramp\tLady-and-the-Tramp\t176\nDark Shadows\tDark-Shadows\t175\nLilo & Stitch\tLilo-Stitch\t171\nBambi, 1942\tBambi-1942\t170\nEagle, 2011\tEagle-2011\t169\nJennifer's Body\tJennifer-s-Body\t169\nCarrie\tCarrie\t168\nCharlie's Angels: The Movie\tCharlie-s-Angels-The-Movie\t167\nGodfather\tGodfather\t167\nAll Dogs go to Heaven\tAll-Dogs-go-to-Heaven\t166\nDie Hard\tDie-Hard\t166\nChicago!\tChicago\t166\nFaculty\tFaculty\t166\nEscape from NY/LA\tEscape-from-NY-LA\t164\nChildren of the Corn\tChildren-of-the-Corn\t164\nMusic Man, 1962\tMusic-Man-1962\t163\nHansel & Gretel\tHansel-Gretel\t163\nRobin Hood: Prince of Thieves\tRobin-Hood-Prince-of-Thieves\t162\nRango\tRango\t162\nPush\tPush\t162\n28 Days Later\t28-Days-Later\t160\nJohn Wick\tJohn-Wick\t157\nAnt-Man\tAnt-Man\t157\n10,000 BC\t10-000-BC\t155\nTeen Beach Movie\tTeen-Beach-Movie\t154\nPuss in Boots, 2011\tPuss-in-Boots-2011\t153\nHocus Pocus\tHocus-Pocus\t150\nRomantics\tRomantics\t149\nHills Have Eyes\tHills-Have-Eyes\t148\nLegend of the Guardians: The Owls ...\tLegend-of-the-Guardians-The-Owls-of-Ga-Hoole\t145\nPrometheus, 2012\tPrometheus-2012\t143\nDragon Heart\tDragon-Heart\t142\nJeepers Creepers\tJeepers-Creepers\t142\nVillage\tVillage\t141\n3 Ninjas\t3-Ninjas\t140\nA Clockwork Orange\tA-Clockwork-Orange\t140\nCrimson Peak\tCrimson-Peak\t139\nBrother Bear\tBrother-Bear\t138\nOliver & Company\tOliver-Company\t137\nMonty Python\tMonty-Python\t137\nRed Canyon, 2008\tRed-Canyon-2008\t136\nSwan Princess\tSwan-Princess\t134\nGreatest Showman\tGreatest-Showman\t131\nOld Guard, 2020\tOld-Guard-2020\t131\nRemember the Titans\tRemember-the-Titans\t130\nRe-Animator\tRe-Animator\t129\nTitan A.E.\tTitan-A-E\t129\nNotebook\tNotebook\t128\nHappy Feet\tHappy-Feet\t128\nWar Horse\tWar-Horse\t127\nDark Crystal\tDark-Crystal\t126\nA.I.\tA-I\t126\nCroods\tCroods\t126\nLegion\tLegion\t124\nBlade Runner\tBlade-Runner\t123\nBlues Brothers\tBlues-Brothers\t123\nDoom\tDoom\t122\nOz the Great and Powerful\tOz-the-Great-and-Powerful\t119\nDiary of a Wimpy Kid\tDiary-of-a-Wimpy-Kid\t119\nYoung Guns\tYoung-Guns\t118\nHow the Grinch Stole Christmas\tHow-the-Grinch-Stole-Christmas\t117\nDonnie Darko\tDonnie-Darko\t115\nRocky\tRocky\t115\nRemember Me\tRemember-Me\t113\nAnother Cinderella Story\tAnother-Cinderella-Story\t113\nHangover\tHangover\t113\nJumanji\tJumanji\t112\nDredd\tDredd\t112\nTremors\tTremors\t112\nHouse of Wax\tHouse-of-Wax\t112\nBatman: Under the Red Hood\tBatman-Under-the-Red-Hood\t111\nMask, 1994\tMask-1994\t110\nHaunting in Connecticut\tHaunting-in-Connecticut\t109\nSucker Punch\tSucker-Punch\t108\nBrave Little Toaster\tBrave-Little-Toaster\t108\nDevil's Carnival\tDevil-s-Carnival\t107\nLast Unicorn\tLast-Unicorn\t107\nHome Alone\tHome-Alone\t107\nRatatouille\tRatatouille\t107\nSuper 8\tSuper-8\t107\nUp\tUp\t107\nLove Actually\tLove-Actually\t107\nQuest for Camelot\tQuest-for-Camelot\t103\n(500) Days of Summer\t500-Days-of-Summer\t103\nShark Tale\tShark-Tale\t103\nFox and the Hound\tFox-and-the-Hound\t103\nJaws\tJaws\t102\nJoker\tJoker\t102\nChicken Run\tChicken-Run\t101\nSpy Kids\tSpy-Kids\t100\nCaptain Marvel\tCaptain-Marvel\t98\nDay After Tomorrow\tDay-After-Tomorrow\t97\nParaNorman\tParaNorman\t97\nAstro Boy\tAstro-Boy\t97\nRace to Witch Mountain\tRace-to-Witch-Mountain\t97\nReign Of Fire\tReign-Of-Fire\t97\nBring it On\tBring-it-On\t96\nPinocchio\tPinocchio\t96\nEquilibrium\tEquilibrium\t96\nHouse of 1000 Corpses/Devil's Reje...\tHouse-of-1000-Corpses-Devil-s-Rejects\t96\nBee Movie\tBee-Movie\t96\nBrothers Grimm\tBrothers-Grimm\t94\nCloudy with a Chance of Meatballs\tCloudy-with-a-Chance-of-Meatballs\t93\nGnomeo & Juliet\tGnomeo-Juliet\t92\nBlack Swan, 2010\tBlack-Swan-2010\t91\nHaunted Mansion\tHaunted-Mansion\t90\nTeen Wolf\tTeen-Wolf\t89\nConjuring\tConjuring\t89\nRobocop\tRobocop\t89\nTombstone\tTombstone\t88\nDescendants\tDescendants\t87\nVirgin Suicides\tVirgin-Suicides\t87\nOrphan\tOrphan\t86\nTurning Red\tTurning-Red\t86\nPan's Labyrinth\tPan-s-Labyrinth\t86\nThing\tThing\t86\nHome\tHome\t86\nPsycho\tPsycho\t86\nWarrior, 2011\tWarrior-2011\t85\nGreen Street Hooligans\tGreen-Street-Hooligans\t85\nWelcome to Hell, 2013\tWelcome-to-Hell-2013\t85\nOnward\tOnward\t85\nLet Me In, 2010\tLet-Me-In-2010\t85\nHunger\tHunger\t84\nSecret of NIMH\tSecret-of-NIMH\t84\nKiss Kiss Bang Bang\tKiss-Kiss-Bang-Bang\t83\nGoonies\tGoonies\t83\n3:10 to Yuma, 2007\t3-10-to-Yuma-2007\t83\nDark City\tDark-City\t83\nMerlin\tMerlin\t82\nStarstruck, 2010\tStarstruck-2010\t82\nMiracle\tMiracle\t82\nNinja Assassin\tNinja-Assassin\t81\nFinal Fantasy: Spirits Within\tFinal-Fantasy-Spirits-Within\t81\nSigns\tSigns\t81\nHot Fuzz\tHot-Fuzz\t81\nRaya and the Last Dragon\tRaya-and-the-Last-Dragon\t81\nProposal, 2009\tProposal-2009\t81\nShazam!\tShazam\t80\nBallerina/Leap!\tBallerina-Leap\t80\nChronicle\tChronicle\t80\nPuppet Master\tPuppet-Master\t80\nClash of the Titans, 2010\tClash-of-the-Titans-2010\t80\nAristocats\tAristocats\t80\nLogan\tLogan\t79\nSplit\tSplit\t79\nReservoir Dogs\tReservoir-Dogs\t79\nZero Day\tZero-Day\t79\nLords of Dogtown\tLords-of-Dogtown\t78\nSWAT\tSWAT\t78\nBraveheart\tBraveheart\t78\nCloverfield\tCloverfield\t78\nTen Inch Hero\tTen-Inch-Hero\t77\nPriest, 1994\tPriest-1994\t77\nSpace Jam\tSpace-Jam\t77\nxXx\txXx\t76\nAdventures of Sharkboy and Lavagir...\tAdventures-of-Sharkboy-and-Lavagirl\t75\nShadow, 1994\tShadow-1994\t75\nSchindler's List\tSchindler-s-List\t74\nGhost Rider\tGhost-Rider\t74\nRudolph the Red Nosed Reindeer\tRudolph-the-Red-Nosed-Reindeer\t74\nElemental, 2023\tElemental-2023\t74\nZenon\tZenon\t74\nMirrorMask\tMirrorMask\t73\n300\t300\t73\n10.5/Apocalypse\t10-5-Apocalypse\t73\nBlair Witch Project\tBlair-Witch-Project\t72\nAustin Powers\tAustin-Powers\t72\nThree Musketeers\tThree-Musketeers\t72\nLoving Annabelle\tLoving-Annabelle\t72\nD.E.B.S.\tD-E-B-S\t72\nJuno\tJuno\t71\nElektra\tElektra\t71\nMurder by Numbers\tMurder-by-Numbers\t70\nFrankenweenie\tFrankenweenie\t70\nSinbad: Legend of the Seven Seas\tSinbad-Legend-of-the-Seven-Seas\t70\nFinding Neverland\tFinding-Neverland\t70\nWinnie the Pooh\tWinnie-the-Pooh\t70\nCenter Stage\tCenter-Stage\t69\nA Monster in Paris\tA-Monster-in-Paris\t69\nYours, Mine, and Ours\tYours-Mine-and-Ours\t69\nGattaca\tGattaca\t69\nMagnificent Seven\tMagnificent-Seven\t69\nLegend, 1985\tLegend-1985\t69\nIndependence Day\tIndependence-Day\t69\nAugust Rush\tAugust-Rush\t68\nKeith\tKeith\t68\nSpider-Man: No Way Home\tSpider-Man-No-Way-Home\t68\nAn American Tail\tAn-American-Tail\t68\nFlushed Away\tFlushed-Away\t68\nOmen\tOmen\t68\nPurge, 2013\tPurge-2013\t67\nValentine's Day, 2010\tValentine-s-Day-2010\t66\nHalloweentown\tHalloweentown\t66\nIn a Savage Land\tIn-a-Savage-Land\t65\nGood Witch\tGood-Witch\t65\nWanted, 2008\tWanted-2008\t65\nDracula Untold\tDracula-Untold\t64\nRed Riding Hood, 2011\tRed-Riding-Hood-2011\t64\nFerris Bueller's Day Off\tFerris-Bueller-s-Day-Off\t64\nSurf's Up\tSurf-s-Up\t64\nStardust\tStardust\t64\nGhost Ship\tGhost-Ship\t63\nStarship Troopers\tStarship-Troopers\t63\nNapoleon Dynamite\tNapoleon-Dynamite\t63\nLawless\tLawless\t62\nRed\tRed\t62\nReal Steel\tReal-Steel\t62\nRed, White & Royal Blue\tRed-White-Royal-Blue\t62\nParanormal Activity\tParanormal-Activity\t61\nSky Captain and the World of Tomor...\tSky-Captain-and-the-World-of-Tomorrow\t61\nLet the Right One In, 2008\tLet-the-Right-One-In-2008\t61\nFrom Hell\tFrom-Hell\t61\nPacifier\tPacifier\t61\nWarriors\tWarriors\t60\nGrudge\tGrudge\t59\nFinal Fantasy: Advent Children\tFinal-Fantasy-Advent-Children\t59\nLetters to Juliet\tLetters-to-Juliet\t59\nAmerican Pie\tAmerican-Pie\t59\nHook\tHook\t58\nRed Dawn\tRed-Dawn\t58\nInterstellar\tInterstellar\t58\nWallace and Gromit\tWallace-and-Gromit\t58\nGreen Mile\tGreen-Mile\t57\nShelter\tShelter\t57\nPulp Fiction\tPulp-Fiction\t57\n2012\t2012\t57\nAtlantis: The Lost Empire\tAtlantis-The-Lost-Empire\t56\nGremlins\tGremlins\t56\nGreen Hornet\tGreen-Hornet\t56\nSecret of Kells\tSecret-of-Kells\t56\nRobin Hood, 1973\tRobin-Hood-1973\t56\nChocolat, 2000\tChocolat-2000\t55\nSunshine, 2007\tSunshine-2007\t55\nCabin in the Woods\tCabin-in-the-Woods\t55\n17 Again\t17-Again\t55\nIron Giant\tIron-Giant\t55\nBodyguard, 1992\tBodyguard-1992\t54\nPoet\tPoet\t54\nDaybreakers\tDaybreakers\t54\nLone Ranger\tLone-Ranger\t53\nEdge of Tomorrow\tEdge-of-Tomorrow\t53\nSecret Life of Pets\tSecret-Life-of-Pets\t53\nA Little Princess\tA-Little-Princess\t53\nFirebreather\tFirebreather\t53\nDinosaur\tDinosaur\t53\nBend it Like Beckham\tBend-it-Like-Beckham\t52\nTwister\tTwister\t52\nStuart Little\tStuart-Little\t52\nPirates! Band of Misfits\tPirates-Band-of-Misfits\t52\nJack the Giant Slayer\tJack-the-Giant-Slayer\t52\nCats Don't Dance\tCats-Don-t-Dance\t52\nArmageddon\tArmageddon\t52\nMan in the Iron Mask\tMan-in-the-Iron-Mask\t51\nBilly Elliot\tBilly-Elliot\t51\nKnockaround Guys\tKnockaround-Guys\t51\nMatilda\tMatilda\t51\nBlack Widow\tBlack-Widow\t51\nSpeed Racer\tSpeed-Racer\t50\nMy Fair Lady\tMy-Fair-Lady\t50\nGreat Gatsby\tGreat-Gatsby\t50\nZoom\tZoom\t50\nImagine Me & You\tImagine-Me-You\t49\nRoom, 2003\tRoom-2003\t49\nSpecies\tSpecies\t49\nCourageous\tCourageous\t49\nEmperor's New Groove\tEmperor-s-New-Groove\t49\nWish\tWish\t49\nSuper Mario Bros.\tSuper-Mario-Bros\t48\nNever Been Kissed, 1999\tNever-Been-Kissed-1999\t48\nKing's Speech\tKing-s-Speech\t48\nThunderbolts*\tThunderbolts\t48\nDjango Unchained\tDjango-Unchained\t48\nBreakfast at Tiffany's\tBreakfast-at-Tiffany-s\t47\nIn Time\tIn-Time\t47\nProfessional\tProfessional\t47\nFrom Dusk Till Dawn\tFrom-Dusk-Till-Dawn\t47\nTakers\tTakers\t47\nP2\tP2\t47\n2001: A Space Odyssey\t2001-A-Space-Odyssey\t47\nHome on the Range\tHome-on-the-Range\t47\nGamera\tGamera\t46\nHugo\tHugo\t46\n13th Warrior\t13th-Warrior\t46\nForrest Gump\tForrest-Gump\t46\nQuills\tQuills\t46\n100 Days with Mr. Arrogant\t100-Days-with-Mr-Arrogant\t45\nSerenity\tSerenity\t45\nScarface\tScarface\t45\nCursed\tCursed\t44\nBoy, 2016\tBoy-2016\t44\nOlympus Has Fallen\tOlympus-Has-Fallen\t44\nDeparted\tDeparted\t44\nGangs of New York\tGangs-of-New-York\t44\nCoyote Ugly\tCoyote-Ugly\t44\nGrown Ups, 2010\tGrown-Ups-2010\t44\nBecoming Jane\tBecoming-Jane\t44\nCrows ZERO\tCrows-ZERO\t44\nTrainspotting\tTrainspotting\t44\nHidalgo\tHidalgo\t44\nProof of Life\tProof-of-Life\t44\nSkinwalkers\tSkinwalkers\t44\nGone In 60 Seconds\tGone-In-60-Seconds\t43\nMiss Congeniality\tMiss-Congeniality\t43\nRambo series\tRambo-series\t43\n28 Weeks Later\t28-Weeks-Later\t43\nShaun of the Dead\tShaun-of-the-Dead\t42\nSwing Kids\tSwing-Kids\t42\nTalented Mr Ripley\tTalented-Mr-Ripley\t42\nNeverending Story\tNeverending-Story\t42\nThis Means War\tThis-Means-War\t42\nWolfman, 2010\tWolfman-2010\t42\nBuckaroo Banzai\tBuckaroo-Banzai\t42\nI Know What You Did Last Summer\tI-Know-What-You-Did-Last-Summer\t42\nCloud Atlas\tCloud-Atlas\t42\nMy Girl\tMy-Girl\t41\nSnowpiercer\tSnowpiercer\t41\nAtonement\tAtonement\t41\nIt's a Wonderful Life\tIt-s-a-Wonderful-Life\t41\nRobin Hood, 2010\tRobin-Hood-2010\t41\nStargate\tStargate\t41\nCats & Dogs\tCats-Dogs\t41\nAustralia\tAustralia\t40\nOnly Lovers Left Alive\tOnly-Lovers-Left-Alive\t40\nNever Back Down\tNever-Back-Down\t40\nCold Mountain\tCold-Mountain\t40\nLast Samurai\tLast-Samurai\t40\nCasablanca\tCasablanca\t39\nSon of Batman\tSon-of-Batman\t39\nAmerican Outlaws\tAmerican-Outlaws\t39\nPokemon Detective Pikachu\tPokemon-Detective-Pikachu\t39\nLethal Weapon\tLethal-Weapon\t39\nGlory\tGlory\t39\nAmerican Psycho\tAmerican-Psycho\t39\nEloise at Christmastime/the Plaza\tEloise-at-Christmastime-the-Plaza\t39\nOcean's Eight\tOcean-s-Eight\t39\nRaid: Redemption\tRaid-Redemption\t38\nCyberbully\tCyberbully\t38\nWild Child\tWild-Child\t38\nCraft\tCraft\t38\nSinister\tSinister\t38\nTruman Show\tTruman-Show\t38\nAquaman\tAquaman\t38\nProject Hail Mary\tProject-Hail-Mary\t38\nPompeii\tPompeii\t37\nBatman, 2022\tBatman-2022\t37\nArthur Christmas\tArthur-Christmas\t37\nParent Trap\tParent-Trap\t37\nDay the Earth Stood Still\tDay-the-Earth-Stood-Still\t37\nDrop Dead Fred\tDrop-Dead-Fred\t37\nFifth Element\tFifth-Element\t37\nShape of Water\tShape-of-Water\t37\nJohn Carter\tJohn-Carter\t37\n十全九美\t%E5%8D%81%E5%85%A8%E4%B9%9D%E7%BE%8E\t36\nChicken Little\tChicken-Little\t36\nKubo and the Two Strings\tKubo-and-the-Two-Strings\t36\nTristan + Isolde\tTristan-Isolde\t36\nPublic Enemies\tPublic-Enemies\t36\nCheetah Girls\tCheetah-Girls\t36\nMr. & Mrs. Smith\tMr-Mrs-Smith\t36\nMy Soul to Take\tMy-Soul-to-Take\t36\nSpectacular!\tSpectacular\t35\nHomeward Bound\tHomeward-Bound\t35\nRock Dog\tRock-Dog\t35\nSilver Linings Playbook\tSilver-Linings-Playbook\t35\nBlades of Glory\tBlades-of-Glory\t35\nPenelope\tPenelope\t34\nEnder's Game\tEnder-s-Game\t34\nThumbelina\tThumbelina\t34\nGalaxy Quest\tGalaxy-Quest\t34\nGossip\tGossip\t34\nUnknown\tUnknown\t34\nOthers, 2001\tOthers-2001\t34\nSave the Last Dance\tSave-the-Last-Dance\t34\nTrue Romance\tTrue-Romance\t33\nSweet Home Alabama\tSweet-Home-Alabama\t33\nThirteen\tThirteen\t33\nBoxtrolls\tBoxtrolls\t33\nRocknRolla\tRocknRolla\t33\nLawrence of Arabia\tLawrence-of-Arabia\t33\nWhat A Girl Wants\tWhat-A-Girl-Wants\t33\nHancock\tHancock\t33\nCast Away\tCast-Away\t33\nGettysburg\tGettysburg\t33\nThird Star\tThird-Star\t33\nKing Arthur: Legend of the Sword\tKing-Arthur-Legend-of-the-Sword\t33\nDolphin Tale\tDolphin-Tale\t33\nAliens in the Attic\tAliens-in-the-Attic\t32\nSupergirl\tSupergirl\t32\nDino King\tDino-King\t32\nElysium\tElysium\t32\nJourney to the Center of the Earth...\tJourney-to-the-Center-of-the-Earth-2008\t32\nRuby Gillman, Teenage Kraken\tRuby-Gillman-Teenage-Kraken\t32\nBloomington\tBloomington\t32\nDracula 2000\tDracula-2000\t32\nTrue Grit, 2010\tTrue-Grit-2010\t32\nNiñas Mal\tNi%C3%B1as-Mal\t31\nSpies in Disguise\tSpies-in-Disguise\t31\nNow You See It...\tNow-You-See-It\t31\nShutter Island\tShutter-Island\t31\nEternals\tEternals\t31\nBlue Lagoon\tBlue-Lagoon\t31\nMinutemen\tMinutemen\t31\nLittle Miss Sunshine\tLittle-Miss-Sunshine\t30\nButterfly Effect\tButterfly-Effect\t30\nE.T.: The Extra-Terrestrial\tE-T-The-Extra-Terrestrial\t30\nBill & Ted's Excellent Adventure/B...\tBill-Ted-s-Excellent-Adventure-Bogus-Journey\t30\n'Burbs\tBurbs\t30\nKate and Leopold\tKate-and-Leopold\t30\nAttack the Block\tAttack-the-Block\t30\n16 Wishes\t16-Wishes\t30\nHistory Boys\tHistory-Boys\t30\nA Crime\tA-Crime\t30\nRock of Ages\tRock-of-Ages\t30\nCrazy, Stupid, Love.\tCrazy-Stupid-Love\t30\nNanny McPhee\tNanny-McPhee\t30\n.45\t45\t30\nBeastly\tBeastly\t30\nVampire Clan\tVampire-Clan\t30\nKong: Skull Island\tKong-Skull-Island\t30\nCrouching Tiger, Hidden Dragon\tCrouching-Tiger-Hidden-Dragon\t30\nPlanet 51\tPlanet-51\t30\nFantasia\tFantasia\t29\nFootloose\tFootloose\t29\nDumbo\tDumbo\t29\nHouse on Haunted Hill\tHouse-on-Haunted-Hill\t29\nFury\tFury\t29\nWe're Back! A Dinosaur's Story\tWe-re-Back-A-Dinosaur-s-Story\t29\nJohn Tucker Must Die\tJohn-Tucker-Must-Die\t29\nChappie\tChappie\t29\nTaken\tTaken\t29\nPretty in Pink\tPretty-in-Pink\t29\nSingin' in the Rain\tSingin-in-the-Rain\t29\nMinority Report\tMinority-Report\t29\nWolfwalkers\tWolfwalkers\t29\nCollateral\tCollateral\t29\nFree Willy\tFree-Willy\t29\nRush Hour\tRush-Hour\t29\nLeap Year\tLeap-Year\t29\nSong of the Sea\tSong-of-the-Sea\t28\nLittle Giants\tLittle-Giants\t28\nAngus, Thongs and Perfect Snogging\tAngus-Thongs-and-Perfect-Snogging\t28\nSword in the Stone\tSword-in-the-Stone\t28\nMy Bloody Valentine\tMy-Bloody-Valentine\t28\nPicture Perfect\tPicture-Perfect\t28\nSnatch\tSnatch\t28\n27 Dresses\t27-Dresses\t28\nWillard\tWillard\t28\nMummy, 2017\tMummy-2017\t28\nWorld War Z\tWorld-War-Z\t27\nYin-Yang Master: Dream of Eternity\tYin-Yang-Master-Dream-of-Eternity\t27\nLEGO Batman Movie\tLEGO-Batman-Movie\t27\n12 Monkeys\t12-Monkeys\t27\nBoys Love\tBoys-Love\t27\nMask of Zorro/Legend of Zorro\tMask-of-Zorro-Legend-of-Zorro\t27\nShanghai Noon/Night\tShanghai-Noon-Night\t27\nFried Green Tomatoes\tFried-Green-Tomatoes\t27\nWe Bought a Zoo\tWe-Bought-a-Zoo\t27\nOne Special Night\tOne-Special-Night\t27\nCountry Strong\tCountry-Strong\t27\nDunkirk\tDunkirk\t26\nAmerican History X\tAmerican-History-X\t26\nBlood Diamond\tBlood-Diamond\t26\nShakespeare in Love\tShakespeare-in-Love\t26\nLove & Sex\tLove-Sex\t26\nRock and Rule\tRock-and-Rule\t26\nCannonball Run\tCannonball-Run\t26\nBlack Cauldron\tBlack-Cauldron\t26\nNut Job\tNut-Job\t26\nGhost\tGhost\t26\nPolar Express\tPolar-Express\t26\nNow and Then\tNow-and-Then\t26\nWoman in Black, 2012\tWoman-in-Black-2012\t25\nBattle: Los Angeles\tBattle-Los-Angeles\t25\nFalling in Love\tFalling-in-Love\t25\nTurbo\tTurbo\t25\nPaul\tPaul\t25\nMusic and Lyrics\tMusic-and-Lyrics\t25\nHanna\tHanna\t25\nTuck Everlasting, 2002\tTuck-Everlasting-2002\t25\nBurlesque\tBurlesque\t25\nSeven\tSeven\t25\nHedwig and the Angry inch\tHedwig-and-the-Angry-inch\t25\nAlien Nation\tAlien-Nation\t25\nGamer, 2009\tGamer-2009\t25\nBedknobs and Broomsticks\tBedknobs-and-Broomsticks\t25\nFriday Night Lights\tFriday-Night-Lights\t25\nWrong Turn\tWrong-Turn\t24\nProm Night\tProm-Night\t24\nCatwoman\tCatwoman\t24\nMirror Mirror\tMirror-Mirror\t24\nAdventureland\tAdventureland\t24\nGoosebumps\tGoosebumps\t24\nCry-Baby\tCry-Baby\t24\nWhere the Wild Things Are\tWhere-the-Wild-Things-Are\t24\nSlumdog Millionaire\tSlumdog-Millionaire\t24\nPurple Hearts\tPurple-Hearts\t24\nLadyhawke\tLadyhawke\t24\nInsidious, 2011\tInsidious-2011\t24\nDangerous Liaisons\tDangerous-Liaisons\t24\nNet\tNet\t23\nLake House\tLake-House\t23\nSuicide Room\tSuicide-Room\t23\n12 Rounds\t12-Rounds\t23\nKnives Out\tKnives-Out\t23\nYear Without a Santa Claus\tYear-Without-a-Santa-Claus\t23\nFunny Games U.S.\tFunny-Games-U-S\t23\nCloud 9\tCloud-9\t23\nFrozen, 2010\tFrozen-2010\t23\nHoodwinked!\tHoodwinked\t23\nSanta Claus\tSanta-Claus\t23\nStick It\tStick-It\t23\nOpen Season\tOpen-Season\t23\nTransporter\tTransporter\t23\nBright\tBright\t23\nHurt Locker\tHurt-Locker\t22\nHoliday\tHoliday\t22\nMy Bodyguard\tMy-Bodyguard\t22\nFall, 2006\tFall-2006\t22\nNeed for Speed\tNeed-for-Speed\t22\nEastern Promises\tEastern-Promises\t22\nCry Wolf\tCry-Wolf\t22\nHoney, I Shrunk the Kids\tHoney-I-Shrunk-the-Kids\t22\nSmallfoot\tSmallfoot\t22\nSixth Sense\tSixth-Sense\t22\nStruck by Lightning, 2012\tStruck-by-Lightning-2012\t22\nGood Dinosaur\tGood-Dinosaur\t22\nAir Bud\tAir-Bud\t22\nRadio Rebel\tRadio-Rebel\t22\nMy Own Private Idaho\tMy-Own-Private-Idaho\t22\nLongest Yard\tLongest-Yard\t22\nAmerican Beauty\tAmerican-Beauty\t21\nStoker\tStoker\t21\nJump In!\tJump-In\t21\nEmoji Movie\tEmoji-Movie\t21\nGods of Egypt\tGods-of-Egypt\t21\nI, Robot\tI-Robot\t21\nBoat That Rocked\tBoat-That-Rocked\t21\nAmelie\tAmelie\t21\nSomeone Like You\tSomeone-Like-You\t21\nTown, 2010\tTown-2010\t21\nCreep\tCreep\t21\nPhone Booth\tPhone-Booth\t21\nHerbie series\tHerbie-series\t21\nDirty Harry\tDirty-Harry\t21\nWilly Wonka & the Chocolate Factor...\tWilly-Wonka-the-Chocolate-Factory\t21\nWhile You Were Sleeping\tWhile-You-Were-Sleeping\t21\nGood, the Bad, and the Ugly\tGood-the-Bad-and-the-Ugly\t21\nStorks\tStorks\t21\nCool World\tCool-World\t21\nRaise Your Voice\tRaise-Your-Voice\t21\nPassengers, 2016\tPassengers-2016\t21\nLeprechaun\tLeprechaun\t21\nHostel\tHostel\t21\nNo Country for Old Men\tNo-Country-for-Old-Men\t21\nCutting Edge\tCutting-Edge\t20\nFugitive\tFugitive\t20\nAlmost Famous\tAlmost-Famous\t20\nRebecca\tRebecca\t20\nSmokin' Aces\tSmokin-Aces\t20\nAmerican Assassin\tAmerican-Assassin\t20\nTwisters\tTwisters\t20\nKnight and Day\tKnight-and-Day\t20\nCasanova\tCasanova\t20\nPianist\tPianist\t20\nVictor Frankenstein\tVictor-Frankenstein\t20\nInternship\tInternship\t20\nWitch: Part 1. The Subversion/Part...\tWitch-Part-1-The-Subversion-Part-2-The-Other-One\t20\nLike Minds\tLike-Minds\t20\nMotocrossed\tMotocrossed\t20\nYou've Got Mail\tYou-ve-Got-Mail\t19\nCruella\tCruella\t19\nAmadeus\tAmadeus\t19\nInto the Woods\tInto-the-Woods\t19\nEasy A\tEasy-A\t19\nCount of Monte Cristo\tCount-of-Monte-Cristo\t19\nBoss Baby\tBoss-Baby\t19\n21 Jump Street\t21-Jump-Street\t19\nImmortals, 2011\tImmortals-2011\t19\nAnt Bully\tAnt-Bully\t19\nDrive Angry\tDrive-Angry\t19\nStigmata\tStigmata\t19\nDirty Dancing: Havana Nights\tDirty-Dancing-Havana-Nights\t19\nGood Son\tGood-Son\t19\nG-Force\tG-Force\t19\nCowboys & Aliens\tCowboys-Aliens\t19\nMists of Avalon\tMists-of-Avalon\t19\nBenny and Joon\tBenny-and-Joon\t19\nI, Frankenstein\tI-Frankenstein\t19\nSpaceballs\tSpaceballs\t19\nDear Frankie\tDear-Frankie\t19\nHoppers\tHoppers\t19\nNational Lampoon\tNational-Lampoon\t19\n21\t21\t18\nOnce, 2006\tOnce-2006\t18\nConan the Barbarian/Destroyer\tConan-the-Barbarian-Destroyer\t18\nEternal Sunshine of the Spotless M...\tEternal-Sunshine-of-the-Spotless-Mind\t18\nM3GAN\tM3GAN\t18\nChitty Chitty Bang Bang\tChitty-Chitty-Bang-Bang\t18\nWere the World Mine\tWere-the-World-Mine\t18\nChasing Amy\tChasing-Amy\t18\nInterpreter\tInterpreter\t18\nBig Eden\tBig-Eden\t18\nLife is Beautiful\tLife-is-Beautiful\t18\nMysterious Skin\tMysterious-Skin\t18\nKrampus\tKrampus\t18\nA Christmas Story\tA-Christmas-Story\t18\nProphecy\tProphecy\t17\nMitchells vs the Machines\tMitchells-vs-the-Machines\t17\nDrillbit Taylor\tDrillbit-Taylor\t17\nCube\tCube\t17\nTrick 'r Treat\tTrick-r-Treat\t17\nAgent Cody Banks\tAgent-Cody-Banks\t17\nKlaus\tKlaus\t17\nReader\tReader\t17\nPan\tPan\t17\nHe's Just Not That Into You\tHe-s-Just-Not-That-Into-You\t17\nHackers\tHackers\t17\nWorld's End\tWorld-s-End\t17\nFreaky Friday, 2003\tFreaky-Friday-2003\t17\nSpeed series\tSpeed-series\t17\nPrince & Me\tPrince-Me\t17\nPagemaster\tPagemaster\t17\nDear John, 2010\tDear-John-2010\t17\nElla Enchanted\tElla-Enchanted\t17\nJust Like Heaven\tJust-Like-Heaven\t17\nInvisible, 2007\tInvisible-2007\t16\nRobots\tRobots\t16\nPriest, 2011\tPriest-2011\t16\nFree Fall\tFree-Fall\t16\nStay Alive\tStay-Alive\t16\nTower of Terror\tTower-of-Terror\t16\nSydney White\tSydney-White\t16\nPaul Blart: Mall Cop\tPaul-Blart-Mall-Cop\t16\nSabrina, 1995\tSabrina-1995\t16\nBrightburn\tBrightburn\t16\nPhiladelphia\tPhiladelphia\t16\n21 & Over\t21-Over\t16\nBreaking Dawn, 2004\tBreaking-Dawn-2004\t16\nPoseidon\tPoseidon\t16\nWolf Man, 1941\tWolf-Man-1941\t16\nAquamarine\tAquamarine\t16\nBad Boys\tBad-Boys\t16\nCreature from the Black Lagoon\tCreature-from-the-Black-Lagoon\t16\nFerdinand\tFerdinand\t16\nScorpion King\tScorpion-King\t16\nGood Will Hunting\tGood-Will-Hunting\t16\nHuman Centipede\tHuman-Centipede\t16\nSicario\tSicario\t16\n2001 Maniacs\t2001-Maniacs\t16\nNotting Hill\tNotting-Hill\t16\nWolf of Wall Street\tWolf-of-Wall-Street\t16\nDog Soldiers\tDog-Soldiers\t16\nBattleship\tBattleship\t16\nClerks\tClerks\t16\nTooth Fairy\tTooth-Fairy\t16\nWicker Man\tWicker-Man\t16\nDaddy's Home\tDaddy-s-Home\t16\nCharlie Bartlett\tCharlie-Bartlett\t16\nCasino\tCasino\t16\nExorcist\tExorcist\t16\nLegend, 2015\tLegend-2015\t15\nBoy in the Striped Pyjamas\tBoy-in-the-Striped-Pyjamas\t15\nUninvited, 2009\tUninvited-2009\t15\nElizabeth\tElizabeth\t15\nTake the Lead\tTake-the-Lead\t15\nLock, Stock and Two Smoking Barrel...\tLock-Stock-and-Two-Smoking-Barrels\t15\nRoman Holiday\tRoman-Holiday\t15\nDrive, 2011\tDrive-2011\t15\nIgor\tIgor\t15\nA Star Is Born, 2018\tA-Star-Is-Born-2018\t15\nSinners\tSinners\t15\nSome Like It Hot\tSome-Like-It-Hot\t15\nRequiem For A Dream\tRequiem-For-A-Dream\t15\nNight of the Living Dead\tNight-of-the-Living-Dead\t15\nValkyrie\tValkyrie\t15\nAdventures in Babysitting, 2016\tAdventures-in-Babysitting-2016\t15\nNed Kelly\tNed-Kelly\t15\nFlicka\tFlicka\t15\nRags\tRags\t15\nDr. Strangelove\tDr-Strangelove\t14\nPrincess Of Thieves\tPrincess-Of-Thieves\t14\nSt. Elmo's Fire\tSt-Elmo-s-Fire\t14\nMagic Mike\tMagic-Mike\t14\nBehind Enemy Lines\tBehind-Enemy-Lines\t14\nSong of the South\tSong-of-the-South\t14\nYoung Victoria\tYoung-Victoria\t14\nAmerican Dreamz\tAmerican-Dreamz\t14\nLost and Delirious\tLost-and-Delirious\t14\nJoseph: King of Dreams\tJoseph-King-of-Dreams\t14\nRavenous\tRavenous\t14\nGod's Not Dead\tGod-s-Not-Dead\t14\nSixteen Candles\tSixteen-Candles\t14\nGravity\tGravity\t14\nWolves\tWolves\t14\nExtreme Movie\tExtreme-Movie\t14\nRing, 2002\tRing-2002\t14\nOblivion\tOblivion\t14\nLibertine\tLibertine\t14\nDarkman\tDarkman\t14\nAlita: Battle Angel\tAlita-Battle-Angel\t14\nSpring Breakers\tSpring-Breakers\t14\nAustenland\tAustenland\t14\nJunior\tJunior\t13\nBlow\tBlow\t13\nDream a Little Dream\tDream-a-Little-Dream\t13\nTaking 5\tTaking-5\t13\nDead Man on Campus\tDead-Man-on-Campus\t13\nLa La Land\tLa-La-Land\t13\nDating on Earth\tDating-on-Earth\t13\nLord of War\tLord-of-War\t13\nAtomic Blonde\tAtomic-Blonde\t13\nMarx Brothers\tMarx-Brothers\t13\nSalt, 2010\tSalt-2010\t13\nSweet November\tSweet-November\t13\nDrive Me Crazy\tDrive-Me-Crazy\t13\nTotal Recall, 2012\tTotal-Recall-2012\t13\nGhosts, 1997\tGhosts-1997\t13\nThief and the Cobbler\tThief-and-the-Cobbler\t13\nForbidden Kingdom\tForbidden-Kingdom\t13\nSomething Borrowed\tSomething-Borrowed\t13\nGosford Park\tGosford-Park\t13\nMemento\tMemento\t13\nWimbledon\tWimbledon\t13\nWhen a Stranger Calls\tWhen-a-Stranger-Calls\t13\nSpeak\tSpeak\t13\nZathura\tZathura\t13\nWishmaster\tWishmaster\t13\nItalian Job\tItalian-Job\t13\n13 Going on 30\t13-Going-on-30\t13\nIsland, 2005\tIsland-2005\t13\nMonte Carlo, 2011\tMonte-Carlo-2011\t13\nElephant\tElephant\t13\nBlood and Chocolate\tBlood-and-Chocolate\t13\nThis is The End\tThis-is-The-End\t13\nKiller Klowns from Outer Space\tKiller-Klowns-from-Outer-Space\t13\nValentine\tValentine\t13\nHarry's Daughters\tHarry-s-Daughters\t13\nSplice\tSplice\t13\nWhat We Do in the Shadows\tWhat-We-Do-in-the-Shadows\t13\nShawshank Redemption\tShawshank-Redemption\t13\nDemolition Man\tDemolition-Man\t13\nCollector\tCollector\t12\nAnonymous\tAnonymous\t12\nAce Ventura\tAce-Ventura\t12\nLand of the Dead\tLand-of-the-Dead\t12\nRush, 2013\tRush-2013\t12\nPride, 2014\tPride-2014\t12\nJack and the Cuckoo-Clock Heart\tJack-and-the-Cuckoo-Clock-Heart\t12\nFame, 2009\tFame-2009\t12\nBride Wars\tBride-Wars\t12\n1917\t1917\t12\nFireproof\tFireproof\t12\nPebble and the Penguin\tPebble-and-the-Penguin\t12\nNoah\tNoah\t12\nGabriel\tGabriel\t12\nWould You Rather\tWould-You-Rather\t12\nBut I'm a Cheerleader\tBut-I-m-a-Cheerleader\t12\nShubh Mangal Zyada Saavdhan\tShubh-Mangal-Zyada-Saavdhan\t12\nHouse of Flying Daggers\tHouse-of-Flying-Daggers\t12\nDark Harbor\tDark-Harbor\t12\nTiMER\tTiMER\t12\nCat People, 1982\tCat-People-1982\t12\nPlatoon\tPlatoon\t12\nLast Chance Harvey\tLast-Chance-Harvey\t12\nA Quiet Place\tA-Quiet-Place\t12\nCamp Takota\tCamp-Takota\t12\nZoolander\tZoolander\t12\nLove of Siam\tLove-of-Siam\t12\nDeath Machine\tDeath-Machine\t12\nJarhead\tJarhead\t12\nA League of Their Own\tA-League-of-Their-Own\t12\nNew Hope\tNew-Hope\t12\nUgly Truth\tUgly-Truth\t12\nBuffy the Vampire Slayer\tBuffy-the-Vampire-Slayer\t12\nDeep Impact\tDeep-Impact\t11\nSafe, 2012\tSafe-2012\t11\nWild Target\tWild-Target\t11\nRock-a-Doodle\tRock-a-Doodle\t11\nTropic Thunder\tTropic-Thunder\t11\nOpen Range\tOpen-Range\t11\nBandslam\tBandslam\t11\nFelidae\tFelidae\t11\nF1\tF1\t11\nElf\tElf\t11\nLast Song, 2010\tLast-Song-2010\t11\nBlue Crush\tBlue-Crush\t11\nDungeons & Dragons\tDungeons-Dragons\t11\nCatch Me If You Can, 2002\tCatch-Me-If-You-Can-2002\t11\nJungle Cruise\tJungle-Cruise\t11\nNutcracker and the Four Realms\tNutcracker-and-the-Four-Realms\t11\nIf I Had Wings\tIf-I-Had-Wings\t11\nLooper\tLooper\t11\nAugust: Osage County\tAugust-Osage-County\t11\nDeep Blue Sea\tDeep-Blue-Sea\t11\nDeuces Wild\tDeuces-Wild\t11\nSeason of the Witch\tSeason-of-the-Witch\t11\n50 First Dates\t50-First-Dates\t11\nPilgrimage\tPilgrimage\t11\nShorts\tShorts\t11\nCurious Case of Benjamin Button\tCurious-Case-of-Benjamin-Button\t11\nUnbreakable\tUnbreakable\t11\nPretty Woman\tPretty-Woman\t11\nHop\tHop\t11\nDeath Race\tDeath-Race\t11\nAs Above, So Below\tAs-Above-So-Below\t11\nBook of Eli\tBook-of-Eli\t11\nLegally Blonde\tLegally-Blonde\t11\nStrictly Ballroom\tStrictly-Ballroom\t11\nHalf of It\tHalf-of-It\t11\nNick and Norah's Infinite Playlist\tNick-and-Norah-s-Infinite-Playlist\t11\nBig Trouble in Little China\tBig-Trouble-in-Little-China\t11\nPolice Academy series\tPolice-Academy-series\t11\nSabrina, 1954\tSabrina-1954\t11\nPineapple Express\tPineapple-Express\t11\nBeverly Hills Chihuahua\tBeverly-Hills-Chihuahua\t11\nKindergarten Cop\tKindergarten-Cop\t10\nFred: The Movie, 2010\tFred-The-Movie-2010\t10\nLast House on the Left\tLast-House-on-the-Left\t10\nReal Genius\tReal-Genius\t10\nBride and Prejudice\tBride-and-Prejudice\t10\nSleepy Hollow\tSleepy-Hollow\t10\nBoy Who Cried Werewolf, 2010\tBoy-Who-Cried-Werewolf-2010\t10\nTomorrowland\tTomorrowland\t10\nIllusionist\tIllusionist\t10\nFor Lovers Only, 2010\tFor-Lovers-Only-2010\t10\nZapped\tZapped\t10\nPirates of the Penzance\tPirates-of-the-Penzance\t10\nBrotherhood of the Wolf\tBrotherhood-of-the-Wolf\t10\nOne Night with the King\tOne-Night-with-the-King\t10\nWillow, 1988\tWillow-1988\t10\nFriends with Benefits\tFriends-with-Benefits\t10\nAir Force One\tAir-Force-One\t10\nSausage Party\tSausage-Party\t10\nKrull\tKrull\t10\nSomewhere in Time\tSomewhere-in-Time\t10\nRebel Without A Cause\tRebel-Without-A-Cause\t10\nInstant Family\tInstant-Family\t10\nNim’s Island\tNim-s-Island\t10\nPainted Veil\tPainted-Veil\t10\nStomp the Yard\tStomp-the-Yard\t10\nClueless\tClueless\t10\nStrangers\tStrangers\t10\nDemon Hunter\tDemon-Hunter\t10\nPandorum\tPandorum\t10\nBrothers Bloom\tBrothers-Bloom\t10\nLittle Monsters\tLittle-Monsters\t10\nMonster Squad\tMonster-Squad\t10\nShang-Chi and the Legend of the Te...\tShang-Chi-and-the-Legend-of-the-Ten-Rings\t10\nPractical Magic\tPractical-Magic\t10\nAbominable, 2019\tAbominable-2019\t10\nHelp! I'm a Fish\tHelp-I-m-a-Fish\t10\nRaazi\tRaazi\t10\nKnowing\tKnowing\t10\nSkulls\tSkulls\t9\nWolf Creek\tWolf-Creek\t9\nSneakers\tSneakers\t9\nBullet Train, 2022\tBullet-Train-2022\t9\nCalendar Girls\tCalendar-Girls\t9\nApocalypse Now\tApocalypse-Now\t9\nRundown\tRundown\t9\nFlight of the Phoenix\tFlight-of-the-Phoenix\t9\nSharpay's Fabulous Adventure\tSharpay-s-Fabulous-Adventure\t9\nStealth\tStealth\t9\nTeen Witch\tTeen-Witch\t9\nBehind the Mask: The Rise of Lesli...\tBehind-the-Mask-The-Rise-of-Leslie-Vernon\t9\nGrindhouse\tGrindhouse\t9\nMeet Joe Black\tMeet-Joe-Black\t9\nTo Save A Life\tTo-Save-A-Life\t9\nA Single Man\tA-Single-Man\t9\nA Man Apart\tA-Man-Apart\t9\nStuck In Love\tStuck-In-Love\t9\nLibrarian\tLibrarian\t9\n8 Mile\t8-Mile\t9\nWrestler\tWrestler\t9\nAkeelah and the Bee\tAkeelah-and-the-Bee\t9\nMist, 2007\tMist-2007\t9\nPaperman\tPaperman\t9\nVery Thought of You\tVery-Thought-of-You\t9\nBest Exotic Marigold Hotel\tBest-Exotic-Marigold-Hotel\t9\nFree Guy\tFree-Guy\t9\nBunraku, 2010\tBunraku-2010\t9\nLast Witch Hunter\tLast-Witch-Hunter\t9\nAbduction, 2011\tAbduction-2011\t9\nI Love You to Death\tI-Love-You-to-Death\t9\nGirl Vs. Monster\tGirl-Vs-Monster\t9\nBefore the Fall\tBefore-the-Fall\t9\nChristmas Cupid\tChristmas-Cupid\t9\nCenturion\tCenturion\t9\nCon Air\tCon-Air\t9\nBeautiful Girls\tBeautiful-Girls\t9\n*batteries not included\tbatteries-not-included\t9\nSentinel, 2006\tSentinel-2006\t9\nDazed and Confused\tDazed-and-Confused\t9\nLost in Space\tLost-in-Space\t9\nA Few Good Men\tA-Few-Good-Men\t9\nParis, je t'aime\tParis-je-t-aime\t9\nCarol\tCarol\t9\n3 Idiots\t3-Idiots\t9\nTramp\tTramp\t9\nEvent Horizon\tEvent-Horizon\t9\nAir\tAir\t9\nUglyDolls\tUglyDolls\t9\nAbsolutely Anything\tAbsolutely-Anything\t9\nDown Periscope\tDown-Periscope\t9\nCrazies, 2010\tCrazies-2010\t9\nA Troll in Central Park\tA-Troll-in-Central-Park\t9\nA Stranger to Love\tA-Stranger-to-Love\t9\nHide and Seek\tHide-and-Seek\t9\nLife of Pi\tLife-of-Pi\t9\nBoys and Girls\tBoys-and-Girls\t9\nSleepless In Seattle\tSleepless-In-Seattle\t9\nKamikaze Girls\tKamikaze-Girls\t9\nYoung Adult\tYoung-Adult\t9\nMonster House\tMonster-House\t9\nA Bronx Tale\tA-Bronx-Tale\t9\nAmazing Grace, 2006\tAmazing-Grace-2006\t9\nMean Creek\tMean-Creek\t8\nBad News Bears\tBad-News-Bears\t8\nMoon\tMoon\t8\nMirrors\tMirrors\t8\nAnaconda\tAnaconda\t8\nLazer Team\tLazer-Team\t8\nPrisoners\tPrisoners\t8\nValerian and the City of a Thousan...\tValerian-and-the-City-of-a-Thousand-Planets\t8\nBaby Driver\tBaby-Driver\t8\nPerfect Storm\tPerfect-Storm\t8\nPanic Room\tPanic-Room\t8\nPrestige\tPrestige\t8\nPoltergeist\tPoltergeist\t8\nFace/Off\tFace-Off\t8\nBad Moms\tBad-Moms\t8\nGangster No. 1\tGangster-No-1\t8\nNo Night Is Too Long\tNo-Night-Is-Too-Long\t8\nG.I. Jane\tG-I-Jane\t8\nBeautiful Thing\tBeautiful-Thing\t8\nWitch, 2015\tWitch-2015\t8\nFull Metal Jacket\tFull-Metal-Jacket\t8\nWhere the Heart Is\tWhere-the-Heart-Is\t8\nFrequency\tFrequency\t8\nA Christmas Wish\tA-Christmas-Wish\t8\nAdventures in Babysitting\tAdventures-in-Babysitting\t8\nChloe\tChloe\t8\nGeek Charming\tGeek-Charming\t8\nSee No Evil\tSee-No-Evil\t8\nAlpha Dog\tAlpha-Dog\t8\nLatter Days\tLatter-Days\t8\nVampires Suck\tVampires-Suck\t8\nBreakfast on Pluto\tBreakfast-on-Pluto\t8\nSpy\tSpy\t8\nBig Fish\tBig-Fish\t8\nSmall Soldiers\tSmall-Soldiers\t8\nWaterworld\tWaterworld\t8\nDaddy/Mummy, I'm a Zombie\tDaddy-Mummy-I-m-a-Zombie\t8\nIp Man\tIp-Man\t8\nVoyage of the Unicorn\tVoyage-of-the-Unicorn\t8\nSherlock Gnomes\tSherlock-Gnomes\t8\nTed\tTed\t8\nJourney 2: The Mysterious Island\tJourney-2-The-Mysterious-Island\t8\nBugsy Malone\tBugsy-Malone\t8\nMechanic, 2011\tMechanic-2011\t8\nGet Real\tGet-Real\t8\nSoul Surfer\tSoul-Surfer\t8\nGirls in Uniform\tGirls-in-Uniform\t8\nAnother Gay Movie/Sequel\tAnother-Gay-Movie-Sequel\t8\nIt's Complicated\tIt-s-Complicated\t8\nSome Kind Of Wonderful\tSome-Kind-Of-Wonderful\t8\n1408\t1408\t8\nREC\tREC\t8\nHateful Eight\tHateful-Eight\t8\nPerfect Creature\tPerfect-Creature\t8\nSlipper and the Rose: The Story of...\tSlipper-and-the-Rose-The-Story-of-Cinderella\t8\nTourist, 2010\tTourist-2010\t8\nSomething's Gotta Give\tSomething-s-Gotta-Give\t8\nOnmyoji, 2001\tOnmyoji-2001\t8\nDeath Becomes Her\tDeath-Becomes-Her\t8\nBird Box\tBird-Box\t8\nDeath And Cremation\tDeath-And-Cremation\t8\nCountry Bears\tCountry-Bears\t8\n50/50\t50-50\t8\nNightbreed\tNightbreed\t7\nImaginarium of Doctor Parnassus\tImaginarium-of-Doctor-Parnassus\t7\nWinter's Tale\tWinter-s-Tale\t7\nWhite Fang\tWhite-Fang\t7\nAge of Adaline\tAge-of-Adaline\t7\nLa leyenda de la Nahuala\tLa-leyenda-de-la-Nahuala\t7\nJungledyret\tJungledyret\t7\nBabysitter, 2017\tBabysitter-2017\t7\nLife as We Know It\tLife-as-We-Know-It\t7\nBarnyard\tBarnyard\t7\nLegend of Tarzan\tLegend-of-Tarzan\t7\nFamily, 2013\tFamily-2013\t7\nHappening\tHappening\t7\nCitizen Kane\tCitizen-Kane\t7\nMichael\tMichael\t7\nQuarantine\tQuarantine\t7\nBlack Christmas\tBlack-Christmas\t7\nIn a Better World\tIn-a-Better-World\t7\nLittle Children\tLittle-Children\t7\nAfter Earth\tAfter-Earth\t7\nNeighbors\tNeighbors\t7\nDisturbia\tDisturbia\t7\nLaw Abiding Citizen\tLaw-Abiding-Citizen\t7\nResident\tResident\t7\nHitcher\tHitcher\t7\nIce Princess\tIce-Princess\t7\nFanboys, 2008\tFanboys-2008\t7\nDarkest Hour\tDarkest-Hour\t7\nEx Machina\tEx-Machina\t7\nSource Code\tSource-Code\t7\nGraduation\tGraduation\t7\nHowling\tHowling\t7\nWhat Happened to Monday\tWhat-Happened-to-Monday\t7\nTotal Eclipse\tTotal-Eclipse\t7\nAu Pair\tAu-Pair\t7\nFast Times at Ridgemont High\tFast-Times-at-Ridgemont-High\t7\nDoubt, 2008\tDoubt-2008\t7\nEarth to Echo\tEarth-to-Echo\t7\nDefiance, 2008\tDefiance-2008\t7\nLife as a House\tLife-as-a-House\t7\nInto the Storm\tInto-the-Storm\t7\nFighting\tFighting\t7\nSoul\tSoul\t7\nShow Me Love\tShow-Me-Love\t7\nMartyrs\tMartyrs\t7\nPete's Dragon\tPete-s-Dragon\t7\nDoctor Dolittle\tDoctor-Dolittle\t7\nDays of Thunder\tDays-of-Thunder\t7\nPulse, 2006\tPulse-2006\t7\nMy Life in Ruins\tMy-Life-in-Ruins\t7\nDarling Lili\tDarling-Lili\t7\nMythica\tMythica\t7\nRunning Man\tRunning-Man\t7\nJames and the Giant Peach\tJames-and-the-Giant-Peach\t7\nFlatliners\tFlatliners\t7\nLucy\tLucy\t7\nPiranha\tPiranha\t7\nSaved!\tSaved\t7\nLove in Thoughts\tLove-in-Thoughts\t7\nHarold and Maude\tHarold-and-Maude\t7\nBad Teacher\tBad-Teacher\t7\nJack\tJack\t7\nLast Starfighter\tLast-Starfighter\t7\nHarvey\tHarvey\t7\nGuardians of the Lost Code 3D\tGuardians-of-the-Lost-Code-3D\t7\nTournanment\tTournanment\t7\nMune: Guardian of the Moon\tMune-Guardian-of-the-Moon\t7\nContact, 1997\tContact-1997\t7\nStrangeland\tStrangeland\t6\nThree Steps Above Heaven/Tres metr...\tThree-Steps-Above-Heaven-Tres-metros-sobre-el-cielo\t6\nShort Circuit\tShort-Circuit\t6\nGrey\tGrey\t6\nAwake\tAwake\t6\nGarden State\tGarden-State\t6\nHorrible Bosses\tHorrible-Bosses\t6\nWhip It\tWhip-It\t6\nBlazing Saddles\tBlazing-Saddles\t6\nPay It Forward\tPay-It-Forward\t6\nTriple Dog\tTriple-Dog\t6\nFrighteners\tFrighteners\t6\nA Simple Wish\tA-Simple-Wish\t6\nCracks\tCracks\t6\nAn American in Paris\tAn-American-in-Paris\t6\nCutthroat Island\tCutthroat-Island\t6\nRock\tRock\t6\nReady or Not\tReady-or-Not\t6\nMr. Magorium's Wonder Emporium\tMr-Magorium-s-Wonder-Emporium\t6\nEuroTrip\tEuroTrip\t6\nWatership Down\tWatership-Down\t6\nAmerican Graffiti\tAmerican-Graffiti\t6\nMiracle on 34th Street\tMiracle-on-34th-Street\t6\nVictor/Victoria\tVictor-Victoria\t6\nSan Andreas\tSan-Andreas\t6\n6 Underground\t6-Underground\t6\nMeg\tMeg\t6\nHard Core Logo\tHard-Core-Logo\t6\nAmerican President\tAmerican-President\t6\nUnderdog\tUnderdog\t6\nUltimate Gift\tUltimate-Gift\t6\nWithnail and I\tWithnail-and-I\t6\nGia\tGia\t6\nDUFF\tDUFF\t6\nTormented, 2009\tTormented-2009\t6\nFlawless\tFlawless\t6\nDogfight\tDogfight\t6\nGumball Rally\tGumball-Rally\t6\nBright Star\tBright-Star\t6\nWhat's Your Number?\tWhat-s-Your-Number\t6\nPump Up The Volume\tPump-Up-The-Volume\t6\nDrag Me to Hell\tDrag-Me-to-Hell\t6\nSpace Between Us\tSpace-Between-Us\t6\nFourth Kind\tFourth-Kind\t6\nTotal Recall, 1990\tTotal-Recall-1990\t6\nThis Is England\tThis-Is-England\t6\nArtist\tArtist\t6\nEmpire Records\tEmpire-Records\t6\nBlack Hole\tBlack-Hole\t6\nBrooklyn\tBrooklyn\t6\nLegends of the Fall\tLegends-of-the-Fall\t6\nSavages, 2012\tSavages-2012\t6\nAccountant\tAccountant\t6\nFreedom Writers\tFreedom-Writers\t6\nHitch\tHitch\t6\nScent of a woman\tScent-of-a-woman\t6\nAntz\tAntz\t6\n5ive Girls\t5ive-Girls\t6\nMonster Family\tMonster-Family\t6\nReplacement Killers\tReplacement-Killers\t6\nWhite Christmas\tWhite-Christmas\t6\nStranger Than Fiction\tStranger-Than-Fiction\t6\nSharknado\tSharknado\t6\nSecondhand Lions\tSecondhand-Lions\t6\nI Am Frankelda\tI-Am-Frankelda\t6\nNimona\tNimona\t6\nEnemy at the Gates\tEnemy-at-the-Gates\t6\nSanctum\tSanctum\t6\nWhat Dreams May Come, 1998\tWhat-Dreams-May-Come-1998\t6\nChildren's Hour\tChildren-s-Hour\t6\nOctober Sky\tOctober-Sky\t6\nLockout\tLockout\t6\nYogi Bear\tYogi-Bear\t6\nO Brother, Where Art Thou?\tO-Brother-Where-Art-Thou\t6\nLove Comes Softly\tLove-Comes-Softly\t6\nFrom Beginning to End\tFrom-Beginning-to-End\t6\nA Scanner Darkly\tA-Scanner-Darkly\t6\nProm\tProm\t6\nMostly Ghostly\tMostly-Ghostly\t6\nBlack Adam\tBlack-Adam\t6\nNinth Gate\tNinth-Gate\t6\nFrenemies\tFrenemies\t6\nMajor Payne\tMajor-Payne\t6\nAlbino Alligator\tAlbino-Alligator\t6\nSexy Beast\tSexy-Beast\t5\nJekyll & Hyde\tJekyll-Hyde\t5\nLinguini Incident\tLinguini-Incident\t5\nEnemy Mine\tEnemy-Mine\t5\nMy Beautiful Laundrette\tMy-Beautiful-Laundrette\t5\nA Million Ways to Die in the West\tA-Million-Ways-to-Die-in-the-West\t5\nMickey, Donald, Goofy: The Three M...\tMickey-Donald-Goofy-The-Three-Musketeers\t5\nMiss Pettigrew Lives for a Day\tMiss-Pettigrew-Lives-for-a-Day\t5\nWedding Date\tWedding-Date\t5\nLimitless\tLimitless\t5\nWhat Ever Happened to Baby Jane?\tWhat-Ever-Happened-to-Baby-Jane\t5\nPet Sematary\tPet-Sematary\t5\nPumpkinhead\tPumpkinhead\t5\nTable 19\tTable-19\t5\nHarold and Kumar series\tHarold-and-Kumar-series\t5\nSleepover, 2004\tSleepover-2004\t5\nWedding Singer\tWedding-Singer\t5\nDamsel\tDamsel\t5\nProtect Me from What I Want\tProtect-Me-from-What-I-Want\t5\nIn Secret\tIn-Secret\t5\nLiving Dead series\tLiving-Dead-series\t5\nFly, 1986\tFly-1986\t5\nSon of Rambow\tSon-of-Rambow\t5\nEnter the Dragon\tEnter-the-Dragon\t5\nKabhi Khushi Kabhie Gham...\tKabhi-Khushi-Kabhie-Gham\t5\nGoodfellas\tGoodfellas\t5\nValiant\tValiant\t5\nGirl\tGirl\t5\nMannequin\tMannequin\t5\nInseparable, 2007\tInseparable-2007\t5\nMuppet Treasure Island\tMuppet-Treasure-Island\t5\nStarman\tStarman\t5\nDistrict B13\tDistrict-B13\t5\nAlibi, 2003\tAlibi-2003\t5\nStepford Wives\tStepford-Wives\t5\nReturn to Oz\tReturn-to-Oz\t5\nHorrid Henry\tHorrid-Henry\t5\n30 Minutes or Less\t30-Minutes-or-Less\t5\nMy Life\tMy-Life\t5\nHow to Lose a Guy in 10 Days\tHow-to-Lose-a-Guy-in-10-Days\t5\nBreakfast with Scot\tBreakfast-with-Scot\t5\nMissing Link, 2019\tMissing-Link-2019\t5\nBullet to the Head\tBullet-to-the-Head\t5\nLittle Manhattan\tLittle-Manhattan\t5\nCrossroads\tCrossroads\t5\nContagion\tContagion\t5\nJonah Hex\tJonah-Hex\t5\nAmericanization of Emily\tAmericanization-of-Emily\t5\nPixar shorts\tPixar-shorts\t5\nWhat to Expect When You’re Expecti...\tWhat-to-Expect-When-You-re-Expecting\t5\nSecretariat\tSecretariat\t5\nPoseidon Adventure\tPoseidon-Adventure\t5\nMona Lisa Smile\tMona-Lisa-Smile\t5\nImmortality\tImmortality\t5\nChangeling, 2008\tChangeling-2008\t5\nGuardian, 2006\tGuardian-2006\t5\nSunshine Cleaning\tSunshine-Cleaning\t5\nYoung Sherlock Holmes\tYoung-Sherlock-Holmes\t5\nPhantasm\tPhantasm\t5\nFountain\tFountain\t5\nMelody\tMelody\t5\nLucky Number Slevin\tLucky-Number-Slevin\t5\n1776, 1972\t1776-1972\t5\nAbyss\tAbyss\t5\nMalice in Wonderland\tMalice-in-Wonderland\t5\nMoonlight\tMoonlight\t5\nIdentity\tIdentity\t5\nAssassination of Jesse James by th...\tAssassination-of-Jesse-James-by-the-Coward-Robert-Ford\t5\nAeon Flux\tAeon-Flux\t5\nGuest, 2014\tGuest-2014\t5\nDeer Hunter\tDeer-Hunter\t5\nChildren of Men\tChildren-of-Men\t5\n28 Years Later\t28-Years-Later\t5\nIf Only\tIf-Only\t5\nFlight of the Navigator\tFlight-of-the-Navigator\t5\nHawaii\tHawaii\t5\nSmokey and the Bandit\tSmokey-and-the-Bandit\t5\nShame, 2011\tShame-2011\t5\nLast Mimzy\tLast-Mimzy\t5\nRampage, 2018\tRampage-2018\t5\nDeath Wish\tDeath-Wish\t5\nFar and Away\tFar-and-Away\t5\nDivine Secrets of the YYS\tDivine-Secrets-of-the-YYS\t5\nDuchess\tDuchess\t5\nWelcome to the Dollhouse\tWelcome-to-the-Dollhouse\t5\nFired Up!\tFired-Up\t5\nPoint Break\tPoint-Break\t5\nKangaroo Jack\tKangaroo-Jack\t5\nDescent\tDescent\t5\nMy Big Fat Greek Wedding\tMy-Big-Fat-Greek-Wedding\t5\nSuicide Kings\tSuicide-Kings\t5\nZack and Miri Make a Porno\tZack-and-Miri-Make-a-Porno\t5\nHouse Bunny\tHouse-Bunny\t5\nSkyline, 2010\tSkyline-2010\t5\nNorth by Northwest\tNorth-by-Northwest\t5\nAll Things to All Men\tAll-Things-to-All-Men\t5\nWendy Wu: Homecoming Warrior\tWendy-Wu-Homecoming-Warrior\t5\nRaven, 2012\tRaven-2012\t5\nWish Dragon\tWish-Dragon\t5\nYour Highness\tYour-Highness\t5\nTaxi Driver\tTaxi-Driver\t5\nNativity!\tNativity\t5\nLe Silence de la Mer\tLe-Silence-de-la-Mer\t5\nTimeline, 2003\tTimeline-2003\t4\nArthur\tArthur\t4\nSchool of Life\tSchool-of-Life\t4\nHercules, 2014\tHercules-2014\t4\nElizabeth: The Golden Age\tElizabeth-The-Golden-Age\t4\nBaytown Outlaws\tBaytown-Outlaws\t4\nParked\tParked\t4\nJoyeux Noel\tJoyeux-Noel\t4\nFools Rush In\tFools-Rush-In\t4\nWilly's Wonderland\tWilly-s-Wonderland\t4\nAfter, 2019\tAfter-2019\t4\nLittle Nicky\tLittle-Nicky\t4\nBlack Dahlia\tBlack-Dahlia\t4\nHello, Dolly!\tHello-Dolly\t4\nCharade\tCharade\t4\nHeaven Help Us\tHeaven-Help-Us\t4\nVacation\tVacation\t4\nDead Silence\tDead-Silence\t4\nLOL, 2012\tLOL-2012\t4\nJohnny Kapahala\tJohnny-Kapahala\t4\nPerfect Body\tPerfect-Body\t4\nKissing Booth, 2018\tKissing-Booth-2018\t4\nSlumber Party Massacre\tSlumber-Party-Massacre\t4\nNavy Seals\tNavy-Seals\t4\nHating Alison Ashley\tHating-Alison-Ashley\t4\nGroundhog Day\tGroundhog-Day\t4\nRed Tails\tRed-Tails\t4\nLaws of Attraction\tLaws-of-Attraction\t4\nOther Voices\tOther-Voices\t4\nBrick\tBrick\t4\nShowgirls\tShowgirls\t4\nPicture This\tPicture-This\t4\nForgetting Sarah Marshall\tForgetting-Sarah-Marshall\t4\nYesterday\tYesterday\t4\nCrush, 2013\tCrush-2013\t4\nIn Dreams, 1999\tIn-Dreams-1999\t4\nFever Pitch, 2005\tFever-Pitch-2005\t4\nDhoom\tDhoom\t4\nFirst Time\tFirst-Time\t4\nSorority Row\tSorority-Row\t4\nBridges of Madison County\tBridges-of-Madison-County\t4\nTom and Huck\tTom-and-Huck\t4\nNovocaine, 2001\tNovocaine-2001\t4\nOuija\tOuija\t4\nScreamers\tScreamers\t4\nLongest Ride\tLongest-Ride\t4\nBridesmaids, 2011\tBridesmaids-2011\t4\nCarriers\tCarriers\t4\nRiot Club\tRiot-Club\t4\nFirehouse Dog\tFirehouse-Dog\t4\nBreaking Up\tBreaking-Up\t4\nHeavy Metal\tHeavy-Metal\t4\nJojo Rabbit\tJojo-Rabbit\t4\nCabin Fever\tCabin-Fever\t4\nBorrowers\tBorrowers\t4\nCouples Retreat\tCouples-Retreat\t4\nAbduction Club\tAbduction-Club\t4\nFinal, 2010\tFinal-2010\t4\nSolaris\tSolaris\t4\nMy Name Is Khan\tMy-Name-Is-Khan\t4\nMonster-in-Law\tMonster-in-Law\t4\nRio Bravo\tRio-Bravo\t4\nOnce Bitten\tOnce-Bitten\t4\nSintel\tSintel\t4\nA Cure for Wellness\tA-Cure-for-Wellness\t4\nJumping Ship\tJumping-Ship\t4\nArrival\tArrival\t4\nJust Go with It\tJust-Go-with-It\t4\nThis Beautiful Fantastic\tThis-Beautiful-Fantastic\t4\nTucker and Dale vs Evil\tTucker-and-Dale-vs-Evil\t4\nBright Lights, Big City\tBright-Lights-Big-City\t4\nWarriors of Virtue\tWarriors-of-Virtue\t4\nShe's All That\tShe-s-All-That\t4\nDecoy Bride\tDecoy-Bride\t4\nAmerican Ninja\tAmerican-Ninja\t4\nRevolutionary Road\tRevolutionary-Road\t4\nShadow of a Doubt\tShadow-of-a-Doubt\t4\nMama\tMama\t4\nThrashin'\tThrashin\t4\nRoommate, 2011\tRoommate-2011\t4\nTaking of Pelham 123\tTaking-of-Pelham-123\t4\nWhiplash, 2014\tWhiplash-2014\t4\nMy Best Friend's Wedding\tMy-Best-Friend-s-Wedding\t4\nStepfather, 2009\tStepfather-2009\t4\nWeird Science\tWeird-Science\t4\nPerks of Being a Wallflower\tPerks-of-Being-a-Wallflower\t4\nMoonrise Kingdom\tMoonrise-Kingdom\t4\nMr. Mom\tMr-Mom\t4\nWandering Earth\tWandering-Earth\t4\nA Princess for Christmas\tA-Princess-for-Christmas\t4\nKillers, 2010\tKillers-2010\t4\nBloodsport\tBloodsport\t4\nHard Target\tHard-Target\t4\nBig\tBig\t4\nShredder Orpheus\tShredder-Orpheus\t4\nKids\tKids\t4\nHitman's Bodyguard\tHitman-s-Bodyguard\t4\n18 Again!\t18-Again\t4\nReplacements\tReplacements\t4\nAnimusic\tAnimusic\t4\nChumscrubber\tChumscrubber\t4\nBody of Lies\tBody-of-Lies\t4\nLogan's Run\tLogan-s-Run\t4\nNever Cry Werewolf, 2008\tNever-Cry-Werewolf-2008\t4\nFamily Man\tFamily-Man\t4\nRookie\tRookie\t4\nHere On Earth\tHere-On-Earth\t4\nTamarind Seed\tTamarind-Seed\t4\nPopstar\tPopstar\t4\nTough Luck\tTough-Luck\t4\nHarriet the Spy\tHarriet-the-Spy\t4\nRevenant, 2015\tRevenant-2015\t4\nSplash\tSplash\t4\nThere Will Be Blood\tThere-Will-Be-Blood\t4\nNew Year's Eve\tNew-Year-s-Eve\t4\nStolen Women, Captured Hearts\tStolen-Women-Captured-Hearts\t4\nTimecop\tTimecop\t4\nTango & Cash\tTango-Cash\t4\nLuck of the Irish, 2001\tLuck-of-the-Irish-2001\t4\nThis Gun for Hire\tThis-Gun-for-Hire\t4\nVow\tVow\t3\nDevil's Diary\tDevil-s-Diary\t3\nBoy Next Door\tBoy-Next-Door\t3\nAlice Upside Down\tAlice-Upside-Down\t3\nManiac Cop\tManiac-Cop\t3\nQuiet Earth\tQuiet-Earth\t3\nTroll\tTroll\t3\nLicense to Drive\tLicense-to-Drive\t3\nLove, Simon\tLove-Simon\t3\nCoach Carter\tCoach-Carter\t3\nRiverworld, 2010\tRiverworld-2010\t3\nDisturbing Behavior\tDisturbing-Behavior\t3\nSkyrunners\tSkyrunners\t3\nFlowers in the Attic\tFlowers-in-the-Attic\t3\nRebel Moon\tRebel-Moon\t3\nA Kid in King Arthur's Court/A Kid...\tA-Kid-in-King-Arthur-s-Court-A-Kid-in-Aladdin-s-Palace\t3\nDeep End\tDeep-End\t3\nCinderella Man\tCinderella-Man\t3\nJoyful Noise\tJoyful-Noise\t3\nThrough My Window\tThrough-My-Window\t3\nFly Away Home\tFly-Away-Home\t3\nPrincess Switch\tPrincess-Switch\t3\nSuperbad\tSuperbad\t3\nTiny Times\tTiny-Times\t3\nSunlight Jr.\tSunlight-Jr\t3\nLone Survivor\tLone-Survivor\t3\nGran Torino\tGran-Torino\t3\nDon't Look Under the Bed\tDon-t-Look-Under-the-Bed\t3\nBurnt\tBurnt\t3\nNightcrawler\tNightcrawler\t3\nRole Models\tRole-Models\t3\nHigh Tension\tHigh-Tension\t3\nDark Waters\tDark-Waters\t3\nSleepaway Camp\tSleepaway-Camp\t3\nDon Jon\tDon-Jon\t3\nKhumba\tKhumba\t3\nVirginia's Run\tVirginia-s-Run\t3\nMy House in Umbria\tMy-House-in-Umbria\t3\nKingdom, 2007\tKingdom-2007\t3\nOne\tOne\t3\nClose Encounters of the Third Kind\tClose-Encounters-of-the-Third-Kind\t3\nCherrybomb\tCherrybomb\t3\nJudas Kiss, 2011\tJudas-Kiss-2011\t3\nUncle Buck\tUncle-Buck\t3\nFacing the Giants\tFacing-the-Giants\t3\nHardcore Henry\tHardcore-Henry\t3\nKings of Summer\tKings-of-Summer\t3\nAnchorman\tAnchorman\t3\nBound\tBound\t3\nBad Seed\tBad-Seed\t3\nOdd Life of Timothy Green\tOdd-Life-of-Timothy-Green\t3\nCorrina, Corrina\tCorrina-Corrina\t3\nClass of 1984\tClass-of-1984\t3\nBig Lebowski\tBig-Lebowski\t3\nPassion Fish\tPassion-Fish\t3\nDecember Boys\tDecember-Boys\t3\nIF\tIF\t3\nPowder, 1995\tPowder-1995\t3\nDragonball Evolution\tDragonball-Evolution\t3\nNational Velvet\tNational-Velvet\t3\nZambezia\tZambezia\t3\nBabes in Toyland\tBabes-in-Toyland\t3\nMother's Day\tMother-s-Day\t3\nBest Player\tBest-Player\t3\nNaomi and Ely's No Kiss List\tNaomi-and-Ely-s-No-Kiss-List\t3\nRemember Sunday\tRemember-Sunday\t3\nForsaken\tForsaken\t3\nA Beautiful Mind\tA-Beautiful-Mind\t3\nHarriet\tHarriet\t3\nGay Purr-ee\tGay-Purr-ee\t3\nI Love You Phillip Morris\tI-Love-You-Phillip-Morris\t3\nChasing Liberty\tChasing-Liberty\t3\nDances with Wolves\tDances-with-Wolves\t3\nLady in the Water\tLady-in-the-Water\t3\nLast Action Hero\tLast-Action-Hero\t3\nHostage\tHostage\t3\nFriend Request\tFriend-Request\t3\nMessenger 2: The curse of the Scar...\tMessenger-2-The-curse-of-the-Scare-Crow\t3\nO'Dessa\tO-Dessa\t3\nPlunkett and Macleane\tPlunkett-and-Macleane\t3\nI Don't Want to Go Back Alone\tI-Don-t-Want-to-Go-Back-Alone\t3\nMeet Me in Berlin\tMeet-Me-in-Berlin\t3\nSeven Psychopaths\tSeven-Psychopaths\t3\nForbidden Planet\tForbidden-Planet\t3\nShaolin Brothers and Sisters\tShaolin-Brothers-and-Sisters\t3\nAddie Mills Collection\tAddie-Mills-Collection\t3\nRiders\tRiders\t3\nStalked by My Doctor\tStalked-by-My-Doctor\t3\nSearch for Santa Paws\tSearch-for-Santa-Paws\t3\nZero Dark Thirty\tZero-Dark-Thirty\t3\nMorning Glory\tMorning-Glory\t3\nThin Man\tThin-Man\t3\nDostana\tDostana\t3\nHow to Build a Better Boy\tHow-to-Build-a-Better-Boy\t3\nUnstoppable, 2010\tUnstoppable-2010\t3\nElvis and Anabelle\tElvis-and-Anabelle\t3\nA-X-L\tA-X-L\t3\nWild Robot\tWild-Robot\t3\nUltraviolet, 2006\tUltraviolet-2006\t3\nThomas Crown Affair\tThomas-Crown-Affair\t3\nPlanes, Trains & Automobiles\tPlanes-Trains-Automobiles\t3\nSpace Dogs\tSpace-Dogs\t3\nElio, 2025\tElio-2025\t3\nTerra\tTerra\t3\nMurder on the Orient Express\tMurder-on-the-Orient-Express\t3\nR.I.P.D.\tR-I-P-D\t3\nDisobedience\tDisobedience\t3\nSwordfish\tSwordfish\t3\nLucky One\tLucky-One\t3\nTranscendence\tTranscendence\t3\nSymmetry\tsymmetry\t3\nRemains of the Day\tRemains-of-the-Day\t3\n365 Days/This Day\t365-Days-This-Day\t3\nHot Chick\tHot-Chick\t3\nMr. Holland's Opus\tMr-Holland-s-Opus\t3\nAll the Little Animals\tAll-the-Little-Animals\t3\nWater Horse\tWater-Horse\t3\nCrossfire Trail\tCrossfire-Trail\t3\nLogan Lucky\tLogan-Lucky\t3\nMigration\tMigration\t3\nDrop, 2014\tDrop-2014\t3\nWe Can Be Heroes\tWe-Can-Be-Heroes\t3\nMay\tMay\t3\nSometimes They Come Back\tSometimes-They-Come-Back\t3\nRed Lights, 2012\tRed-Lights-2012\t3\nBeyond the Valley of the Dolls\tBeyond-the-Valley-of-the-Dolls\t3\nRumble\tRumble\t3\nExodus: Gods and Kings\tExodus-Gods-and-Kings\t3\nPeacemaker\tPeacemaker\t3\nImpossible, 2012\tImpossible-2012\t3\nIt Follows\tIt-Follows\t3\nSouthpaw\tSouthpaw\t3\nThumper\tThumper\t3\nGOAT\tGOAT\t3\nSophie's Choice\tSophie-s-Choice\t3\nGang Related\tGang-Related\t3\nLost Medallion: The Adventures of ...\tLost-Medallion-The-Adventures-of-Billy-Stone\t3\nBlow Dry\tBlow-Dry\t3\nErnest & Celestine\tErnest-Celestine\t3\nNaked Gun\tNaked-Gun\t3\nUnforgiven\tUnforgiven\t3\nObsessed\tObsessed\t3\nBritannic\tBritannic\t3\nSand, 2000\tSand-2000\t3\nFog\tFog\t3\nFall Guy, 2024\tFall-Guy-2024\t3\nRoad House\tRoad-House\t3\nWanderers\tWanderers\t3\nLighthouse, 2019\tLighthouse-2019\t3\nWackness\tWackness\t3\nDown with Love\tDown-with-Love\t3\nHappily N'Ever After\tHappily-N-Ever-After\t3\nConspirator, 2011\tConspirator-2011\t3\nPhysician\tPhysician\t3\nBetween Love & Goodbye\tBetween-Love-Goodbye\t3\nTeenage Dirtbag\tTeenage-Dirtbag\t3\nDumbo, 2019\tDumbo-2019\t3\nFloating\tFloating\t3\nSahara\tSahara\t3\nFoxes\tFoxes\t3\nSwiss Army Man\tSwiss-Army-Man\t3\nCrusade in Jeans\tCrusade-in-Jeans\t3\nBrothers of the Head\tBrothers-of-the-Head\t3\nTeen Spirit, 2018\tTeen-Spirit-2018\t3\nA Cry in the Wild\tA-Cry-in-the-Wild\t3\nNotorious\tNotorious\t2\nSong for a Raggy Boy\tSong-for-a-Raggy-Boy\t2\nGray Man, 2022\tGray-Man-2022\t2\nDodgeball, 2004\tDodgeball-2004\t2\nHaunt, 2019\tHaunt-2019\t2\nDrive Thru\tDrive-Thru\t2\nMom's Got a Date With a Vampire\tMom-s-Got-a-Date-With-a-Vampire\t2\nNotes on a Scandal\tNotes-on-a-Scandal\t2\nA Stork's Journey\tA-Stork-s-Journey\t2\nDon't Be Afraid of the Dark\tDon-t-Be-Afraid-of-the-Dark\t2\nUnborn, 2009\tUnborn-2009\t2\nFreejack\tFreejack\t2\nGreystoke: The Legend of Tarzan, L...\tGreystoke-The-Legend-of-Tarzan-Lord-of-the-Apes\t2\nDylan Dog: Dead of Night\tDylan-Dog-Dead-of-Night\t2\nTales from Sanctuary City series\tTales-from-Sanctuary-City-series\t2\nRobin Hood: Men in Tights\tRobin-Hood-Men-in-Tights\t2\nJudge, 2014\tJudge-2014\t2\nNew Guy\tNew-Guy\t2\nApocalypto\tApocalypto\t2\nAdjustment Bureau\tAdjustment-Bureau\t2\nMurder by Death\tMurder-by-Death\t2\nPlace Beyond the Pines\tPlace-Beyond-the-Pines\t2\nUntil the Night\tUntil-the-Night\t2\nAll of My Heart\tAll-of-My-Heart\t2\nDefinitely, Maybe\tDefinitely-Maybe\t2\nExcalibur\tExcalibur\t2\nQuick and the Dead\tQuick-and-the-Dead\t2\nScary Stories to Tell in the Dark\tScary-Stories-to-Tell-in-the-Dark\t2\nNight of the Demons\tNight-of-the-Demons\t2\nLet It Shine\tLet-It-Shine\t2\nDead Snow\tDead-Snow\t2\nNorthmen: A Viking Saga\tNorthmen-A-Viking-Saga\t2\nDude, Where's My Car?\tDude-Where-s-My-Car\t2\nVantage Point\tVantage-Point\t2\nWay of the Dragon\tWay-of-the-Dragon\t2\nInvisible Sister\tInvisible-Sister\t2\nIchi the Killer\tIchi-the-Killer\t2\nCall\tCall\t2\nClockstoppers\tClockstoppers\t2\nGorky Park\tGorky-Park\t2\nDoctor Mordrid\tDoctor-Mordrid\t2\nRedemption\tRedemption\t2\nDeadgirl\tDeadgirl\t2\nHole, 2009\tHole-2009\t2\nNature of Nicholas\tNature-of-Nicholas\t2\nUntouchables\tUntouchables\t2\nCrank\tCrank\t2\nBaby Bootcamp\tBaby-Bootcamp\t2\nCake Eaters\tCake-Eaters\t2\nUpside-Down Magic\tUpside-Down-Magic\t2\nFather of the Bride\tFather-of-the-Bride\t2\nLong Kiss Goodnight\tLong-Kiss-Goodnight\t2\nEight Below\tEight-Below\t2\nNight Skies\tNight-Skies\t2\nPhantom of the Megaplex\tPhantom-of-the-Megaplex\t2\nLove Me If You Dare, 2003\tLove-Me-If-You-Dare-2003\t2\nGhost and Mrs. Muir\tGhost-and-Mrs-Muir\t2\nHomefront\tHomefront\t2\nSommersby\tSommersby\t2\nCandyman, 1992\tCandyman-1992\t2\nSwapped, 2026\tSwapped-2026\t2\nFactory Girl\tFactory-Girl\t2\nGrease Live!\tGrease-Live\t2\nWelcome to the Rileys\tWelcome-to-the-Rileys\t2\nG.B.F.\tG-B-F\t2\nNew York Minute\tNew-York-Minute\t2\nNezha Reborn\tNezha-Reborn\t2\nPatriot Games\tPatriot-Games\t2\nEmma\tEmma\t2\nWizard, 1989\tWizard-1989\t2\nKaboom\tKaboom\t2\nMy Father's Glory\tMy-Father-s-Glory\t2\nUrban Legend\tUrban-Legend\t2\nPeace, Love, & Misunderstanding\tPeace-Love-Misunderstanding\t2\nDream Lover, 1993\tDream-Lover-1993\t2\nRob Roy\tRob-Roy\t2\nRestoration\tRestoration\t2\nStepmom\tStepmom\t2\nWedding Crashers\tWedding-Crashers\t2\nDance of the Vampires\tDance-of-the-Vampires\t2\nBlind Side, 2009\tBlind-Side-2009\t2\nHappytime Murders\tHappytime-Murders\t2\nMax\tMax\t2\nFabricated City\tFabricated-City\t2\nStormbreaker\tStormbreaker\t2\nGirl in Lovers Lane\tGirl-in-Lovers-Lane\t2\nSuperstar\tSuperstar\t2\nDas Boot\tDas-Boot\t2\nTreasure Island, 1950\tTreasure-Island-1950\t2\nOdds\tOdds\t2\nMy Super Psycho Sweet 16\tMy-Super-Psycho-Sweet-16\t2\nA Wrinkle in Time\tA-Wrinkle-in-Time\t2\nChristmas Shoes\tChristmas-Shoes\t2\nA World Without Thieves\tA-World-Without-Thieves\t2\nTrouble In The Heights\tTrouble-In-The-Heights\t2\nPillow Book\tPillow-Book\t2\nHavoc\tHavoc\t2\nNine Months\tNine-Months\t2\nSplitting Adam\tSplitting-Adam\t2\nBefore Sunrise/Sunset/Midnight\tBefore-Sunrise-Sunset-Midnight\t2\nLadder 49\tLadder-49\t2\nBeautician and the Beast\tBeautician-and-the-Beast\t2\nCave\tCave\t2\nWe're the Millers\tWe-re-the-Millers\t2\nVivo\tVivo\t2\nReminiscence\tReminiscence\t2\nMoscow Chill\tMoscow-Chill\t2\nMad to Be Normal\tMad-to-Be-Normal\t2\nDen of Thieves\tDen-of-Thieves\t2\nHallam Foe\tHallam-Foe\t2\nHunt\tHunt\t2\nDreamscape\tDreamscape\t2\nBeverly Hills Cop\tBeverly-Hills-Cop\t2\nWhite House Down\tWhite-House-Down\t2\nPink Panther series\tPink-Panther-series\t2\nSister Act\tSister-Act\t2\nFlags of Our Fathers\tFlags-of-Our-Fathers\t2\nProm, 2011\tProm-2011\t2\nSpecials\tSpecials\t2\nDomestic Disturbance\tDomestic-Disturbance\t2\nKelly's Heroes\tKelly-s-Heroes\t2\nMiller's Crossing\tMiller-s-Crossing\t2\nShoot 'Em Up\tShoot-Em-Up\t2\nHello Herman\tHello-Herman\t2\nIdiocracy\tIdiocracy\t2\nMessenger: The Story of Joan of Ar...\tMessenger-The-Story-of-Joan-of-Arc\t2\nIn the Land of Women\tIn-the-Land-of-Women\t2\nChopping Mall\tChopping-Mall\t2\nLittle Nicholas\tLittle-Nicholas\t2\nRescuing Desire\tRescuing-Desire\t2\nDoomsday\tDoomsday\t2\nGallows\tGallows\t2\nA Frozen Flower\tA-Frozen-Flower\t2\nNight Watch, 2004\tNight-Watch-2004\t2\nVenomous\tVenomous\t2\nRust Creek\tRust-Creek\t2\nPaper Moon\tPaper-Moon\t2\nDon't Breathe\tDon-t-Breathe\t2\nBecause I Said So\tBecause-I-Said-So\t2\nDebt\tDebt\t2\nNature Unleashed\tNature-Unleashed\t2\nPrince of Tides\tPrince-of-Tides\t2\nMirror has Two Faces\tMirror-has-Two-Faces\t2\nWe Summon the Darkness\tWe-Summon-the-Darkness\t2\nNew in Town\tNew-in-Town\t2\nJackie's Back\tJackie-s-Back\t2\nManic\tManic\t2\nRomancing the Stone/Jewel of the N...\tRomancing-the-Stone-Jewel-of-the-Nile\t2\nMy Name is Nobody, 1973\tMy-Name-is-Nobody-1973\t2\nNeverknock\tNeverknock\t2\nRise: Blood Hunter\tRise-Blood-Hunter\t2\nNo One Lives\tNo-One-Lives\t2\nSix Ways to Sunday\tSix-Ways-to-Sunday\t2\nShadow of the Vampire\tShadow-of-the-Vampire\t2\nQuiet Ones, 2014\tQuiet-Ones-2014\t2\nPathology\tPathology\t2\nShank, 2009\tShank-2009\t2\nUndercover Blues\tUndercover-Blues\t2\nTeam America: World Police\tTeam-America-World-Police\t2\nIndian\tIndian\t2\nMan Who Shot Liberty Valance\tMan-Who-Shot-Liberty-Valance\t2\nAadi\tAadi\t2\nGoon\tGoon\t2\nByzantium\tByzantium\t2\nBirds\tBirds\t2\nSalvation, 2014\tSalvation-2014\t2\nMan from Earth\tMan-from-Earth\t2\nNormal Heart\tNormal-Heart\t2\nOne December Night\tOne-December-Night\t2\nClouds of Sils Maria\tClouds-of-Sils-Maria\t2\nStellaluna\tStellaluna\t2\nAfter.Life\tAfter-Life\t2\nMr. Smith Goes to Washington\tMr-Smith-Goes-to-Washington\t2\nAt Middleton\tAt-Middleton\t2\nWhite Squall\tWhite-Squall\t2\nRomeo Must Die\tRomeo-Must-Die\t2\nMystic Pizza\tMystic-Pizza\t2\nDaylight, 1996\tDaylight-1996\t2\nYouth, 2015\tYouth-2015\t2\nReturn to Me\tReturn-to-Me\t2\nBlack Balloon\tBlack-Balloon\t2\nBreaking Away\tBreaking-Away\t2\nHowl\tHowl\t2\nLost in Translation\tLost-in-Translation\t2\nRoyal Tenenbaums\tRoyal-Tenenbaums\t2\nDunwich Horror\tDunwich-Horror\t2\nShallow Grave, 1994\tShallow-Grave-1994\t2\nCherry, 2010\tCherry-2010\t2\nShaft\tShaft\t2\nIn Your Eyes\tIn-Your-Eyes\t2\nBattle of Surabaya\tBattle-of-Surabaya\t2\nComputer Wore Tennis Shoes\tComputer-Wore-Tennis-Shoes\t2\nDinocroc\tDinocroc\t2\nDon't Look Up\tDon-t-Look-Up\t2\nSeconds Apart\tSeconds-Apart\t2\nEmergency Declaration\tEmergency-Declaration\t2\nMars Attacks!\tMars-Attacks\t2\nWilloughbys\tWilloughbys\t2\nA Sound of Thunder\tA-Sound-of-Thunder\t2\nLincoln\tLincoln\t2\nThelma & Louise\tThelma-Louise\t2\nThree Men and a Baby\tThree-Men-and-a-Baby\t2\nReefer Madness\tReefer-Madness\t2\nLong, Long Trailer\tLong-Long-Trailer\t2\nBottoms\tBottoms\t2\nToy Soldiers, 1991\tToy-Soldiers-1991\t2\nPlan 9 from Outer Space\tPlan-9-from-Outer-Space\t2\nEquals\tEquals\t2\nIn Bruges\tIn-Bruges\t2\nFirst Love, 1977\tFirst-Love-1977\t2\nCommando\tCommando\t2\nSuite Française\tSuite-Fran%C3%A7aise\t2\nGigantic\tGigantic\t2\nNo Name on the Bullet\tNo-Name-on-the-Bullet\t2\nWyatt Earp\tWyatt-Earp\t2\nSpace Chimps\tSpace-Chimps\t2\nAnd Soon the Darkness, 2010\tAnd-Soon-the-Darkness-2010\t2\nFamily Stone\tFamily-Stone\t2\nMax Keeble's Big Move\tMax-Keeble-s-Big-Move\t2\nDan in Real Life\tDan-in-Real-Life\t2\nPossession, 2008\tPossession-2008\t2\nTenet\tTenet\t2\nEagle Eye\tEagle-Eye\t2\nShe Likes Girls\tShe-Likes-Girls\t2\nWelcome to the Punch\tWelcome-to-the-Punch\t2\nCellular\tCellular\t2\nJust Friends\tJust-Friends\t1\nJack Frost, 1998\tJack-Frost-1998\t1\nNumber 23\tNumber-23\t1\nFor the Love of Nancy\tFor-the-Love-of-Nancy\t1\nMan From Snowy River\tMan-From-Snowy-River\t1\nRoad to Perdition\tRoad-to-Perdition\t1\nMan Who Fell to Earth\tMan-Who-Fell-to-Earth\t1\nKiss of the Dragon\tKiss-of-the-Dragon\t1\nFive Feet Apart\tFive-Feet-Apart\t1\nCashback\tCashback\t1\nKung Pow: Enter the Fist\tKung-Pow-Enter-the-Fist\t1\nSolomon Kane\tSolomon-Kane\t1\nWar Machine, 2026\tWar-Machine-2026\t1\nCottage\tCottage\t1\nCamp Nowhere\tCamp-Nowhere\t1\nGirl With the Dragon Tattoo\tGirl-With-the-Dragon-Tattoo\t1\nRiddler's Moon\tRiddler-s-Moon\t1\nInside Llewyn Davis\tInside-Llewyn-Davis\t1\nGypsy 83\tGypsy-83\t1\nBilly Jack\tBilly-Jack\t1\nBefore I Disappear\tBefore-I-Disappear\t1\nM\tM\t1\nA Million Happy Nows\tA-Million-Happy-Nows\t1\nDismissed\tDismissed\t1\nHigh Road\tHigh-Road\t1\nOur Times\tOur-Times\t1\nCoffee\tCoffee\t1\nMother!\tMother\t1\nAway from Her\tAway-from-Her\t1\nThings We Lost in the Fire\tThings-We-Lost-in-the-Fire\t1\nLo\tLo\t1\nEdge of Love\tEdge-of-Love\t1\nRevenge, 1990\tRevenge-1990\t1\nThe Last Warrior\tThe-Last-Warrior\t1\nRicki and the Flash\tRicki-and-the-Flash\t1\nTo the Bone\tTo-the-Bone\t1\nClandestine Childhood\tClandestine-Childhood\t1\nFire and Ice, 1983\tFire-and-Ice-1983\t1\nFrom Paris with Love\tFrom-Paris-with-Love\t1\nDue Date\tDue-Date\t1\nNaked, 1993\tNaked-1993\t1\nChained\tChained\t1\nKilling Gene\tKilling-Gene\t1\nMy Brother\tMy-Brother\t1\nBig Hearted Will Take the Bride\tBig-Hearted-Will-Take-the-Bride\t1\nMegan Is Missing\tMegan-Is-Missing\t1\nBefore the Fall, 2016\tBefore-the-Fall-2016\t1\nEmbrace of the Vampire\tEmbrace-of-the-Vampire\t1\nMarry Me\tMarry-Me\t1\nIchi\tIchi\t1\nLike Crazy\tLike-Crazy\t1\nQuints\tQuints\t1\nFlaming Star\tFlaming-Star\t1\nFist of Fury\tFist-of-Fury\t1\nSpellbound, 2024\tSpellbound-2024\t1\nDeuce Bigalow\tDeuce-Bigalow\t1\nMystery, Alaska\tMystery-Alaska\t1\nBig Boss\tBig-Boss\t1\nFresh\tFresh\t1\nWhite Chicks\tWhite-Chicks\t1\nDiary of Ellen Rimbauer\tDiary-of-Ellen-Rimbauer\t1\nShadows in the Sun, 2005\tShadows-in-the-Sun-2005\t1\nRobin Hood, 2018\tRobin-Hood-2018\t1\nRunaway Jury\tRunaway-Jury\t1\nHeat\tHeat\t1\nBye Bye Love, 1995\tBye-Bye-Love-1995\t1\nDracula's Daughter\tDracula-s-Daughter\t1\nFinal Countdown\tFinal-Countdown\t1\nAlbion: The Enchanted Stallion\tAlbion-The-Enchanted-Stallion\t1\nDog Man\tDog-Man\t1\nRuins\tRuins\t1\nTwo-Lane Blacktop\tTwo-Lane-Blacktop\t1\nUndrafted\tUndrafted\t1\nRover, 2014\tRover-2014\t1\nBastille Day\tBastille-Day\t1\nGridiron Gang\tGridiron-Gang\t1\nPrivate Romeo\tPrivate-Romeo\t1\nGo Figure\tGo-Figure\t1\nForbidden Warrior\tForbidden-Warrior\t1\nKolya\tKolya\t1\nSeventh Son\tSeventh-Son\t1\nZulu, 2013\tZulu-2013\t1\nNet 2.0\tNet-2-0\t1\nMerry Christmas Mr. Lawrence\tMerry-Christmas-Mr-Lawrence\t1\nRed Sands\tRed-Sands\t1\nBook of Stars\tBook-of-Stars\t1\nAs Far As My Feet Will Carry Me\tAs-Far-As-My-Feet-Will-Carry-Me\t1\nEnough Said\tEnough-Said\t1\nUsual Suspects\tUsual-Suspects\t1\nStraw Dogs\tStraw-Dogs\t1\nHow to Deal\tHow-to-Deal\t1\nWilde\tWilde\t1\nJingle All the Way\tJingle-All-the-Way\t1\nTwelve\tTwelve\t1\nWendell & Wild\tWendell-Wild\t1\nDiary of a Serial Killer\tDiary-of-a-Serial-Killer\t1\nHick\tHick\t1\nSteel Magnolias\tSteel-Magnolias\t1\nLean on Me\tLean-on-Me\t1\nWhispering Corridors\tWhispering-Corridors\t1\nLast Rites of Ransom Pride\tLast-Rites-of-Ransom-Pride\t1\nGuarding Tess\tGuarding-Tess\t1\nBasket Case\tBasket-Case\t1\nCaine Mutiny\tCaine-Mutiny\t1\nBrave One, 2007\tBrave-One-2007\t1\nDog Pound\tDog-Pound\t1\nGhost Graduation\tGhost-Graduation\t1\nAngela's Christmas\tAngela-s-Christmas\t1\nNavy Lark\tNavy-Lark\t1\nAdventures in LaLaLoopsy Land\tAdventures-in-LaLaLoopsy-Land\t1\nProject Power, 2020\tProject-Power-2020\t1\nMan Without a Face\tMan-Without-a-Face\t1\nBeyond Glory, 1948\tBeyond-Glory-1948\t1\nOut to Sea\tOut-to-Sea\t1\nElizabethtown\tElizabethtown\t1\nKasoor\tKasoor\t1\nMy Mother's Castle\tMy-Mother-s-Castle\t1\n47 Ronin\t47-Ronin\t1\nUnfaithful, 2002\tUnfaithful-2002\t1\nInto the Fire\tInto-the-Fire\t1\nDeliverance\tDeliverance\t1\nChase, 2009\tChase-2009\t1\nHarold and the Purple Crayon\tHarold-and-the-Purple-Crayon\t1\nAppaloosa, 2008\tAppaloosa-2008\t1\nNightcomers\tNightcomers\t1\nFour Lions\tFour-Lions\t1\nOllie Klublershturf vs. the Nazis\tOllie-Klublershturf-vs-the-Nazis\t1\nRaging Bull\tRaging-Bull\t1\nHaunting of Molly Hartley\tHaunting-of-Molly-Hartley\t1\nI Am Mother\tI-Am-Mother\t1\nLast Days Of Pompeii\tLast-Days-Of-Pompeii\t1\nQuiet Man\tQuiet-Man\t1\nDumb and Dumber\tDumb-and-Dumber\t1\nPlaying by Heart\tPlaying-by-Heart\t1\nCowgirls n' Angels\tCowgirls-n-Angels\t1\nCurse of the Wolf\tCurse-of-the-Wolf\t1\nFool's Gold\tFool-s-Gold\t1\nRepo Men, 2010\tRepo-Men-2010\t1\nShall We Dance?\tShall-We-Dance\t1\nWild Hogs\tWild-Hogs\t1\nObsession, 2025\tObsession-2025\t1\nJay and Silent Bob Strike Back\tJay-and-Silent-Bob-Strike-Back\t1\nLittle Darlings, 1980\tLittle-Darlings-1980\t1\nCats, 2019\tCats-2019\t1\nGirlfight\tGirlfight\t1\nOng-Bak\tOng-Bak\t1\nHart's War\tHart-s-War\t1\nPrayer Of the Rollerboys\tPrayer-Of-the-Rollerboys\t1\nAmerican Gun\tAmerican-Gun\t1\nBoiler Room\tBoiler-Room\t1\nUnaccompanied Minors\tUnaccompanied-Minors\t1\nSupercross\tSupercross\t1\n8 Women\t8-Women\t1\nHost, 2006\tHost-2006\t1\nCarefree\tCarefree\t1\nCaptive Hearts, 2005\tCaptive-Hearts-2005\t1\nPerfect Sense\tPerfect-Sense\t1\nStorm Riders\tStorm-Riders\t1\nTenderness, 2009\tTenderness-2009\t1\nRemember the Daze\tRemember-the-Daze\t1\nCold Around the Heart\tCold-Around-the-Heart\t1\nGeorgia Rule\tGeorgia-Rule\t1\nRocketeer\tRocketeer\t1\nBest of Men\tBest-of-Men\t1\nCaptain Lightfoot\tCaptain-Lightfoot\t1\nOn The Waterfront\tOn-The-Waterfront\t1\nHer, 2013\tHer-2013\t1\nBeautiful Dreamer\tBeautiful-Dreamer\t1\nPrimal Fear\tPrimal-Fear\t1\nWarrior's Way\tWarrior-s-Way\t1\nOut of Africa\tOut-of-Africa\t1\nCatch and Release\tCatch-and-Release\t1\nDope\tDope\t1\nBattle for Terra\tBattle-for-Terra\t1\nFather Goose\tFather-Goose\t1\nLove and Monsters\tLove-and-Monsters\t1\nMister Roberts\tMister-Roberts\t1\nOther Man, 2008\tOther-Man-2008\t1\nWolf's Hole\tWolf-s-Hole\t1\nMan on a Ledge\tMan-on-a-Ledge\t1\nCop and a Half\tCop-and-a-Half\t1\nKeeping Mum\tKeeping-Mum\t1\nStonewall\tStonewall\t1\nArizona Dream\tArizona-Dream\t1\nShaggy Dog\tShaggy-Dog\t1\nFinishing Touch\tFinishing-Touch\t1\nPlaying with Fire\tPlaying-with-Fire\t1\nDevil All the Time\tDevil-All-the-Time\t1\nConspiracy Theory\tConspiracy-Theory\t1\nJackie Brown\tJackie-Brown\t1\nRecruit\tRecruit\t1\nGetting Even with Dad\tGetting-Even-with-Dad\t1\nMurder Party\tMurder-Party\t1\nClass Rank\tClass-Rank\t1\nAnother Earth\tAnother-Earth\t1\nMachete, 2010\tMachete-2010\t1\nGlass House\tGlass-House\t1\nAnimalypmics\tAnimalypmics\t1\nNo Reservations\tNo-Reservations\t1\nFree Birds\tFree-Birds\t1\nCake/Caca Milis\tCake-Caca-Milis\t1\nJeruzalem\tJeruzalem\t1\nSoloist\tSoloist\t1\nState of Grace\tState-of-Grace\t1\nRoll Bounce\tRoll-Bounce\t1\nBasic Instinct\tBasic-Instinct\t1\nDown in the Valley\tDown-in-the-Valley\t1\nHoliday in the Sun\tHoliday-in-the-Sun\t1\nStreetDance 3D\tStreetDance-3D\t1\nPerfect Score\tPerfect-Score\t1\nMan, 2005\tMan-2005\t1\nStop-Loss\tStop-Loss\t1\nFirst Kid\tFirst-Kid\t1\nLa torre de Suso\tLa-torre-de-Suso\t1\nSecret Garden, 2017\tSecret-Garden-2017\t1\nHope Floats\tHope-Floats\t1\nPalm Springs\tPalm-Springs\t1\nNun\tNun\t1\n2LDK\t2LDK\t1\nTime Lapse\tTime-Lapse\t1\nCaffeine\tCaffeine\t1\nWhistleblower\tWhistleblower\t1\nGood Doctor\tGood-Doctor\t1\nPeggy Sue Got Married\tPeggy-Sue-Got-Married\t1\nCatch That Kid\tCatch-That-Kid\t1\nSky\tSky\t1\nStonehenge Apocalypse\tStonehenge-Apocalypse\t1\nRun the Tide\tRun-the-Tide\t1\nNight Shift, 1982\tNight-Shift-1982\t1\nOut of Sight\tOut-of-Sight\t1\nAll The Queen's Men\tAll-The-Queen-s-Men\t1\nAmateur, 2025\tAmateur-2025\t1\nJoe Versus the Volcano\tJoe-Versus-the-Volcano\t1\nWar of the Arrows\tWar-of-the-Arrows\t1\nMoney Monster\tMoney-Monster\t1\nVoices, 2014\tVoices-2014\t1\nUmbrage\tUmbrage\t1\nStuck on You\tStuck-on-You\t1\nIrrefutable Truth about Demons\tIrrefutable-Truth-about-Demons\t1\nBarefoot in the Park\tBarefoot-in-the-Park\t1\nSlug Street Scrappers\tSlug-Street-Scrappers\t1\nWitches of Eastwick\tWitches-of-Eastwick\t1\nRebound\tRebound\t1\nFlight Before Christmas\tFlight-Before-Christmas\t1\nPoint of no Return\tPoint-of-no-Return\t1\nThree Thousand Years of Longing\tThree-Thousand-Years-of-Longing\t1\nAll Good Things\tAll-Good-Things\t1\nTransamerica\tTransamerica\t1\nHobo with a Shotgun\tHobo-with-a-Shotgun\t1\nBorstal Boy\tBorstal-Boy\t1\nA Bear Named Winnie\tA-Bear-Named-Winnie\t1\nDate Night\tDate-Night\t1\nCraft: Legacy\tCraft-Legacy\t1\nJumpin' Jack Flash\tJumpin-Jack-Flash\t1\nCafe Daikanyama\tCafe-Daikanyama\t1\nI Now Pronounce You Chuck & Larry\tI-Now-Pronounce-You-Chuck-Larry\t1\nBlame\tBlame\t1\nMaggie\tMaggie\t1\nValhalla Rising\tValhalla-Rising\t1\nCome As You Are/Hasta La Vista!\tCome-As-You-Are-Hasta-La-Vista\t1\nRailway Man\tRailway-Man\t1\nShe's Out of My League\tShe-s-Out-of-My-League\t1\nOdd Girl Out\tOdd-Girl-Out\t1\nSurvival of the Dead\tSurvival-of-the-Dead\t1\nFinding Forrester\tFinding-Forrester\t1\nBandage\tBandage\t1\nConstant Gardener\tConstant-Gardener\t1\nI Know Who Killed Me\tI-Know-Who-Killed-Me\t1\nFinal Exam\tFinal-Exam\t1\nImaginary Heroes\tImaginary-Heroes\t1\nTwo Weeks with Love\tTwo-Weeks-with-Love\t1\nBlack Death\tBlack-Death\t1\nDead 7\tDead-7\t1\nCurdled\tCurdled\t1\nCaptain EO\tCaptain-EO\t1\nParking\tParking\t1\nKeep, 1983\tKeep-1983\t1\nCool Cat series\tCool-Cat-series\t1\nCreepshow\tCreepshow\t1\nAlbatross\tAlbatross\t1\nChristmas Contract\tChristmas-Contract\t1\nWaterloo Bridge, 1940\tWaterloo-Bridge-1940\t1\nGet Him to the Greek\tGet-Him-to-the-Greek\t1\nPrivate Eyes, 1980\tPrivate-Eyes-1980\t1\nSubstance\tSubstance\t1\nOn Deadly Ground\tOn-Deadly-Ground\t1\nFeast of Love\tFeast-of-Love\t1\nK-PAX\tK-PAX\t1\nHundred-Foot Journey\tHundred-Foot-Journey\t1\nDanny Collins\tDanny-Collins\t1\nMiracle in Lane 2\tMiracle-in-Lane-2\t1\nHotel for Dogs\tHotel-for-Dogs\t1\nTen Commandments\tTen-Commandments\t1\nCleopatra\tCleopatra\t1\nNewcastle\tNewcastle\t1\nHope Springs\tHope-Springs\t1\nDead Men Don't Wear Plaid\tDead-Men-Don-t-Wear-Plaid\t1\nStir of Echoes\tStir-of-Echoes\t1\nAdmirable Crichton\tAdmirable-Crichton\t1\nElvis, 2022\tElvis-2022\t1\nReaping\tReaping\t1\nSurfer, Dude\tSurfer-Dude\t1\nI Am David\tI-Am-David\t1\nWet Hot American Summer\tWet-Hot-American-Summer\t1\nMinistry of Ungentlemanly Warfare\tMinistry-of-Ungentlemanly-Warfare\t1\nBig Fat Liar\tBig-Fat-Liar\t1\nBlack Phone\tBlack-Phone\t1\nAll the King's Men\tAll-the-King-s-Men\t1\nA Royal Christmas\tA-Royal-Christmas\t1\nBara no Konrei\tBara-no-Konrei\t1\nCon Express\tCon-Express\t1\nIron Sky\tIron-Sky\t1\nBatman serial, 1943\tBatman-serial-1943\t1\nI Spit on Your Grave\tI-Spit-on-Your-Grave\t1\nIron Will\tIron-Will\t1\nBorrowed Hearts\tBorrowed-Hearts\t1\nEnd of Watch\tEnd-of-Watch\t1\nMan Who Laughs\tMan-Who-Laughs\t1\nMatthias & Maxime\tMatthias-Maxime\t1\nEvil Things\tEvil-Things\t1\nJack and the Beanstalk: The Real S...\tJack-and-the-Beanstalk-The-Real-Story\t1\nLittle Favour\tLittle-Favour\t1\nFurry Vengeance\tFurry-Vengeance\t1\nBabysitters, 2007\tBabysitters-2007\t1\nWaiting To Exhale\tWaiting-To-Exhale\t1\nCondemned, 2007\tCondemned-2007\t1\nGuilty, 1992\tGuilty-1992\t1\nTime Bandits\tTime-Bandits\t1\nBangkok Love Story\tBangkok-Love-Story\t1\nMillion Dollar Arm\tMillion-Dollar-Arm\t1\nSierra Burgess Is a Loser\tSierra-Burgess-Is-a-Loser\t1\nMercury Rising\tMercury-Rising\t1\nAirplane!\tAirplane\t1\nShowdown In Little Tokyo\tShowdown-In-Little-Tokyo\t1\nMimic\tMimic\t1\nZeus and Roxanne\tZeus-and-Roxanne\t1\nGreat Wolf Pack\tGreat-Wolf-Pack\t1\nManiac, 2012\tManiac-2012\t1\nSee How They Run, 2022\tSee-How-They-Run-2022\t1\nLove and Other Drugs\tLove-and-Other-Drugs\t1\nBasement Jack\tBasement-Jack\t1\nTess of the D'Urbervilles\tTess-of-the-D-Urbervilles\t1\nLegends of the Hidden Temple\tLegends-of-the-Hidden-Temple\t1\nUninvited\tUninvited\t1\nFrom BeiJing with Love\tFrom-BeiJing-with-Love\t1\nOutsourced\tOutsourced\t1\nPerfect Host\tPerfect-Host\t1\nBuffalo '66\tBuffalo-66\t1\nWeekend, 2011\tWeekend-2011\t1\nTuristas\tTuristas\t1\nChatroom\tChatroom\t1\nUnfriended\tUnfriended\t1\nMolly Maxwell\tMolly-Maxwell\t1\nGreatest Game Ever Played\tGreatest-Game-Ever-Played\t1\nNetherBeast Incorporated\tNetherBeast-Incorporated\t1\nQueen’s Corgi\tQueen-s-Corgi\t1\nThree Billboards Outside Ebbing, M...\tThree-Billboards-Outside-Ebbing-Missouri\t1\nRemo Williams\tRemo-Williams\t1\nTau\tTau\t1\nStar, 2017\tStar-2017\t1\nCity Slickers\tCity-Slickers\t1\nHidden Figures\tHidden-Figures\t1\nRun Fatboy Run\tRun-Fatboy-Run\t1\nMonster's Ball\tMonster-s-Ball\t1\nHatching Pete\tHatching-Pete\t1\nBack to Gaya\tBack-to-Gaya\t1\nElvira: Mistress of the Dark\tElvira-Mistress-of-the-Dark\t1\nPsycho Beach Party\tPsycho-Beach-Party\t1\nWidows\tWidows\t1\nTrailer Park of Terror\tTrailer-Park-of-Terror\t1\nIncredible Mr. Limpet\tIncredible-Mr-Limpet\t1\nLooney Tunes: Back in Action\tLooney-Tunes-Back-in-Action\t1\nEverybody Wants Some!!\tEverybody-Wants-Some\t1\nRun Lola Run\tRun-Lola-Run\t1",
  play: "Screenplays\tScreenplays\t46500\nRENT\tRENT\t6900\nWicked\tWicked\t6700\nLes Misérables\tLes-Mis%C3%A9rables\t3500\nCats\tCats\t3400\nShakespeare\tShakespeare\t2300\nHamilton\tHamilton\t2100\nNewsies\tNewsies\t1200\nStarship\tStarship\t593\nSpring Awakening\tSpring-Awakening\t484\n13\t13\t434\nDr. Horrible's Sing-Along Blog\tDr-Horrible-s-Sing-Along-Blog\t416\nWe Will Rock You\tWe-Will-Rock-You\t365\nNext to Normal\tNext-to-Normal\t357\nLove Never Dies\tLove-Never-Dies\t345\nBook of Mormon\tBook-of-Mormon\t331\nPhantom of the Opera\tPhantom-of-the-Opera\t304\nLittle Shop of Horrors\tLittle-Shop-of-Horrors\t258\nDear Evan Hansen\tDear-Evan-Hansen\t258\nRomeo & Juliet\tRomeo-Juliet\t235\nProducers\tProducers\t220\nBe More Chill\tBe-More-Chill\t220\nAmerican Idiot\tAmerican-Idiot\t211\nLegally Blonde\tLegally-Blonde\t196\nSweeney Todd\tSweeney-Todd\t142\nTanz der Vampire\tTanz-der-Vampire\t137\nAvenue Q\tAvenue-Q\t130\nBare\tBare\t126\nJesus Christ Superstar\tJesus-Christ-Superstar\t124\nInto the Woods\tInto-the-Woods\t123\nA Gentleman's Guide to Love and Mu...\tA-Gentleman-s-Guide-to-Love-and-Murder\t119\nChess\tChess\t113\nMacbeth\tMacbeth\t110\nMozart, l'opéra rock\tMozart-l-op%C3%A9ra-rock\t96\nA Midsummer's Night Dream\tA-Midsummer-s-Night-Dream\t92\nStarlight Express\tStarlight-Express\t91\nAnnie\tAnnie\t91\nOliver!\tOliver\t89\nCirque du Soleil\tCirque-du-Soleil\t84\nHeathers\tHeathers\t75\nScene\tScene\t72\nElisabeth\tElisabeth\t71\nHadestown\tHadestown\t66\nMuch Ado About Nothing\tMuch-Ado-About-Nothing\t66\n1776\t1776\t66\nJekyll & Hyde\tJekyll-Hyde\t64\nHoly Musical B@man!\tHoly-Musical-B-man\t63\nIn the Heights\tIn-the-Heights\t61\nSeussical\tSeussical\t61\nHair\tHair\t61\nRoméo et Juliette: de la Haine à l...\tRom%C3%A9o-et-Juliette-de-la-Haine-%C3%A0-l-Amour\t59\nAnastasia\tAnastasia\t58\nTeniMyu\tTeniMyu\t57\nGuys and Dolls\tGuys-and-Dolls\t55\nFame\tFame\t54\nMusic Man\tMusic-Man\t50\nGypsy\tGypsy\t48\nFiddler on the Roof\tFiddler-on-the-Roof\t47\nWest Side Story\tWest-Side-Story\t41\n9 to 5\t9-to-5\t41\nNutcracker\tNutcracker\t41\nOthello\tOthello\t40\nAida\tAida\t39\nHairspray\tHairspray\t38\nBig Bang\tBig-Bang\t37\nSeven Brides for Seven Brothers\tSeven-Brides-for-Seven-Brothers\t37\nJersey Boys\tJersey-Boys\t36\nA Doll's House\tA-Doll-s-House\t35\nSound of Music\tSound-of-Music\t35\nMiss Saigon\tMiss-Saigon\t35\nGhost\tGhost\t34\nBonnie & Clyde\tBonnie-Clyde\t34\nCompany\tCompany\t34\nKing and I\tKing-and-I\t29\nAntigone\tAntigone\t28\nBye Bye Birdie\tBye-Bye-Birdie\t28\nOnce on This Island\tOnce-on-This-Island\t28\n25th Annual Putnam County Spelling...\t25th-Annual-Putnam-County-Spelling-Bee\t27\nBat Boy: The Musical\tBat-Boy-The-Musical\t26\nRazia's Shadow\tRazia-s-Shadow\t25\nPassion\tPassion\t25\nA Chorus Line\tA-Chorus-Line\t25\nAddams Family\tAddams-Family\t24\nSix\tSix\t23\nMy Fair Lady\tMy-Fair-Lady\t23\nIf/Then\tIf-Then\t22\nFantasticks\tFantasticks\t21\nOklahoma!\tOklahoma\t21\nNotre Dame de Paris\tNotre-Dame-de-Paris\t21\nWall\tWall\t21\nBLACK PEARL\tBLACK-PEARL\t20\nLast Five Years\tLast-Five-Years\t20\nAnything Goes\tAnything-Goes\t20\nBLACK & WHITE\tBLACK-WHITE\t19\nOedipus the King\tOedipus-the-King\t19\nWonderland\tWonderland\t19\nGuy Who Didn't Like Musicals\tGuy-Who-Didn-t-Like-Musicals\t18\nExtinction\tExtinction\t18\nCome From Away\tCome-From-Away\t17\nSunset Boulevard\tSunset-Boulevard\t17\nRide The Cyclone\tRide-The-Cyclone\t17\nUrinetown\tUrinetown\t17\n1789: les amants de la Bastille\t1789-les-amants-de-la-Bastille\t16\nZombie Prom\tZombie-Prom\t16\nRosencranz and Guilderstern Are De...\tRosencranz-and-Guilderstern-Are-Dead\t15\nEvita\tEvita\t15\nCabaret\tCabaret\t15\nA Man of No Importance\tA-Man-of-No-Importance\t15\nCyrano de Bergerac\tCyrano-de-Bergerac\t15\nMonty Python's Spamalot\tMonty-Python-s-Spamalot\t14\nBlack Friday\tBlack-Friday\t14\nOur Town\tOur-Town\t13\nPriscilla, Queen of the Desert\tPriscilla-Queen-of-the-Desert\t13\nTwelfth Night\tTwelfth-Night\t13\nHow to Succeed in Business Without...\tHow-to-Succeed-in-Business-Without-Really-Trying\t12\nCurtains\tCurtains\t12\nDreamgirls\tDreamgirls\t12\nYoung Frankenstein\tYoung-Frankenstein\t12\nMary Poppins\tMary-Poppins\t12\nCloser\tCloser\t12\nAll Shook Up\tAll-Shook-Up\t12\nYou Can't Take It With You\tYou-Can-t-Take-It-With-You\t12\n42nd Street\t42nd-Street\t12\nGrease\tGrease\t11\nGodspell\tGodspell\t11\nAlmost, Maine\tAlmost-Maine\t11\nBandstand\tBandstand\t11\nAssassins\tAssassins\t11\nCinderella\tCinderella\t10\nUnder Milk Wood\tUnder-Milk-Wood\t10\nSpies Are Forever\tSpies-Are-Forever\t10\nFootloose\tFootloose\t10\nRebecca\tRebecca\t9\nWaitress\tWaitress\t9\nA Raisin in the Sun\tA-Raisin-in-the-Sun\t9\nImportance Of Being Earnest\tImportance-Of-Being-Earnest\t9\nA Wazak Love Story\tA-Wazak-Love-Story\t9\nMagic Flute\tMagic-Flute\t8\nParade\tParade\t8\nI Kissed a Vampire\tI-Kissed-a-Vampire\t8\nThoroughly Modern Millie\tThoroughly-Modern-Millie\t8\nArsenic and Old Lace\tArsenic-and-Old-Lace\t7\nChildren of Eden\tChildren-of-Eden\t7\nProm\tProm\t7\nMousetrap\tMousetrap\t7\nTwelve Angry Men\tTwelve-Angry-Men\t6\nDog Sees God: Confessions of a Tee...\tDog-Sees-God-Confessions-of-a-Teenage-Blockhead\t6\nDrood\tDrood\t6\nThree Musketeers\tThree-Musketeers\t6\nPirates of Penzance\tPirates-of-Penzance\t6\nAnimal Dance\tAnimal-Dance\t6\nBlast!\tBlast\t6\nRock Musical Bleach\tRock-Musical-Bleach\t5\nFrogs\tFrogs\t5\nCarmen\tCarmen\t5\nSunday in the Park with George\tSunday-in-the-Park-with-George\t5\nJoseph and the Amazing Technicolor...\tJoseph-and-the-Amazing-Technicolor-Dreamcoat\t5\nMean Girls\tMean-Girls\t5\nPirate Queen\tPirate-Queen\t4\nOnce Upon a Mattress\tOnce-Upon-a-Mattress\t4\nRock of Ages\tRock-of-Ages\t4\nWild Party, Lippa\tWild-Party-Lippa\t4\nAyakashi Kitan\tAyakashi-Kitan\t4\nLord of the Dance\tLord-of-the-Dance\t4\nJourney's End\tJourney-s-End\t4\nDracula, l'amour plus fort que la ...\tDracula-l-amour-plus-fort-que-la-mort\t4\nBlood Brothers\tBlood-Brothers\t4\nHonk!\tHonk\t4\nDoctor Faustus\tDoctor-Faustus\t4\nSouth Pacific\tSouth-Pacific\t3\nMikado\tMikado\t3\nabc Akasaka Boys Cabaret\tabc-Akasaka-Boys-Cabaret\t3\nLe Roi Soleil\tLe-Roi-Soleil\t3\nDamn Yankees\tDamn-Yankees\t3\nBat Out of Hell\tBat-Out-of-Hell\t3\nPippin\tPippin\t3\nJohn & Jen\tJohn-Jen\t2\nWhistle Down the Wind\tWhistle-Down-the-Wind\t2\nBlithe Spirit\tBlithe-Spirit\t2\nSpider-Man: Turn Off the Dark\tSpider-Man-Turn-Off-the-Dark\t2\nTitanic\tTitanic\t2\nWild Party, LaChiusa\tWild-Party-LaChiusa\t2\nIolanthe\tIolanthe\t2\nNatasha, Pierre & the Great Comet ...\tNatasha-Pierre-the-Great-Comet-of-1812\t2\nZanna, Don't!\tZanna-Don-t\t2\nMetaphasia\tMetaphasia\t2\nRite of Spring\tRite-of-Spring\t2\nSide Show\tSide-Show\t2\nAtlantis\tAtlantis\t2\nState Fair\tState-Fair\t2\nAn American in Paris\tAn-American-in-Paris\t2\nRobin Hood: The Courtship of Allan...\tRobin-Hood-The-Courtship-of-Allan-A-Dale\t2\nBright Star\tBright-Star\t2\nSherlock Holmes: The Final Adventu...\tSherlock-Holmes-The-Final-Adventure\t2\nFrisky & Mannish\tFrisky-Mannish\t1\nNice Work If You Can Get It\tNice-Work-If-You-Can-Get-It\t1\nInventing Van Gogh\tInventing-Van-Gogh\t1\nDogfight\tDogfight\t1\nThreepenny Opera\tThreepenny-Opera\t1\nCamelot\tCamelot\t1\nBrigadoon\tBrigadoon\t1\nBald Soprano\tBald-Soprano\t1\nParis Letter\tParis-Letter\t1\nBloody Bloody Andrew Jackson\tBloody-Bloody-Andrew-Jackson\t1\nMan of La Mancha\tMan-of-La-Mancha\t1\nSister Act\tSister-Act\t1",
  tv: "Supernatural\tSupernatural\t127000\nGlee\tGlee\t107000\nDoctor Who\tDoctor-Who\t76700\nSherlock\tSherlock\t59000\nOnce Upon a Time\tOnce-Upon-a-Time\t53300\nBuffy: The Vampire Slayer\tBuffy-The-Vampire-Slayer\t51500\nNCIS\tNCIS\t41800\nVampire Diaries\tVampire-Diaries\t39500\nCriminal Minds\tCriminal-Minds\t32600\nStargate: SG-1\tStargate-SG-1\t30800\nCSI\tCSI\t27800\nMerlin\tMerlin\t27200\nTeen Wolf\tTeen-Wolf\t24800\nCastle\tCastle\t23800\nPower Rangers\tPower-Rangers\t21500\nHouse, M.D.\tHouse-M-D\t21100\nGrey's Anatomy\tGrey-s-Anatomy\t20400\nBones\tBones\t20300\nWalking Dead\tWalking-Dead\t19800\nLaw and Order: SVU\tLaw-and-Order-SVU\t18900\nStargate: Atlantis\tStargate-Atlantis\t18900\nGilmore Girls\tGilmore-Girls\t18700\nTorchwood\tTorchwood\t16500\nDegrassi\tDegrassi\t16200\nVictorious\tVictorious\t14800\nSmallville\tSmallville\t14600\nBig Time Rush\tBig-Time-Rush\t14400\nOne Tree Hill\tOne-Tree-Hill\t14100\nCharmed\tCharmed\t14100\niCarly\tiCarly\t13100\nX-Files\tX-Files\t12400\nHannah Montana\tHannah-Montana\t11000\nGame of Thrones\tGame-of-Thrones\t11000\nPretty Little Liars\tPretty-Little-Liars\t10800\nStarTrek: Voyager\tStarTrek-Voyager\t10400\nCSI: New York\tCSI-New-York\t10400\n100\t100\t10100\nLost\tLost\t9800\nDownton Abbey\tDownton-Abbey\t9400\nMentalist\tMentalist\t9400\nAngel, 1999\tAngel-1999\t9400\nHawaii Five-0\tHawaii-Five-0\t9300\nArrow\tArrow\t9300\nGeneral Hospital\tGeneral-Hospital\t8900\nRizzoli & Isles\tRizzoli-Isles\t8500\nAustin & Ally\tAustin-Ally\t8300\nAgents of S.H.I.E.L.D.\tAgents-of-S-H-I-E-L-D\t8100\nStarTrek: The Original Series\tStarTrek-The-Original-Series\t7400\nSonny with a Chance\tSonny-with-a-Chance\t7300\nFlash\tFlash\t7100\nFirefly\tFirefly\t7100\nBig Bang Theory\tBig-Bang-Theory\t7100\nNCIS: Los Angeles\tNCIS-Los-Angeles\t6600\nDark Angel\tDark-Angel\t6600\nCSI: Miami\tCSI-Miami\t6500\nHeroes\tHeroes\t6400\nO.C.\tO-C\t6400\nThunderbirds\tThunderbirds\t6100\nHouse of Anubis\tHouse-of-Anubis\t6100\nSupergirl\tSupergirl\t6000\nFriends\tFriends\t6000\nWest Wing\tWest-Wing\t5700\nBattlestar Galactica: 2003\tBattlestar-Galactica-2003\t5400\nC.I.D.\tC-I-D\t5400\nER\tER\t5400\nChuck\tChuck\t5300\nJAG\tJAG\t5300\nStarTrek: The Next Generation\tStarTrek-The-Next-Generation\t5300\nSuits\tSuits\t5200\nLife With Derek\tLife-With-Derek\t4800\nAlias\tAlias\t4800\nTrue Blood\tTrue-Blood\t4700\nStarTrek: Enterprise\tStarTrek-Enterprise\t4700\nVeronica Mars\tVeronica-Mars\t4700\nGirl Meets World\tGirl-Meets-World\t4700\nPsych\tPsych\t4700\nEXO Next Door\tEXO-Next-Door\t4500\nStranger Things, 2016\tStranger-Things-2016\t4500\nWhite Collar\tWhite-Collar\t4400\nLaw and Order: CI\tLaw-and-Order-CI\t4400\nWizards of Waverly Place\tWizards-of-Waverly-Place\t4300\nLeverage\tLeverage\t4100\nNumb3rs\tNumb3rs\t4000\nSons of Anarchy\tSons-of-Anarchy\t3900\nRoswell\tRoswell\t3900\nPrimeval\tPrimeval\t3800\nChicago PD\tChicago-PD\t3800\nRookie Blue\tRookie-Blue\t3700\nMan From UNCLE\tMan-From-UNCLE\t3700\nKamen Rider Series\tKamen-Rider-Series\t3600\nCasualty\tCasualty\t3500\nXena: Warrior Princess\tXena-Warrior-Princess\t3400\nPerson of Interest\tPerson-of-Interest\t3400\nSanctuary\tSanctuary\t3300\nFringe\tFringe\t3300\nRobin Hood BBC\tRobin-Hood-BBC\t3200\nSkins\tSkins\t3200\nSuite Life series\tSuite-Life-series\t3100\nKickin' It\tKickin-It\t3100\nM*A*S*H\tM-A-S-H\t3100\nRiverdale\tRiverdale\t3000\nThat '70s Show\tThat-70s-Show\t3000\nOffice\tOffice\t2900\nLucifer\tLucifer\t2900\nAmerican Horror Story\tAmerican-Horror-Story\t2900\nShadowhunters\tShadowhunters\t2900\nMajor Crimes\tMajor-Crimes\t2800\nQueer as Folk\tQueer-as-Folk\t2800\nMagnificent Seven\tMagnificent-Seven\t2800\nHogan's Heroes\tHogan-s-Heroes\t2800\nOriginals\tOriginals\t2700\nHighlander, 1992\tHighlander-1992\t2700\nLizzie McGuire\tLizzie-McGuire\t2700\nSouth of Nowhere\tSouth-of-Nowhere\t2600\nMusketeers\tMusketeers\t2600\nHannibal\tHannibal\t2600\n24\t24\t2600\nScarecrow and Mrs. King\tScarecrow-and-Mrs-King\t2600\nWarehouse 13\tWarehouse-13\t2500\nLost Girl\tLost-Girl\t2500\nStarTrek: Deep Space Nine\tStarTrek-Deep-Space-Nine\t2500\nHollyoaks\tHollyoaks\t2400\nStarTrek: Other\tStarTrek-Other\t2300\nStarsky and Hutch\tStarsky-and-Hutch\t2300\nHolby City\tHolby-City\t2300\nScandal\tScandal\t2300\nPrison Break\tPrison-Break\t2200\nFarscape\tFarscape\t2200\nSuper Sentai series\tSuper-Sentai-series\t2200\nDays of Our Lives\tDays-of-Our-Lives\t2200\nOrange Is the New Black\tOrange-Is-the-New-Black\t2100\nLab Rats, 2012\tLab-Rats-2012\t2100\nMI-5/Spooks\tMI-5-Spooks\t2100\nChicago Fire\tChicago-Fire\t2100\nFrasier\tFrasier\t2100\nZoey 101\tZoey-101\t2100\nBlacklist\tBlacklist\t2100\nBonanza\tBonanza\t2100\nInstant Star\tInstant-Star\t2100\nHow I Met Your Mother\tHow-I-Met-Your-Mother\t2100\nLie to Me\tLie-to-Me\t2100\nAndromeda\tAndromeda\t2000\nScorpion\tScorpion\t2000\nPretender\tPretender\t1900\nFosters\tFosters\t1900\nMacGyver\tMacGyver\t1900\nEmergency\tEmergency\t1900\nBlue Bloods\tBlue-Bloods\t1900\nA-Team\tA-Team\t1900\nTin Man\tTin-Man\t1800\nEastEnders\tEastEnders\t1800\nLegends of Tomorrow\tLegends-of-Tomorrow\t1800\nFlashpoint\tFlashpoint\t1800\nCommunity\tCommunity\t1800\nBabylon 5\tBabylon-5\t1800\nSentinel\tSentinel\t1800\nGood Omens\tGood-Omens\t1700\nOrphan Black\tOrphan-Black\t1700\nCoronation Street\tCoronation-Street\t1700\nThird Watch\tThird-Watch\t1600\nTerminator: Sarah Connor Chronicle...\tTerminator-Sarah-Connor-Chronicles\t1600\n7th Heaven\t7th-Heaven\t1600\nGotham\tGotham\t1600\nBill\tBill\t1600\nAshes to Ashes\tAshes-to-Ashes\t1600\nWithout a Trace\tWithout-a-Trace\t1600\nScrubs\tScrubs\t1600\nGood Wife\tGood-Wife\t1600\nGunsmoke\tGunsmoke\t1600\nGrimm\tGrimm\t1500\nShake It Up!\tShake-It-Up\t1500\nMutant X\tMutant-X\t1500\nDawson's Creek\tDawson-s-Creek\t1500\nWaterloo Road\tWaterloo-Road\t1500\nH2O: Just Add Water\tH2O-Just-Add-Water\t1500\nLaw and Order\tLaw-and-Order\t1500\nAlias Smith & Jones\tAlias-Smith-Jones\t1500\nWhen Calls the Heart\tWhen-Calls-the-Heart\t1500\nBeing Human\tBeing-Human\t1500\nCovert Affairs\tCovert-Affairs\t1400\nTudors\tTudors\t1400\nBurn Notice\tBurn-Notice\t1400\nUgly Betty\tUgly-Betty\t1400\nOne Life To Live\tOne-Life-To-Live\t1400\nLegend of the Seeker\tLegend-of-the-Seeker\t1400\nRevolution\tRevolution\t1400\nMadam Secretary\tMadam-Secretary\t1400\nMoonlight\tMoonlight\t1400\nCall the Midwife\tCall-the-Midwife\t1400\nMy Babysitter's a Vampire\tMy-Babysitter-s-a-Vampire\t1400\nHome and Away\tHome-and-Away\t1300\nReign\tReign\t1300\nPassions\tPassions\t1300\nNew Girl\tNew-Girl\t1300\nNanny\tNanny\t1300\nBoys Before Flowers\tBoys-Before-Flowers\t1300\nSeaQuest\tSeaQuest\t1300\nZorro\tZorro\t1200\nCrossing Jordan\tCrossing-Jordan\t1200\nDaredevil\tDaredevil\t1200\nMighty Boosh\tMighty-Boosh\t1200\nKnight Rider\tKnight-Rider\t1200\nLost World\tLost-World\t1200\nDukes of Hazzard\tDukes-of-Hazzard\t1200\nEureka\tEureka\t1200\nWorst Witch\tWorst-Witch\t1200\nHigher Ground\tHigher-Ground\t1100\nLois and Clark\tLois-and-Clark\t1100\n9-1-1\t9-1-1\t1100\nDr. Quinn Medicine Woman\tDr-Quinn-Medicine-Woman\t1100\nHaven, 2010\tHaven-2010\t1100\nShameless, 2011\tShameless-2011\t1100\nDrake & Josh\tDrake-Josh\t1100\nSecret Life of the American Teenag...\tSecret-Life-of-the-American-Teenager\t1100\nEmmerdale\tEmmerdale\t1000\nRat Patrol\tRat-Patrol\t1000\nNikita\tNikita\t1000\nAs the World Turns\tAs-the-World-Turns\t1000\nIn Plain Sight\tIn-Plain-Sight\t1000\nDoctor Blake Mysteries\tDoctor-Blake-Mysteries\t1000\nMurdoch Mysteries\tMurdoch-Mysteries\t989\nHardcastle and McCormick\tHardcastle-and-McCormick\t988\nAll My Children\tAll-My-Children\t950\nSea Patrol\tSea-Patrol\t940\nBlindspot\tBlindspot\t937\nPerry Mason\tPerry-Mason\t936\nRed Dwarf\tRed-Dwarf\t919\nSilent Witness\tSilent-Witness\t918\nTimeless\tTimeless\t915\nBand of Brothers\tBand-of-Brothers\t913\nStargate: Universe\tStargate-Universe\t903\nAlice, 2009\tAlice-2009\t899\nJoan Of Arcadia\tJoan-Of-Arcadia\t899\nDexter\tDexter\t896\nLibrarians, 2014\tLibrarians-2014\t893\nBig Valley\tBig-Valley\t885\nBoy Meets World\tBoy-Meets-World\t885\nDue South\tDue-South\t882\nMonk\tMonk\t882\nLast Ship\tLast-Ship\t881\nTerra Nova\tTerra-Nova\t874\nWaking the Dead\tWaking-the-Dead\t862\nNashville\tNashville\t862\nInvisible Man\tInvisible-Man\t862\nGilligan's Island\tGilligan-s-Island\t853\nElementary\tElementary\t851\nAgent Carter\tAgent-Carter\t850\nFull House, 1987\tFull-House-1987\t848\nYoung Riders\tYoung-Riders\t847\nEverwood\tEverwood\t837\nPrivate Practice\tPrivate-Practice\t826\nDesperate Housewives\tDesperate-Housewives\t826\nCold Case\tCold-Case\t806\nForever\tForever\t792\nMake It or Break It\tMake-It-or-Break-It\t790\nYoung Dracula\tYoung-Dracula\t789\nFaking It\tFaking-It\t787\nLancer\tLancer\t784\nSue Thomas: F.B.Eye\tSue-Thomas-F-B-Eye\t782\nLewis\tLewis\t776\nWho's the Boss?\tWho-s-the-Boss\t776\nTribe, 1999\tTribe-1999\t771\nFriday Night Lights\tFriday-Night-Lights\t769\nReba\tReba\t766\nSleepy Hollow\tSleepy-Hollow\t752\nBeauty and the Beast, 1987\tBeauty-and-the-Beast-1987\t749\nNewsroom\tNewsroom\t740\nMiss Fisher's Murder Mysteries\tMiss-Fisher-s-Murder-Mysteries\t722\nLazytown\tLazytown\t718\nHollywood Heights\tHollywood-Heights\t716\nPhil of the Future\tPhil-of-the-Future\t701\nForever Knight\tForever-Knight\t700\nIn A Heartbeat\tIn-A-Heartbeat\t694\nBrooklyn Nine-Nine\tBrooklyn-Nine-Nine\t692\nCloser\tCloser\t688\nHart of Dixie\tHart-of-Dixie\t685\nHow to Rock\tHow-to-Rock\t681\nSEAL Team\tSEAL-Team\t661\nAirwolf\tAirwolf\t660\nNew Tricks\tNew-Tricks\t659\nRookie\tRookie\t645\nQuantum Leap\tQuantum-Leap\t638\nFlight 29 Down\tFlight-29-Down\t632\nLaramie\tLaramie\t625\nWalker, Texas Ranger\tWalker-Texas-Ranger\t623\nDollhouse\tDollhouse\t622\nNine Lives of Chloe King\tNine-Lives-of-Chloe-King\t622\nProfessionals\tProfessionals\t621\nBridgerton\tBridgerton\t621\nRevenge\tRevenge\t609\nWednesday\tWednesday\t606\nWolfblood\tWolfblood\t604\nFalling Skies\tFalling-Skies\t597\nMandalorian\tMandalorian\t592\nHeartland\tHeartland\t588\nWitcher, 2019\tWitcher-2019\t584\nOur Girl\tOur-Girl\t584\nGuiding Light\tGuiding-Light\t581\nGhost and Mrs. Muir\tGhost-and-Mrs-Muir\t579\nDiagnosis Murder\tDiagnosis-Murder\t578\nBreaking Bad\tBreaking-Bad\t575\nWynonna Earp\tWynonna-Earp\t574\nVikings\tVikings\t564\nJessie\tJessie\t557\nWill and Grace\tWill-and-Grace\t557\nRadio Free Roscoe\tRadio-Free-Roscoe\t549\n15Love\t15Love\t548\nBirds Of Prey\tBirds-Of-Prey\t548\nUntamed\tUntamed\t540\nHenry Danger\tHenry-Danger\t540\nWitchblade, 2001\tWitchblade-2001\t538\nSpartacus\tSpartacus\t538\nDark Shadows\tDark-Shadows\t536\nHawaii Five-O\tHawaii-Five-O\t531\nTwilight Zone\tTwilight-Zone\t526\nBlood Ties, 2007\tBlood-Ties-2007\t526\n21 Jump Street\t21-Jump-Street\t523\nBeauty and the Beast, 2012\tBeauty-and-the-Beast-2012\t522\nInspector Lynley Mysteries\tInspector-Lynley-Mysteries\t522\nMindy Project\tMindy-Project\t520\nStar Trek: Discovery\tStar-Trek-Discovery\t518\nHouse of the Dragon\tHouse-of-the-Dragon\t514\nBeverly Hills 90210\tBeverly-Hills-90210\t507\nSecret Circle\tSecret-Circle\t506\nM.I. High\tM-I-High\t499\nRemington Steele\tRemington-Steele\t497\nSarah Jane Adventures\tSarah-Jane-Adventures\t496\nTouched by an Angel\tTouched-by-an-Angel\t495\nGhost Whisperer\tGhost-Whisperer\t494\nCobra Kai\tCobra-Kai\t494\nMAGNUM P.I.\tMAGNUM-P-I\t493\nGood Luck Charlie\tGood-Luck-Charlie\t488\nSigned, Sealed, Delivered\tSigned-Sealed-Delivered\t486\nPeaky Blinders\tPeaky-Blinders\t480\nBates Motel\tBates-Motel\t467\nMcLeod’s Daughters\tMcLeod-s-Daughters\t467\nLife on Mars\tLife-on-Mars\t463\nGraceland\tGraceland\t462\nMonkees\tMonkees\t456\nWild Wild West\tWild-Wild-West\t456\nBlakes 7\tBlakes-7\t448\nSwitched at Birth\tSwitched-at-Birth\t445\nL Word\tL-Word\t443\nLegacies\tLegacies\t443\nFuller House\tFuller-House\t439\nHercules: The Legendary Journeys\tHercules-The-Legendary-Journeys\t438\nVoyage to the Bottom of the Sea\tVoyage-to-the-Bottom-of-the-Sea\t435\n30 Rock\t30-Rock\t433\nStation 19\tStation-19\t430\nStory of Tracy Beaker\tStory-of-Tracy-Beaker\t429\nHoratio Hornblower\tHoratio-Hornblower\t428\nBroadchurch\tBroadchurch\t426\nLittle House on the Prairie\tLittle-House-on-the-Prairie\t422\nSo Weird\tSo-Weird\t420\nJericho\tJericho\t413\nGarrison's Gorillas\tGarrison-s-Gorillas\t412\nBattlestar Galactica\tBattlestar-Galactica\t409\nOthers, 2000\tOthers-2000\t407\nYoung and the Restless\tYoung-and-the-Restless\t406\nCheers\tCheers\t402\nKyle XY\tKyle-XY\t400\nMuppet Show\tMuppet-Show\t399\nA.N.T. Farm\tA-N-T-Farm\t394\nLongmire\tLongmire\t392\nAvengers, 1961\tAvengers-1961\t392\nSam & Cat\tSam-Cat\t392\nNCIS: New Orleans\tNCIS-New-Orleans\t391\nCombat!\tCombat\t391\nMoonlighting\tMoonlighting\t389\nS.W.A.T.\tS-W-A-T\t388\n10th Kingdom\t10th-Kingdom\t386\nKaamelott\tKaamelott\t382\nParks and Recreation\tParks-and-Recreation\t375\nGreek\tGreek\t374\nEvery Witch Way\tEvery-Witch-Way\t373\nProdigal Son\tProdigal-Son\t372\nPopular\tPopular\t371\nPushing Daisies\tPushing-Daisies\t370\nSabrina the Teenage Witch\tSabrina-the-Teenage-Witch\t368\nBig Wolf on Campus\tBig-Wolf-on-Campus\t367\nDeath in Paradise\tDeath-in-Paradise\t367\nHuman Target\tHuman-Target\t367\nPair of Kings\tPair-of-Kings\t364\nTaggart\tTaggart\t363\nMurder She Wrote\tMurder-She-Wrote\t363\nJustified\tJustified\t362\nSummerland\tSummerland\t359\nEarly Edition\tEarly-Edition\t355\nLa Femme Nikita\tLa-Femme-Nikita\t353\nNed's Declassified SSG\tNed-s-Declassified-SSG\t351\nMisfits, 2009\tMisfits-2009\t351\nStreets Of San Francisco\tStreets-Of-San-Francisco\t349\nLoki\tLoki\t344\nEarth: Final Conflict\tEarth-Final-Conflict\t342\nMalcolm in the Middle\tMalcolm-in-the-Middle\t342\nThundermans\tThundermans\t341\nDoc Martin\tDoc-Martin\t340\nSmash\tSmash\t336\nOnce and Again\tOnce-and-Again\t336\nKung Fu: The Legend Continues\tKung-Fu-The-Legend-Continues\t333\nChicago Med\tChicago-Med\t331\nBlue Heelers\tBlue-Heelers\t330\nHere Come the Brides\tHere-Come-the-Brides\t329\nGet Smart\tGet-Smart\t326\nHow to Get Away with Murder\tHow-to-Get-Away-with-Murder\t325\n4400\t4400\t324\nDead Like Me\tDead-Like-Me\t322\nUltraman\tUltraman\t320\n90210\t90210\t318\nI Dream of Jeannie\tI-Dream-of-Jeannie\t315\nFalcon and the Winter Soldier\tFalcon-and-the-Winter-Soldier\t313\nWentworth\tWentworth\t305\nOutlander\tOutlander\t305\nCommon Law\tCommon-Law\t304\nAnne with an E\tAnne-with-an-E\t303\nFoyle's War\tFoyle-s-War\t303\nLast Tango in Halifax\tLast-Tango-in-Halifax\t303\nBrothers & Sisters\tBrothers-Sisters\t301\nProfiler\tProfiler\t297\nLife, 2007\tLife-2007\t295\nEarth 2\tEarth-2\t293\nHarper's Island\tHarper-s-Island\t289\nLab Rats: Elite Force\tLab-Rats-Elite-Force\t288\nBlack Sails\tBlack-Sails\t286\nBorgias\tBorgias\t286\nScott & Bailey\tScott-Bailey\t282\nModern Family\tModern-Family\t279\nTru Calling\tTru-Calling\t278\n10 Things I Hate About You\t10-Things-I-Hate-About-You\t275\nTwisted, 2013\tTwisted-2013\t272\nWater Rats\tWater-Rats\t265\nJulie and the Phantoms\tJulie-and-the-Phantoms\t264\nSeinfeld\tSeinfeld\t263\nBionic Woman\tBionic-Woman\t262\nRush, 2008\tRush-2008\t262\nMatt Houston\tMatt-Houston\t262\nBoston Legal\tBoston-Legal\t261\nDallas\tDallas\t260\nArmy Wives\tArmy-Wives\t258\nBrady Bunch\tBrady-Bunch\t258\nRobin of Sherwood\tRobin-of-Sherwood\t255\nPoldark\tPoldark\t255\nMoon Lovers: Scarlet Heart Ryeo\tMoon-Lovers-Scarlet-Heart-Ryeo\t254\nHomeland\tHomeland\t252\nThat's So Raven\tThat-s-So-Raven\t252\nFollowing\tFollowing\t251\nNaked Brothers Band\tNaked-Brothers-Band\t251\nBody of Proof\tBody-of-Proof\t251\n9-1-1: Lone Star\t9-1-1-Lone-Star\t250\nDempsey and Makepeace\tDempsey-and-Makepeace\t250\nGhosts, 2021\tGhosts-2021\t250\nFBI\tFBI\t249\nDesignated Survivor\tDesignated-Survivor\t249\nHart to Hart\tHart-to-Hart\t246\nLiv and Maddie\tLiv-and-Maddie\t245\nMy So Called Life\tMy-So-Called-Life\t245\nWild at Heart\tWild-at-Heart\t245\nAdventures of Sinbad\tAdventures-of-Sinbad\t245\nOuter Banks\tOuter-Banks\t242\nThree's Company\tThree-s-Company\t241\nMad Men\tMad-Men\t240\nRoyal Pains\tRoyal-Pains\t240\nMako Mermaids\tMako-Mermaids\t236\nNeighbours\tNeighbours\t236\nFacts of Life\tFacts-of-Life\t235\nMy Mad Fat Diary\tMy-Mad-Fat-Diary\t234\nStitchers\tStitchers\t232\nParenthood\tParenthood\t231\nBritish Comedy\tBritish-Comedy\t230\nUFO\tUFO\t230\nStar Trek: Strange New Worlds\tStar-Trek-Strange-New-Worlds\t229\nPretty Guardian Sailormoon\tPretty-Guardian-Sailormoon\t229\nChaos\tChaos\t222\nCharlie's Angels\tCharlie-s-Angels\t221\nJessica Jones\tJessica-Jones\t220\nNecessary Roughness\tNecessary-Roughness\t218\nStar Trek: Picard\tStar-Trek-Picard\t218\nTeletubbies\tTeletubbies\t217\nWildfire\tWildfire\t217\nBoys\tBoys\t217\nUC: UnderCover\tUC-UnderCover\t216\nAtlantis\tAtlantis\t216\nSuperman & Lois\tSuperman-Lois\t215\nWhitechapel\tWhitechapel\t215\nGood Doctor\tGood-Doctor\t212\nLost In Space\tLost-In-Space\t212\nSports Night\tSports-Night\t212\nStandoff\tStandoff\t210\nSpace 1999\tSpace-1999\t207\nSpace Cases\tSpace-Cases\t207\nPoltergeist: the Legacy\tPoltergeist-the-Legacy\t206\nOZ\tOZ\t205\nSliders\tSliders\t204\nPenny Dreadful\tPenny-Dreadful\t202\nBold and the Beautiful\tBold-and-the-Beautiful\t202\nI Didn't Do It\tI-Didn-t-Do-It\t202\nTwin Peaks\tTwin-Peaks\t201\nSense8\tSense8\t201\n2 Broke Girls\t2-Broke-Girls\t201\nRelic Hunter\tRelic-Hunter\t199\nStrange Days at Blake Holsey High\tStrange-Days-at-Blake-Holsey-High\t198\nSex and the City\tSex-and-the-City\t197\nFrom Dusk Till Dawn: The Series\tFrom-Dusk-Till-Dawn-The-Series\t196\nSaved By The Bell\tSaved-By-The-Bell\t196\nYou're Beautiful\tYou-re-Beautiful\t196\nNight Shift, 2014\tNight-Shift-2014\t194\nI Love Lucy\tI-Love-Lucy\t192\nAlmost Human\tAlmost-Human\t191\nFantasy Island\tFantasy-Island\t191\nLife Unexpected\tLife-Unexpected\t191\nMedical Investigation\tMedical-Investigation\t189\nChilling Adventures of Sabrina\tChilling-Adventures-of-Sabrina\t188\nV, 2009\tV-2009\t187\nCaroline In The City\tCaroline-In-The-City\t187\nStrong Medicine\tStrong-Medicine\t186\nDumping Ground, 2013\tDumping-Ground-2013\t186\nTomorrow People, 2013\tTomorrow-People-2013\t186\nSilk Stalkings\tSilk-Stalkings\t185\nGolden Girls\tGolden-Girls\t185\nOnce Upon a Time in Wonderland\tOnce-Upon-a-Time-in-Wonderland\t184\nAndi Mack\tAndi-Mack\t182\nLone Gunmen\tLone-Gunmen\t180\nBad Girls\tBad-Girls\t180\nYoung Americans\tYoung-Americans\t180\nHome Improvement\tHome-Improvement\t179\nBewitched\tBewitched\t178\nZ Nation\tZ-Nation\t178\nRoyals\tRoyals\t178\nBatman, 1966\tBatman-1966\t178\nLaverne and Shirley\tLaverne-and-Shirley\t177\nIn the Flesh\tIn-the-Flesh\t176\nAlphas\tAlphas\t175\nDance Academy\tDance-Academy\t175\nAll Saints\tAll-Saints\t174\nSunset Beach\tSunset-Beach\t174\nHawkeye, 2021\tHawkeye-2021\t174\nLaw and Order: UK\tLaw-and-Order-UK\t172\nStudio 60\tStudio-60\t172\nSex Education\tSex-Education\t171\nNext Step\tNext-Step\t170\nSecret Adventures of Jules Verne\tSecret-Adventures-of-Jules-Verne\t166\nDracula\tDracula\t166\nWaltons\tWaltons\t166\nTitans\tTitans\t166\nCape\tCape\t165\nSapphire & Steel\tSapphire-Steel\t165\nPlayful Kiss\tPlayful-Kiss\t164\nMaverick\tMaverick\t164\n13 Reasons Why\t13-Reasons-Why\t164\nGifted, 2017\tGifted-2017\t163\nMiddle\tMiddle\t163\nGood Place\tGood-Place\t162\nMighty Med\tMighty-Med\t162\nMagicians, 2015\tMagicians-2015\t161\nShield\tShield\t161\nPort Charles\tPort-Charles\t161\nPacked to the Rafters\tPacked-to-the-Rafters\t160\nEven Stevens\tEven-Stevens\t159\nHomicide: Life on the Streets\tHomicide-Life-on-the-Streets\t158\niZombie\tiZombie\t158\nDead Zone\tDead-Zone\t158\nCaptain Scarlet\tCaptain-Scarlet\t156\nHappy Days\tHappy-Days\t156\nBlackadder\tBlackadder\t156\nLas Vegas\tLas-Vegas\t156\nSimon and Simon\tSimon-and-Simon\t156\nMary Tyler Moore Show\tMary-Tyler-Moore-Show\t156\nWolf Lake\tWolf-Lake\t156\nVoyagers!\tVoyagers\t155\nOur Flag Means Death\tOur-Flag-Means-Death\t155\nSeven Brides for Seven Brothers\tSeven-Brides-for-Seven-Brothers\t155\nDefiance\tDefiance\t154\nUnnatural History\tUnnatural-History\t153\nBoardwalk Empire\tBoardwalk-Empire\t153\nAwkward.\tAwkward\t152\nBallykissangel\tBallykissangel\t151\nBrave, 2017\tBrave-2017\t150\nGood Girls, 2018\tGood-Girls-2018\t150\nAmerican Gothic\tAmerican-Gothic\t150\nUnder the Dome\tUnder-the-Dome\t149\nEleventh Hour\tEleventh-Hour\t149\nMiranda\tMiranda\t149\nMidsomer Murders\tMidsomer-Murders\t148\nCarnivàle\tCarniv%C3%A0le\t148\nWomen's Murder Club\tWomen-s-Murder-Club\t147\nCHIPs\tCHIPs\t146\nFear the Walking Dead\tFear-the-Walking-Dead\t146\nBomb Girls\tBomb-Girls\t143\nEndeavour\tEndeavour\t142\nIt's Always Sunny in Philadelphia\tIt-s-Always-Sunny-in-Philadelphia\t142\nVictoria\tVictoria\t140\nPunisher\tPunisher\t139\nGreatest American Hero\tGreatest-American-Hero\t138\nMoney Heist\tMoney-Heist\t138\nLine of Duty\tLine-of-Duty\t137\nShameless, 2004\tShameless-2004\t135\nChristy\tChristy\t134\nRiptide\tRiptide\t134\nYoung Ones\tYoung-Ones\t133\nSaving Hope\tSaving-Hope\t133\nSkam\tSkam\t133\nHandmaid's Tale\tHandmaid-s-Tale\t132\nHemlock Grove\tHemlock-Grove\t131\nKilling Eve\tKilling-Eve\t130\nPitch\tPitch\t128\nAdam-12\tAdam-12\t128\nHunter, 1984\tHunter-1984\t127\nAmanda Show\tAmanda-Show\t127\nYoung Hercules\tYoung-Hercules\t126\nShadow and Bone\tShadow-and-Bone\t126\nKindred: The Embraced\tKindred-The-Embraced\t125\nPractice\tPractice\t125\nTed Lasso\tTed-Lasso\t125\nDark Matter\tDark-Matter\t125\nMiami Vice\tMiami-Vice\t124\nMonarch of the Glen\tMonarch-of-the-Glen\t124\nBaby Daddy\tBaby-Daddy\t121\nPerception\tPerception\t121\nHeirs\tHeirs\t121\nTwo and a Half Men\tTwo-and-a-Half-Men\t120\nTV Commercials\tTV-Commercials\t120\nMelissa & Joey\tMelissa-Joey\t119\n100 Days to Heaven\t100-Days-to-Heaven\t119\nFastlane\tFastlane\t119\nEverybody Loves Raymond\tEverybody-Loves-Raymond\t119\nCity Homicide\tCity-Homicide\t118\nArrested Development\tArrested-Development\t118\nRoyal\tRoyal\t117\nMysterious Ways\tMysterious-Ways\t117\nMiss Scarlet and the Duke\tMiss-Scarlet-and-the-Duke\t116\nHustle\tHustle\t115\nOctober Road\tOctober-Road\t115\nWandavision\tWandavision\t115\nYounger\tYounger\t115\nBlind Justice\tBlind-Justice\t114\nCagney and Lacey\tCagney-and-Lacey\t114\nTomorrow People\tTomorrow-People\t114\nChasing Life\tChasing-Life\t114\nBunk’d\tBunk-d\t114\nHigh Chaparral\tHigh-Chaparral\t114\nIronside\tIronside\t114\nDresden Files\tDresden-Files\t114\nNanny and the Professor\tNanny-and-the-Professor\t114\nAlly McBeal\tAlly-McBeal\t113\nFreaks and Geeks\tFreaks-and-Geeks\t113\nCode Blue\tCode-Blue\t113\nTower Prep\tTower-Prep\t113\nSanditon\tSanditon\t113\nV, 1984\tV-1984\t112\nHigh School Musical: The Musical -...\tHigh-School-Musical-The-Musical-The-Series\t112\nFraggle Rock\tFraggle-Rock\t111\nYellowstone\tYellowstone\t111\nMotherland: Fort Salem\tMotherland-Fort-Salem\t111\nSopranos\tSopranos\t110\nThick of It\tThick-of-It\t110\nCrimson Field\tCrimson-Field\t110\nDaniel Boone\tDaniel-Boone\t109\nDominion\tDominion\t109\nNip/Tuck\tNip-Tuck\t109\nMission: Impossible\tMission-Impossible\t109\nCrisis\tCrisis\t109\nPan Am\tPan-Am\t108\nNot Going Out\tNot-Going-Out\t108\nStar-Crossed\tStar-Crossed\t107\nWizards vs. Aliens\tWizards-vs-Aliens\t106\nLexx\tLexx\t106\nCupid\tCupid\t106\nRed Band Society\tRed-Band-Society\t106\nJane the Virgin\tJane-the-Virgin\t105\nIntelligence\tIntelligence\t105\nSquid Game\tSquid-Game\t105\nDog with a Blog\tDog-with-a-Blog\t105\nAce Lightning\tAce-Lightning\t104\nScream\tScream\t104\nVersailles\tVersailles\t104\nYoung & Hungry\tYoung-Hungry\t103\nReaper\tReaper\t103\nAll Creatures Great and Small\tAll-Creatures-Great-and-Small\t103\nOrville\tOrville\t103\nPsi Factor\tPsi-Factor\t103\nHex\tHex\t103\nRipper Street\tRipper-Street\t102\nCriminal Minds: Suspect Behavior\tCriminal-Minds-Suspect-Behavior\t102\nBoston Public\tBoston-Public\t101\nMr. Robot\tMr-Robot\t100\nMayans M.C.\tMayans-M-C\t100\nAlmighty Johnsons\tAlmighty-Johnsons\t100\nConstantine\tConstantine\t100\nIncredible Hulk\tIncredible-Hulk\t100\nTurn\tTurn\t100\nKeeping Up Appearances\tKeeping-Up-Appearances\t99\nWire in the Blood\tWire-in-the-Blood\t99\nRome\tRome\t99\nManifest\tManifest\t98\nCode Black\tCode-Black\t98\nHeated Rivalry\tHeated-Rivalry\t98\nAre You Afraid of the Dark\tAre-You-Afraid-of-the-Dark\t97\nElectric Company, 2009\tElectric-Company-2009\t97\nTroop\tTroop\t97\nBreakout Kings\tBreakout-Kings\t97\nLethal Weapon\tLethal-Weapon\t97\nContinuum\tContinuum\t96\nCommander in Chief\tCommander-in-Chief\t96\nCory in the House\tCory-in-the-House\t96\nBest Friends Whenever\tBest-Friends-Whenever\t96\nZoo\tZoo\t95\nSinbad\tSinbad\t95\nSuccession\tSuccession\t94\nRescue: Special Ops\tRescue-Special-Ops\t94\nFamily Matters\tFamily-Matters\t94\nShannara Chronicles\tShannara-Chronicles\t94\nDemons\tDemons\t93\nClass, 2016\tClass-2016\t93\nAbout a Boy\tAbout-a-Boy\t93\nJane by Design\tJane-by-Design\t93\nGhosts\tGhosts\t92\nDeception, 2018\tDeception-2018\t92\nBlue Water High\tBlue-Water-High\t92\nAmerican Dreams\tAmerican-Dreams\t91\nTracker\tTracker\t91\n8 Simple Rules\t8-Simple-Rules\t91\nDirk Gently's Holistic Detective A...\tDirk-Gently-s-Holistic-Detective-Agency\t91\nBitten\tBitten\t91\nLying Game, 2011\tLying-Game-2011\t91\nVerliebt in Berlin\tVerliebt-in-Berlin\t90\nSpace: Above and Beyond\tSpace-Above-and-Beyond\t90\nAdventures in Wonderland\tAdventures-in-Wonderland\t90\nHeartstopper\tHeartstopper\t90\nEmpire\tEmpire\t89\nHot in Cleveland\tHot-in-Cleveland\t89\nRoswell, New Mexico\tRoswell-New-Mexico\t89\nVampire High\tVampire-High\t89\nMirror, Mirror\tMirror-Mirror\t88\nRaven's Home\tRaven-s-Home\t88\nWalker\tWalker\t88\nBlack Books\tBlack-Books\t88\nNash Bridges\tNash-Bridges\t87\nBread\tBread\t87\nLaw and Order: TBJ\tLaw-and-Order-TBJ\t86\nHellcats\tHellcats\t86\nStuck in the Middle\tStuck-in-the-Middle\t86\nProvidence\tProvidence\t86\nOdd Squad\tOdd-Squad\t86\nI Spy\tI-Spy\t85\nRawhide\tRawhide\t84\nBunheads\tBunheads\t83\nWallander\tWallander\t83\nHeartbeat\tHeartbeat\t83\nDanger Force\tDanger-Force\t83\nHit the Floor\tHit-the-Floor\t82\nKolchak: The Night Stalker\tKolchak-The-Night-Stalker\t82\nRoseanne\tRoseanne\t82\nDerry Girls\tDerry-Girls\t81\nMallorca Files\tMallorca-Files\t81\nRemember WENN\tRemember-WENN\t81\nFairly Legal\tFairly-Legal\t81\nNicky, Ricky, Dicky & Dawn\tNicky-Ricky-Dicky-Dawn\t81\nAndy Griffith Show\tAndy-Griffith-Show\t80\nDa Vinci's Demons\tDa-Vinci-s-Demons\t80\nDick Van Dyke Show\tDick-Van-Dyke-Show\t79\nDark Blue\tDark-Blue\t79\nCrusade\tCrusade\t78\nPartridge Family\tPartridge-Family\t78\nGaro\tGaro\t77\nJake 2.0\tJake-2-0\t77\nPrehistoric Park\tPrehistoric-Park\t77\nMiddleman\tMiddleman\t77\nMoon Knight\tMoon-Knight\t76\nFriday the 13th\tFriday-the-13th\t76\nJudging Amy\tJudging-Amy\t76\nRinger\tRinger\t75\nDetour\tDetour\t75\nBull, 2016\tBull-2016\t75\nSchitt's Creek\tSchitt-s-Creek\t75\nI'm in the Band\tI-m-in-the-Band\t74\nTarzan\tTarzan\t74\nSplatalot\tSplatalot\t74\nSilk\tSilk\t74\nPacific\tPacific\t74\nCharmed, 2018\tCharmed-2018\t74\nLeave It To Beaver\tLeave-It-To-Beaver\t73\nSix Feet Under\tSix-Feet-Under\t73\nKilljoys\tKilljoys\t73\nUnit\tUnit\t73\nBatwoman\tBatwoman\t72\nKilling\tKilling\t72\nHouse of Cards\tHouse-of-Cards\t72\nAnother World, 1964\tAnother-World-1964\t72\nMeteor Garden\tMeteor-Garden\t72\nWitches of East End\tWitches-of-East-End\t72\nMotive\tMotive\t71\nEuphoria, 2019\tEuphoria-2019\t71\nQueen of Swords\tQueen-of-Swords\t71\nCasi Ángeles\tCasi-%C3%81ngeles\t71\nGuardian\tGuardian\t70\nYoung Sheldon\tYoung-Sheldon\t70\nFaith\tFaith\t70\nCaptain Power\tCaptain-Power\t70\nIT Crowd\tIT-Crowd\t70\nListener\tListener\t69\n12 Monkeys\t12-Monkeys\t69\nRoad to Avonlea\tRoad-to-Avonlea\t68\nLaw & Order: Organized Crime\tLaw-Order-Organized-Crime\t68\nAbout A Girl\tAbout-A-Girl\t68\nYoung Blades\tYoung-Blades\t68\n1DOL\t1DOL\t68\nSydney to the Max\tSydney-to-the-Max\t67\nAdventure Inc.\tAdventure-Inc\t67\nThis Is Us\tThis-Is-Us\t67\nNight Court\tNight-Court\t67\nKingdom Hospital/Riget\tKingdom-Hospital-Riget\t67\nVirginian\tVirginian\t67\nMiracles\tMiracles\t66\nA Discovery of Witches\tA-Discovery-of-Witches\t66\nEmily Owens M.D.\tEmily-Owens-M-D\t66\nMedium\tMedium\t66\nStrain\tStrain\t66\nBuck Rogers\tBuck-Rogers\t66\nBlack Donnellys\tBlack-Donnellys\t66\nDynasty\tDynasty\t66\nCrazy Ex-Girlfriend\tCrazy-Ex-Girlfriend\t65\n1001 Nights\t1001-Nights\t65\nLes Petits Meurtres d'Agatha Chris...\tLes-Petits-Meurtres-d-Agatha-Christie\t65\nALF\tALF\t65\nCrossing Lines\tCrossing-Lines\t64\nSons Of Thunder\tSons-Of-Thunder\t63\nMystic Knights\tMystic-Knights\t63\nDeadwood\tDeadwood\t63\nIss Pyaar Ko Kya Naam Doon?\tIss-Pyaar-Ko-Kya-Naam-Doon\t63\nAmericans\tAmericans\t63\nLost in Space, 2018\tLost-in-Space-2018\t63\nTrue Jackson\tTrue-Jackson\t63\nPacific Blue\tPacific-Blue\t63\nTour of Duty\tTour-of-Duty\t63\nBritannia High\tBritannia-High\t63\nPress Gang\tPress-Gang\t62\nMDA\tMDA\t62\nInbetweeners\tInbetweeners\t62\nSeven Days\tSeven-Days\t62\nDrop Dead Diva\tDrop-Dead-Diva\t62\nPreacher\tPreacher\t62\nWings, 1990\tWings-1990\t62\nSupah Ninjas\tSupah-Ninjas\t62\nEqualizer\tEqualizer\t61\nFather Brown Mysteries\tFather-Brown-Mysteries\t61\nWestworld\tWestworld\t61\nPerfect Strangers\tPerfect-Strangers\t61\nNew Amsterdam, 2018\tNew-Amsterdam-2018\t60\nRookies, 1972\tRookies-1972\t60\nLord of the Rings: The Rings of Po...\tLord-of-the-Rings-The-Rings-of-Power\t60\nSurvivors, 2008\tSurvivors-2008\t59\nResident\tResident\t59\nDil Dosti Dance\tDil-Dosti-Dance\t59\nLittle Men\tLittle-Men\t59\nKings\tKings\t58\nFall\tFall\t58\nUnusuals\tUnusuals\t58\nHospital Playlist\tHospital-Playlist\t58\nGhostwriter\tGhostwriter\t57\nBaywatch\tBaywatch\t57\nBlade\tBlade\t57\nSuperstore\tSuperstore\t57\nFull House, 2004\tFull-House-2004\t56\nNikki and Nora\tNikki-and-Nora\t56\nHand aufs Herz\tHand-aufs-Herz\t56\nWay Home\tWay-Home\t56\nOutnumbered\tOutnumbered\t56\nContainment\tContainment\t56\nHumans\tHumans\t56\nAllo Allo!\tAllo-Allo\t56\nWonder Woman\tWonder-Woman\t55\nMuppets Tonight\tMuppets-Tonight\t55\nPicket Fences\tPicket-Fences\t55\nGood Witch\tGood-Witch\t55\nWild Card\tWild-Card\t55\nAlcatraz, 2012\tAlcatraz-2012\t55\nRifleman\tRifleman\t55\nLand of the Giants\tLand-of-the-Giants\t54\nPeter Gunn\tPeter-Gunn\t54\nBold Type\tBold-Type\t54\nLos hombres de Paco\tLos-hombres-de-Paco\t54\nStargirl\tStargirl\t54\nBella and the Bulldogs\tBella-and-the-Bulldogs\t53\nStep by Step\tStep-by-Step\t53\nChampions\tChampions\t53\nMercy Street\tMercy-Street\t53\nFresh Prince of Bel Air\tFresh-Prince-of-Bel-Air\t53\nRepublic of Doyle\tRepublic-of-Doyle\t53\nNowhere Boys\tNowhere-Boys\t53\nLark Rise to Candleford\tLark-Rise-to-Candleford\t53\nOuter Limits\tOuter-Limits\t53\nEerie, Indiana\tEerie-Indiana\t53\nNCIS: Hawaii\tNCIS-Hawaii\t52\n1-800-Missing\t1-800-Missing\t52\nFirst Wave\tFirst-Wave\t52\nLondon's Burning\tLondon-s-Burning\t52\nBlack Mirror\tBlack-Mirror\t52\nDark Crystal: Age of Resistance\tDark-Crystal-Age-of-Resistance\t52\nWeeds\tWeeds\t51\nQuantico\tQuantico\t51\nFangface\tFangface\t51\nSelfie\tSelfie\t51\nLip Service, 2010\tLip-Service-2010\t51\nCamelot\tCamelot\t50\nGeneration Kill\tGeneration-Kill\t50\nNYPD Blue\tNYPD-Blue\t50\nHidarime Tantei EYE\tHidarime-Tantei-EYE\t50\nBlack Sheep Squadron\tBlack-Sheep-Squadron\t50\nQueen of the South, 2016\tQueen-of-the-South-2016\t50\nFamily Ties\tFamily-Ties\t50\nViper\tViper\t49\nQueen's Gambit\tQueen-s-Gambit\t49\nFamous Jett Jackson\tFamous-Jett-Jackson\t49\nMan in the High Castle\tMan-in-the-High-Castle\t49\nHigh Mountain Rangers\tHigh-Mountain-Rangers\t49\nZeke and Luther\tZeke-and-Luther\t48\nA Knight of the Seven Kingdoms\tA-Knight-of-the-Seven-Kingdoms\t48\nSouthland\tSouthland\t48\nSo Little Time\tSo-Little-Time\t48\nTime Tunnel\tTime-Tunnel\t48\nCSI: Cyber\tCSI-Cyber\t48\nWhite Queen\tWhite-Queen\t48\nAll In The Family\tAll-In-The-Family\t48\nEye Candy\tEye-Candy\t48\nEve, 2015\tEve-2015\t47\nK.C. Undercover\tK-C-Undercover\t47\nGreen Hornet\tGreen-Hornet\t47\nExpanse\tExpanse\t47\nFargo\tFargo\t47\nVerbotene Liebe\tVerbotene-Liebe\t47\nOne Day at a Time\tOne-Day-at-a-Time\t47\nFlashForward\tFlashForward\t46\nFranklin & Bash\tFranklin-Bash\t46\nMr. Young\tMr-Young\t46\nStrike Back\tStrike-Back\t46\nGrowing Pains\tGrowing-Pains\t46\nElite, 2018\tElite-2018\t46\nBig Bad Beetleborgs Metallix\tBig-Bad-Beetleborgs-Metallix\t46\nWar of the Worlds\tWar-of-the-Worlds\t46\nThree Rivers\tThree-Rivers\t46\nOutsiders, 2016\tOutsiders-2016\t46\nGossip Girl\tGossip-Girl\t46\nCaitlin's Way\tCaitlin-s-Way\t45\nBalthazar\tBalthazar\t45\nNaturally, Sadie\tNaturally-Sadie\t45\nHour, 2011\tHour-2011\t45\nLargo Winch\tLargo-Winch\t44\nKnightmare\tKnightmare\t44\nGreen Acres\tGreen-Acres\t44\nImagination Movers\tImagination-Movers\t44\nUpstairs Downstairs\tUpstairs-Downstairs\t44\nSpecial Unit 2\tSpecial-Unit-2\t43\nBig Love\tBig-Love\t43\nParty Of Five\tParty-Of-Five\t43\nAquabats! Super Show!\tAquabats-Super-Show\t43\nDefenders, Marvel\tDefenders-Marvel\t43\nBoys over Flowers, 2005\tBoys-over-Flowers-2005\t43\nBodyguard\tBodyguard\t43\nServants\tServants\t43\nDesigning Women\tDesigning-Women\t43\nNancy Drew\tNancy-Drew\t43\nAnimal Kingdom\tAnimal-Kingdom\t43\nFlying Doctors\tFlying-Doctors\t42\n$#*! My Dad Says\tMy-Dad-Says\t42\nGrace and Frankie\tGrace-and-Frankie\t42\nMech-X4\tMech-X4\t42\nOcean Girl\tOcean-Girl\t42\nSwingtown\tSwingtown\t42\nWhat I Like About You\tWhat-I-Like-About-You\t41\nBaby-Sitters Club\tBaby-Sitters-Club\t41\nIn the heat of the night\tIn-the-heat-of-the-night\t41\nThree Stooges\tThree-Stooges\t41\nPrincess Returning Pearl\tPrincess-Returning-Pearl\t41\nPrey\tPrey\t41\nSiren, 2018\tSiren-2018\t41\nKinnPorsche\tKinnPorsche\t41\nUnforgettable\tUnforgettable\t41\nColumbo\tColumbo\t41\nDream High\tDream-High\t41\nFire Country\tFire-Country\t41\nLost In Austen\tLost-In-Austen\t41\nAaron Stone\tAaron-Stone\t40\nElephant Princess\tElephant-Princess\t40\nFelicity\tFelicity\t40\nHaunting Hour\tHaunting-Hour\t40\nWiggles\tWiggles\t40\nLast Kingdom\tLast-Kingdom\t40\nAbsentia\tAbsentia\t40\nCranford\tCranford\t39\nWarrior Nun\tWarrior-Nun\t39\nMr Selfridge\tMr-Selfridge\t39\n100 Things to Do Before High Schoo...\t100-Things-to-Do-Before-High-School\t39\nEl ministerio del tiempo\tEl-ministerio-del-tiempo\t39\nAfterlife\tAfterlife\t39\nDans une galaxie près de chez vous\tDans-une-galaxie-pr%C3%A8s-de-chez-vous\t39\nFinding Carter\tFinding-Carter\t39\nResurrection\tResurrection\t39\nYellowjackets\tYellowjackets\t39\nTaboo\tTaboo\t39\nCrown\tCrown\t38\nA Different World\tA-Different-World\t38\nParadise\tParadise\t38\nVideo Game High School\tVideo-Game-High-School\t38\nLonesome Dove\tLonesome-Dove\t38\nHell on Wheels\tHell-on-Wheels\t38\nDescendants of the Sun\tDescendants-of-the-Sun\t38\nX Company\tX-Company\t38\nPitt\tPitt\t38\nEd\tEd\t38\nEli Stone\tEli-Stone\t38\nThreshold\tThreshold\t38\nNorth and South\tNorth-and-South\t38\nVIP\tVIP\t37\nLuther\tLuther\t37\nHawthorne\tHawthorne\t37\nBoomtown\tBoomtown\t37\nHatfields & McCoys\tHatfields-McCoys\t37\nNews Radio\tNews-Radio\t37\nPrimeval: New World\tPrimeval-New-World\t37\nAbsolutely Fabulous\tAbsolutely-Fabulous\t37\nWalking with Dinosaurs\tWalking-with-Dinosaurs\t37\nCrime Traveller\tCrime-Traveller\t37\nSchooled, 2019\tSchooled-2019\t37\nTaken\tTaken\t36\nPrisoner, 2009\tPrisoner-2009\t36\nFlander's Company\tFlander-s-Company\t36\nChase, 2010\tChase-2010\t36\nThoughtcrimes\tThoughtcrimes\t36\nBad Education\tBad-Education\t36\nWelcome Back Kotter\tWelcome-Back-Kotter\t36\nThat Girl\tThat-Girl\t36\nNever Have I Ever\tNever-Have-I-Ever\t36\nCursed\tCursed\t35\nSchool of Rock\tSchool-of-Rock\t35\nOff the Map\tOff-the-Map\t35\nEl Chavo del Ocho\tEl-Chavo-del-Ocho\t35\nGalavant\tGalavant\t35\nSummer I Turned Pretty\tSummer-I-Turned-Pretty\t35\nLatest Buzz\tLatest-Buzz\t35\nBear In The Big Blue House\tBear-In-The-Big-Blue-House\t35\nPlayers, 1997\tPlayers-1997\t34\nBrimstone\tBrimstone\t34\nNCIS: Tony & Ziva\tNCIS-Tony-Ziva\t34\nNo Ordinary Family\tNo-Ordinary-Family\t34\nDamien\tDamien\t34\nNarcos\tNarcos\t34\nKids Incorporated\tKids-Incorporated\t34\nTravelers\tTravelers\t34\nSungkyunkwan Scandal\tSungkyunkwan-Scandal\t34\nNurse Jackie\tNurse-Jackie\t34\nDoc\tDoc\t34\nTake Two\tTake-Two\t34\nParadise, 2012\tParadise-2012\t33\nMarvelous Mrs. Maisel\tMarvelous-Mrs-Maisel\t33\nWeber Show\tWeber-Show\t33\nVillains of Valley View\tVillains-of-Valley-View\t33\nBarney Miller\tBarney-Miller\t33\nYou\tYou\t33\nBleak House, 2005\tBleak-House-2005\t33\nTouching Evil\tTouching-Evil\t33\nWheel of Time\tWheel-of-Time\t32\nAdventures of Shirley Holmes\tAdventures-of-Shirley-Holmes\t32\nScream Queens, 2015\tScream-Queens-2015\t32\nRaising Hope\tRaising-Hope\t32\nCosby Show\tCosby-Show\t32\nQueen Seon Duk\tQueen-Seon-Duk\t32\nCarnival Row\tCarnival-Row\t32\nGlades\tGlades\t32\nDetectives\tDetectives\t32\nWKRP in Cincinnati\tWKRP-in-Cincinnati\t31\nTrue Detective\tTrue-Detective\t31\nMelrose Place\tMelrose-Place\t31\nEverybody Hates Chris\tEverybody-Hates-Chris\t31\nAre You Being Served?\tAre-You-Being-Served\t31\nLove O2O\tLove-O2O\t31\nEyewitness\tEyewitness\t31\n31 minutos\t31-minutos\t31\nAgainst the Wall\tAgainst-the-Wall\t31\nDivision\tDivision\t31\nCougar Town\tCougar-Town\t31\nEntourage\tEntourage\t31\nAdventures of Superman\tAdventures-of-Superman\t31\nDad's Army\tDad-s-Army\t31\nCaprica\tCaprica\t31\n3rd Rock from the Sun\t3rd-Rock-from-the-Sun\t31\nGirls\tGirls\t30\nTeam Knight Rider\tTeam-Knight-Rider\t30\nMeri Aashiqui Tumse Hi\tMeri-Aashiqui-Tumse-Hi\t30\nMajisuka Academy\tMajisuka-Academy\t30\nDark\tDark\t30\nVirgin River\tVirgin-River\t30\nNeverland\tNeverland\t30\nKnight Squad\tKnight-Squad\t30\nMax Headroom\tMax-Headroom\t30\n1 Litre of Tears\t1-Litre-of-Tears\t30\nPlanet of the Apes\tPlanet-of-the-Apes\t30\nMurder Call\tMurder-Call\t30\nVeritas: The Quest\tVeritas-The-Quest\t30\nFinder\tFinder\t30\nStill Star-Crossed\tStill-Star-Crossed\t30\nMiami Medical\tMiami-Medical\t29\nChicago Hope\tChicago-Hope\t29\nSparticle Mystery\tSparticle-Mystery\t29\nDetroit 1-8-7\tDetroit-1-8-7\t29\nRescue Me\tRescue-Me\t29\nHaunting of Hill House\tHaunting-of-Hill-House\t29\nStarman\tStarman\t29\nRunaways\tRunaways\t29\nConviction\tConviction\t29\nSheena\tSheena\t29\nVan Helsing\tVan-Helsing\t29\nPonderosa\tPonderosa\t29\nYes, Prime Minister\tYes-Prime-Minister\t29\nOver There\tOver-There\t29\nMarried with Children\tMarried-with-Children\t28\nJust Shoot Me\tJust-Shoot-Me\t28\nFleabag\tFleabag\t28\nGreen Wing\tGreen-Wing\t28\nTaxi\tTaxi\t28\nAdventures of Brisco County, Jr.\tAdventures-of-Brisco-County-Jr\t28\nAndor\tAndor\t28\nMork & Mindy\tMork-Mindy\t28\nWhen Hope Calls\tWhen-Hope-Calls\t28\nFirst Kill, 2022\tFirst-Kill-2022\t28\nBob Newhart Show, 1972\tBob-Newhart-Show-1972\t28\nVincenzo\tVincenzo\t28\nNathan Barley\tNathan-Barley\t28\nLimitless\tLimitless\t28\nWhiskey Cavalier\tWhiskey-Cavalier\t28\nWonder Years\tWonder-Years\t28\nGood Trouble\tGood-Trouble\t28\nWagon Train\tWagon-Train\t27\nNorthern Exposure\tNorthern-Exposure\t27\nMonty Python\tMonty-Python\t27\nPrincess Agents\tPrincess-Agents\t27\nWilfred\tWilfred\t27\nDevious Maids\tDevious-Maids\t27\nTwice in a Lifetime\tTwice-in-a-Lifetime\t27\nGoldbergs\tGoldbergs\t27\nLes bleus: premiers pas dans la po...\tLes-bleus-premiers-pas-dans-la-police\t27\nHelix\tHelix\t27\nZoey's Extraordinary Playlist\tZoey-s-Extraordinary-Playlist\t27\nSurface\tSurface\t27\nInspector Morse\tInspector-Morse\t27\nBeastmaster\tBeastmaster\t27\nJekyll\tJekyll\t27\nHomefront\tHomefront\t27\nCovington Cross\tCovington-Cross\t26\nUnited States of Tara\tUnited-States-of-Tara\t26\nI Am Frankie\tI-Am-Frankie\t26\nDharma & Greg\tDharma-Greg\t26\nCleopatra 2525\tCleopatra-2525\t26\nFor the People, 2018\tFor-the-People-2018\t26\nGates\tGates\t26\n77 Sunset Strip\t77-Sunset-Strip\t26\nSwitch, 2012\tSwitch-2012\t26\nBridge, 2011\tBridge-2011\t26\nPolitical Animals\tPolitical-Animals\t26\nRoar\tRoar\t26\nSalvation\tSalvation\t25\nTumbling, 2010\tTumbling-2010\t25\nInside\tInside\t25\nDragnet\tDragnet\t25\nHoudini and Doyle\tHoudini-and-Doyle\t25\nBetter Call Saul\tBetter-Call-Saul\t25\nGLOW\tGLOW\t25\nHalt and Catch Fire\tHalt-and-Catch-Fire\t25\nDirty Sexy Money\tDirty-Sexy-Money\t25\nJonathan Creek\tJonathan-Creek\t25\nExorcist\tExorcist\t25\nWonderfalls\tWonderfalls\t25\nEmerald City\tEmerald-City\t25\nChosen, 2017\tChosen-2017\t25\nFawlty Towers\tFawlty-Towers\t25\nHouston Knights\tHouston-Knights\t24\nGood Morning Miami\tGood-Morning-Miami\t24\nGuardian: The Lonely and Great God\tGuardian-The-Lonely-and-Great-God\t24\nCalifornication\tCalifornication\t24\nJohn Doe\tJohn-Doe\t24\nSilicon Valley\tSilicon-Valley\t24\nPower\tPower\t24\nJack of All Trades\tJack-of-All-Trades\t24\nCarrie Diaries\tCarrie-Diaries\t24\nNew Normal\tNew-Normal\t24\nConners\tConners\t24\nVera\tVera\t24\nBrassic\tBrassic\t24\nVicar of Dibley\tVicar-of-Dibley\t24\nCorner Gas\tCorner-Gas\t24\nGhost Hunter\tGhost-Hunter\t24\nWarrior Baek Dong-soo\tWarrior-Baek-Dong-soo\t24\nNow and Again\tNow-and-Again\t24\nHwarang\tHwarang\t23\nLove, Victor\tLove-Victor\t23\n12 O'Clock High\t12-O-Clock-High\t23\nWounded Love\tWounded-Love\t23\nDinosaurs\tDinosaurs\t23\nFather Ted\tFather-Ted\t23\nLeft Right Left\tLeft-Right-Left\t23\nShe Spies\tShe-Spies\t23\nHinterland\tHinterland\t23\nAlienist\tAlienist\t23\nInto the Badlands\tInto-the-Badlands\t23\nAmerican Housewife\tAmerican-Housewife\t23\nMedici: Masters of Florence\tMedici-Masters-of-Florence\t23\nDoctors\tDoctors\t23\nChesapeake Shores\tChesapeake-Shores\t22\nAlles was zählt\tAlles-was-z%C3%A4hlt\t22\nTracker, 2024\tTracker-2024\t22\nSaving Grace\tSaving-Grace\t22\nGame Shakers\tGame-Shakers\t22\nStingray, 1964\tStingray-1964\t22\nJeremiah\tJeremiah\t22\nHaunting of Bly Manor\tHaunting-of-Bly-Manor\t22\nGoong, 2006\tGoong-2006\t22\nDead to Me\tDead-to-Me\t22\nLuke Cage\tLuke-Cage\t22\nCaptain Sabretooth\tCaptain-Sabretooth\t22\nLondon Spy\tLondon-Spy\t22\nJanet King\tJanet-King\t22\nInvasion\tInvasion\t22\nSalem\tSalem\t22\nBizaardvark\tBizaardvark\t22\nShining Time Station\tShining-Time-Station\t22\nFreaky Links\tFreaky-Links\t22\nNew York Undercover\tNew-York-Undercover\t22\n'da Kink in My Hair\tda-Kink-in-My-Hair\t21\nMy Name is Earl\tMy-Name-is-Earl\t21\nMy Boss My Hero\tMy-Boss-My-Hero\t21\nBeing Erica\tBeing-Erica\t21\nKids In The Hall\tKids-In-The-Hall\t21\nEl Internado\tEl-Internado\t21\nYou Are The Best! Lee Soon-Shin\tYou-Are-The-Best-Lee-Soon-Shin\t21\nFortier\tFortier\t21\nTrailer Park Boys\tTrailer-Park-Boys\t21\nTraveler\tTraveler\t21\nLittle Dorrit\tLittle-Dorrit\t21\nLost & Found Music Studios\tLost-Found-Music-Studios\t21\nInto the West\tInto-the-West\t21\nTrauma\tTrauma\t21\nYo Soy Betty, La Fea\tYo-Soy-Betty-La-Fea\t21\nDefying Gravity\tDefying-Gravity\t21\nLife As We Know It\tLife-As-We-Know-It\t21\nBucket & Skinner's Epic Adventures\tBucket-Skinner-s-Epic-Adventures\t21\nCandice Renoir\tCandice-Renoir\t21\nPee-wee's Playhouse\tPee-wee-s-Playhouse\t21\nBanshee\tBanshee\t21\nNew Legends of Monkey\tNew-Legends-of-Monkey\t21\nLittle Britain\tLittle-Britain\t21\nCity Hunter, 2011\tCity-Hunter-2011\t21\nMetal Hero Series\tMetal-Hero-Series\t21\nOrder\tOrder\t21\nRaven, 2002\tRaven-2002\t21\nKing of Queens\tKing-of-Queens\t20\nGCB\tGCB\t20\nTitanic\tTitanic\t20\nVeep\tVeep\t20\nGame\tGame\t20\nCalifornia Dreams\tCalifornia-Dreams\t20\nSecret World of Alex Mack\tSecret-World-of-Alex-Mack\t20\nSociety\tSociety\t20\nSpaced\tSpaced\t20\nMidnight, Texas\tMidnight-Texas\t20\nLeverage: Redemption\tLeverage-Redemption\t20\nPasión de Gavilanes\tPasi%C3%B3n-de-Gavilanes\t20\nScarlet Heart\tScarlet-Heart\t20\nInvaders, 1967\tInvaders-1967\t20\n100 Deeds for Eddie McDowd\t100-Deeds-for-Eddie-McDowd\t20\nOn My Block\tOn-My-Block\t20\nYoung Royals\tYoung-Royals\t20\nMannix\tMannix\t20\nProfilage\tProfilage\t20\nJekyll & Hyde\tJekyll-Hyde\t20\nResident Alien\tResident-Alien\t20\nSnowy River: The McGregor Saga\tSnowy-River-The-McGregor-Saga\t20\nLe visiteur du futur\tLe-visiteur-du-futur\t20\nRandall & Hopkirk\tRandall-Hopkirk\t20\nForgotten\tForgotten\t20\nAll of Us Are Dead\tAll-of-Us-Are-Dead\t19\nBlack Lightning\tBlack-Lightning\t19\nBeyond Belief: Fact or Fiction\tBeyond-Belief-Fact-or-Fiction\t19\nThat '90s Show\tThat-90s-Show\t19\nDamages\tDamages\t19\nZack Files\tZack-Files\t19\nSix Million Dollar Man\tSix-Million-Dollar-Man\t19\nHighway to Heaven\tHighway-to-Heaven\t19\nInhumans\tInhumans\t19\nHis Dark Materials\tHis-Dark-Materials\t19\nMax and Shred\tMax-and-Shred\t19\nMr. Sunshine\tMr-Sunshine\t19\nSuperhuman Samurai Syber-Squad\tSuperhuman-Samurai-Syber-Squad\t19\nStingers\tStingers\t19\nLocke & Key\tLocke-Key\t19\nTo the Manor Born\tTo-the-Manor-Born\t19\nBackstage\tBackstage\t19\nRose Red\tRose-Red\t19\nAgency, 2001\tAgency-2001\t19\nBrainDead\tBrainDead\t19\nDistrict\tDistrict\t18\nAbove Suspicion\tAbove-Suspicion\t18\nNirvana in Fire\tNirvana-in-Fire\t18\nTales of the South Seas\tTales-of-the-South-Seas\t18\nLevel Up\tLevel-Up\t18\nPeacemaker\tPeacemaker\t18\nLegion\tLegion\t18\nCoop and Cami Ask the World\tCoop-and-Cami-Ask-the-World\t18\nBattle Creek\tBattle-Creek\t18\nGentleman Jack\tGentleman-Jack\t18\nMahabharata\tMahabharata\t18\nUnREAL\tUnREAL\t18\nJack & Bobby\tJack-Bobby\t18\nLooking\tLooking\t18\nPeacemakers\tPeacemakers\t18\nWhat We Do in the Shadows\tWhat-We-Do-in-the-Shadows\t18\nOdyssey 5\tOdyssey-5\t18\nRagnarok\tRagnarok\t18\nAstrid et Raphaëlle\tAstrid-et-Rapha%C3%ABlle\t18\nRules of Engagement\tRules-of-Engagement\t18\nLeague of Gentlemen\tLeague-of-Gentlemen\t18\nAwake\tAwake\t18\nSpirited\tSpirited\t18\nMurphy Brown\tMurphy-Brown\t18\nDobie Gillis\tDobie-Gillis\t18\nWingin' It\tWingin-It\t18\nEncantadia\tEncantadia\t18\nVampire Prosecutor\tVampire-Prosecutor\t18\nShortland Street\tShortland-Street\t18\nGinny and Georgia\tGinny-and-Georgia\t18\nMorning Show\tMorning-Show\t18\nMr. Bean\tMr-Bean\t18\nRenegade\tRenegade\t17\nDCI Banks\tDCI-Banks\t17\nLeonardo\tLeonardo\t17\nSotus\tSotus\t17\nPresidio Med\tPresidio-Med\t17\nLovejoy\tLovejoy\t17\nIron Fist\tIron-Fist\t17\nRockford Files\tRockford-Files\t17\nThreat Matrix\tThreat-Matrix\t17\nBill Nye The Science Guy!\tBill-Nye-The-Science-Guy\t17\nRiver\tRiver\t17\nJudge John Deed\tJudge-John-Deed\t17\nAcolyte\tAcolyte\t17\nOnly Murders in the Building\tOnly-Murders-in-the-Building\t17\n18 to Life\t18-to-Life\t17\nLand of the Lost\tLand-of-the-Lost\t17\nWord of Honor\tWord-of-Honor\t17\nFBI: Most Wanted\tFBI-Most-Wanted\t17\nDoogie Howser, M.D.\tDoogie-Howser-M-D\t17\nTURN: Washington's Spies\tTURN-Washington-s-Spies\t17\nMurder in Suburbia\tMurder-in-Suburbia\t17\nCountdown\tCountdown\t17\nRound The Twist\tRound-The-Twist\t17\nT.J. Hooker\tT-J-Hooker\t17\nFate: The Winx Saga\tFate-The-Winx-Saga\t16\nOff Campus\tOff-Campus\t16\nInspector George Gently\tInspector-George-Gently\t16\nEm Família\tEm-Fam%C3%ADlia\t16\nSleepover Club\tSleepover-Club\t16\nMake It Pop\tMake-It-Pop\t16\nMy Family\tMy-Family\t16\nGreenhouse Academy\tGreenhouse-Academy\t16\nAgries Melisses\tAgries-Melisses\t16\nHandler\tHandler\t16\nTweenies\tTweenies\t16\nBloody Monday, 2008\tBloody-Monday-2008\t16\nEpisodes\tEpisodes\t16\nGood Fight, 2017\tGood-Fight-2017\t16\nLast Man Standing\tLast-Man-Standing\t16\nRoute 66\tRoute-66\t16\nQueen Sugar\tQueen-Sugar\t16\nAlarm Für Cobra 11\tAlarm-F%C3%BCr-Cobra-11\t16\nBottom\tBottom\t16\nMom\tMom\t16\nOnly You\tOnly-You\t16\nBlue Murder, 2003\tBlue-Murder-2003\t16\nOA\tOA\t16\nX-Family\tX-Family\t16\nBrown Sugar Macchiato\tBrown-Sugar-Macchiato\t16\nPrivileged\tPrivileged\t16\nBeverly Hillbillies\tBeverly-Hillbillies\t15\nTerrahawks\tTerrahawks\t15\nHealer\tHealer\t15\nBedlam\tBedlam\t15\nBelieve\tBelieve\t15\nMendol\tMendol\t15\nStalker\tStalker\t15\nKeen Eddie\tKeen-Eddie\t15\nInspector Rex\tInspector-Rex\t15\nTick\tTick\t15\nSoap\tSoap\t15\nChucky\tChucky\t15\nQubool Hai\tQubool-Hai\t15\nSide Hustle\tSide-Hustle\t15\nBig Sky, 2020\tBig-Sky-2020\t15\nSugar Rush, 2005\tSugar-Rush-2005\t15\nHigh Potential\tHigh-Potential\t15\nHarlots\tHarlots\t15\nHostages\tHostages\t15\nSpeechless\tSpeechless\t15\nHarsh Realm\tHarsh-Realm\t15\nPlus Belle la Vie\tPlus-Belle-la-Vie\t15\nParade's End, 2012\tParade-s-End-2012\t15\nAtypical\tAtypical\t15\nYoung Rebels\tYoung-Rebels\t15\nAlexa & Katie\tAlexa-Katie\t15\nGoodnight Sweetheart\tGoodnight-Sweetheart\t15\nLegacy\tLegacy\t14\nKüstenwache\tK%C3%BCstenwache\t14\nTwo Guys & a Girl\tTwo-Guys-a-Girl\t14\n14, rue de Galais\t14-rue-de-Galais\t14\nBlackpool\tBlackpool\t14\nFX: The Series\tFX-The-Series\t14\nPillars of the Earth\tPillars-of-the-Earth\t14\nClose to Home\tClose-to-Home\t14\nOutrageous Fortune\tOutrageous-Fortune\t14\nMy Boys\tMy-Boys\t14\nEl Chapulín Colorado\tEl-Chapul%C3%ADn-Colorado\t14\nCopper\tCopper\t14\nAlmost Paradise\tAlmost-Paradise\t14\nCoupling\tCoupling\t14\nHudson & Rex\tHudson-Rex\t14\nShut Up Flower Boy Band\tShut-Up-Flower-Boy-Band\t14\nSpin City\tSpin-City\t14\nMod Squad\tMod-Squad\t14\nKenan & Kel\tKenan-Kel\t14\nSkam Italia\tSkam-Italia\t14\nMidnight Mass\tMidnight-Mass\t14\nKojak\tKojak\t14\nBrittas Empire\tBrittas-Empire\t14\nPoint Pleasant\tPoint-Pleasant\t14\nWhat's Up Warthogs!\tWhat-s-Up-Warthogs\t14\nBarney & Friends\tBarney-Friends\t14\nTrapper John, M.D.\tTrapper-John-M-D\t14\nEmily in Paris\tEmily-in-Paris\t14\nBackstrom\tBackstrom\t14\nMunsters\tMunsters\t14\nLawman\tLawman\t13\nMy Two Dads\tMy-Two-Dads\t13\nEmpress Ki\tEmpress-Ki\t13\nClone\tClone\t13\nA Korean Odyssey\tA-Korean-Odyssey\t13\nGomer Pyle, U.S.M.C.\tGomer-Pyle-U-S-M-C\t13\nMike & Molly\tMike-Molly\t13\nCriminal Minds: Beyond Borders\tCriminal-Minds-Beyond-Borders\t13\nCombat Hospital\tCombat-Hospital\t13\nLoved By You\tLoved-By-You\t13\nHorrible Histories\tHorrible-Histories\t13\nRosewood\tRosewood\t13\nDusty's Trail\tDusty-s-Trail\t13\nConviction, 2016\tConviction-2016\t13\nChina Beach\tChina-Beach\t13\nValentine\tValentine\t13\nPersons Unknown\tPersons-Unknown\t13\nTaxi Driver, 2021\tTaxi-Driver-2021\t13\nClarissa Explains It All\tClarissa-Explains-It-All\t13\nA League of Their Own\tA-League-of-Their-Own\t13\nDickinson\tDickinson\t13\nHigh Seas\tHigh-Seas\t13\n3%\t3\t13\nLove Boat\tLove-Boat\t13\n2gether: The Series\t2gether-The-Series\t13\nGood Times\tGood-Times\t13\nHarry's Law\tHarry-s-Law\t13\nAs Time Goes By\tAs-Time-Goes-By\t13\nNew Adventures of Robin Hood\tNew-Adventures-of-Robin-Hood\t13\nTerror\tTerror\t13\nDani’s Castle\tDani-s-Castle\t13\nSons of Liberty\tSons-of-Liberty\t12\nQuatermass\tQuatermass\t12\nPainter of The Wind\tPainter-of-The-Wind\t12\nLyon's Den\tLyon-s-Den\t12\nMoesha\tMoesha\t12\nDante's Cove\tDante-s-Cove\t12\nWalk the Prank\tWalk-the-Prank\t12\nZen\tZen\t12\nSchool 2013\tSchool-2013\t12\nPetticoat Junction\tPetticoat-Junction\t12\nPeep Show\tPeep-Show\t12\nStrike\tStrike\t12\nMy Own Worst Enemy\tMy-Own-Worst-Enemy\t12\nSingle Parents\tSingle-Parents\t12\nFloricienta\tFloricienta\t12\nKnick\tKnick\t12\nCrash Landing on You\tCrash-Landing-on-You\t12\nTales from the Crypt\tTales-from-the-Crypt\t12\nTouch\tTouch\t12\nFamous in Love\tFamous-in-Love\t12\nComplete Savages\tComplete-Savages\t12\nOffspring\tOffspring\t12\nMindhunter\tMindhunter\t12\nRavenswood\tRavenswood\t12\nNight Manager\tNight-Manager\t12\nTransplant\tTransplant\t12\nAtashinchi no Danshi\tAtashinchi-no-Danshi\t12\nAre You Being Served? Again!\tAre-You-Being-Served-Again\t12\nRain, 2018\tRain-2018\t12\nWishbone\tWishbone\t12\nPersuaders\tPersuaders\t12\nRuby and the Rockits\tRuby-and-the-Rockits\t12\nHi-de-Hi!\tHi-de-Hi\t12\nBear\tBear\t12\nFresh Beat Band\tFresh-Beat-Band\t12\nCleaning Lady, 2022\tCleaning-Lady-2022\t12\nFrontier\tFrontier\t11\nPinkertons\tPinkertons\t11\nWillow, 2022\tWillow-2022\t11\nGirlfriends\tGirlfriends\t11\nCall My Agent!\tCall-My-Agent\t11\nÁguila Roja\t%C3%81guila-Roja\t11\nOdd Couple\tOdd-Couple\t11\nMarvin Marvin\tMarvin-Marvin\t11\nHana Kimi, 2006\tHana-Kimi-2006\t11\nBugs\tBugs\t11\nTiny Pretty Things\tTiny-Pretty-Things\t11\nHacks\tHacks\t11\nLetterkenny\tLetterkenny\t11\nMythic Quest: Raven's Banquet\tMythic-Quest-Raven-s-Banquet\t11\nOrigin\tOrigin\t11\nTitus\tTitus\t11\nStoryteller\tStoryteller\t11\nSpace Academy\tSpace-Academy\t11\nWeirdsister College\tWeirdsister-College\t11\nCasualty 1909\tCasualty-1909\t11\nYou Who Came From the Stars\tYou-Who-Came-From-the-Stars\t11\nAll American\tAll-American\t11\nSex&Drugs&Rock&Roll\tSex-Drugs-Rock-Roll\t11\nZone Stad\tZone-Stad\t11\nFamily Law\tFamily-Law\t11\nPunky Brewster\tPunky-Brewster\t11\nDiff'rent Strokes\tDiff-rent-Strokes\t11\nTale of the Nine Tailed\tTale-of-the-Nine-Tailed\t11\nBromance\tBromance\t11\nDebris\tDebris\t11\nTales of the Golden Monkey\tTales-of-the-Golden-Monkey\t11\nMasters of Sex\tMasters-of-Sex\t11\nHappy Endings\tHappy-Endings\t11\nLegend, 2007\tLegend-2007\t11\nTrue Love\tTrue-Love\t11\nAdventures of Sir Lancelot\tAdventures-of-Sir-Lancelot\t10\nGodless\tGodless\t10\nF4 Thailand: Boys Over Flowers\tF4-Thailand-Boys-Over-Flowers\t10\nSledge Hammer!\tSledge-Hammer\t10\nTime Trax\tTime-Trax\t10\nHeartstrings\tHeartstrings\t10\nHaunted Hathaways\tHaunted-Hathaways\t10\nYargi\tYargi\t10\nGamer's Guide to Pretty Much Every...\tGamer-s-Guide-to-Pretty-Much-Everything\t10\nHigh Tide\tHigh-Tide\t10\nGrantchester\tGrantchester\t10\nMy Life with the Walter Boys\tMy-Life-with-the-Walter-Boys\t10\nEvent\tEvent\t10\nSlow Horses\tSlow-Horses\t10\nLast Resort\tLast-Resort\t10\nGrand Hotel\tGrand-Hotel\t10\nMe and Mrs Jones\tMe-and-Mrs-Jones\t10\nA Gifted Man\tA-Gifted-Man\t10\nMad Dogs\tMad-Dogs\t10\nCimarron Strip\tCimarron-Strip\t10\nGrange Hill\tGrange-Hill\t10\nA Place to Call Home\tA-Place-to-Call-Home\t10\nJust Add Magic\tJust-Add-Magic\t10\nSplit, 2009\tSplit-2009\t10\nUnfabulous\tUnfabulous\t10\nGavin & Stacey\tGavin-Stacey\t10\nUltimate Force\tUltimate-Force\t10\nKids from C.A.P.E.R.\tKids-from-C-A-P-E-R\t10\nMission: 2110\tMission-2110\t10\nBanished\tBanished\t10\nHappy Valley\tHappy-Valley\t10\nBreaking In\tBreaking-In\t10\nSmall Wonder\tSmall-Wonder\t10\nWind at My Back\tWind-at-My-Back\t10\nOnly Fools and Horses\tOnly-Fools-and-Horses\t10\nRay Donovan\tRay-Donovan\t10\nMozart in the Jungle\tMozart-in-the-Jungle\t10\nYes Minister\tYes-Minister\t10\nDark Oracle\tDark-Oracle\t10\nPeak Pratice\tPeak-Pratice\t10\nMessengers\tMessengers\t10\nKing: Eternal Monarch\tKing-Eternal-Monarch\t10\nNight Gallery\tNight-Gallery\t10\nDoom Patrol\tDoom-Patrol\t10\nWhy Women Kill\tWhy-Women-Kill\t10\nRebel\tRebel\t10\nEnd of the F***ing World\tEnd-of-the-F-ing-World\t10\nYoung Sherlock\tYoung-Sherlock\t10\nSLiDE\tSLiDE\t9\nMysterious Incredible Terminator\tMysterious-Incredible-Terminator\t9\nNeighbors\tNeighbors\t9\nRH Plus, 2008\tRH-Plus-2008\t9\nIt Ain't Half Hot Mum\tIt-Ain-t-Half-Hot-Mum\t9\nSweet Magnolias\tSweet-Magnolias\t9\nRelated\tRelated\t9\nHuntress, 2000\tHuntress-2000\t9\nAccidentally on Purpose\tAccidentally-on-Purpose\t9\nRomantic Princess\tRomantic-Princess\t9\nCheese in the Trap\tCheese-in-the-Trap\t9\nHill Street Blues\tHill-Street-Blues\t9\nBetter Off Ted\tBetter-Off-Ted\t9\nStrong Woman Do Bong Soon\tStrong-Woman-Do-Bong-Soon\t9\nCrash and Bernstein\tCrash-and-Bernstein\t9\nL.A. Complex\tL-A-Complex\t9\nHunter Street\tHunter-Street\t9\nWiseguy\tWiseguy\t9\nGotham Knights\tGotham-Knights\t9\nChannel Zero\tChannel-Zero\t9\nCrusoe\tCrusoe\t9\nWayward Pines\tWayward-Pines\t9\nMan from Atlantis\tMan-from-Atlantis\t9\nBlood Drive\tBlood-Drive\t9\nDinnerladies\tDinnerladies\t9\nIsland at War\tIsland-at-War\t9\nHawaii\tHawaii\t9\nMs. Marvel\tMs-Marvel\t9\nSuperboy\tSuperboy\t9\nWilds\tWilds\t9\nVR.5\tVR-5\t9\nConnor Undercover\tConnor-Undercover\t9\nShark\tShark\t9\nLone Ranger\tLone-Ranger\t9\nNCIS: Sydney\tNCIS-Sydney\t9\nTakin’ Over the Asylum\tTakin-Over-the-Asylum\t9\nMaude\tMaude\t9\nFrankie\tFrankie\t9\nSister, Sister\tSister-Sister\t9\nF Troop\tF-Troop\t9\nParty Animals\tParty-Animals\t9\nDream Team\tDream-Team\t9\nLove Bites\tLove-Bites\t9\nCrime Story\tCrime-Story\t9\nPolice Squad!\tPolice-Squad\t9\nWicked Science\tWicked-Science\t9\nTrue Beauty\tTrue-Beauty\t9\nFlying Nun\tFlying-Nun\t9\nGabby Duran & The Unsittables\tGabby-Duran-The-Unsittables\t8\nSteptoe and Son\tSteptoe-and-Son\t8\nFlipper\tFlipper\t8\nSanta Clarita Diet\tSanta-Clarita-Diet\t8\n2 Moons\t2-Moons\t8\nGracepoint\tGracepoint\t8\nGen V\tGen-V\t8\nLiving Single\tLiving-Single\t8\nRescue 77\tRescue-77\t8\nJam & Jerusalem\tJam-Jerusalem\t8\nWild West, 2002\tWild-West-2002\t8\nMist\tMist\t8\n1st Shop of Coffee Prince\t1st-Shop-of-Coffee-Prince\t8\nSirens, 2011\tSirens-2011\t8\nRobot Wars\tRobot-Wars\t8\nLast of the Summer Wine\tLast-of-the-Summer-Wine\t8\nLife with Boys\tLife-with-Boys\t8\nJoey\tJoey\t8\nExtras\tExtras\t8\nUndercovers\tUndercovers\t8\nSuburgatory\tSuburgatory\t8\nBananas in Pyjamas\tBananas-in-Pyjamas\t8\nMatlock\tMatlock\t8\nGrounded For Life\tGrounded-For-Life\t8\nChicago Code\tChicago-Code\t8\nGalidor\tGalidor\t8\nBorder\tBorder\t8\nRise\tRise\t8\nHamish Macbeth\tHamish-Macbeth\t8\nYukan Club\tYukan-Club\t8\nHooten & the Lady\tHooten-the-Lady\t8\nV.R. Troopers\tV-R-Troopers\t8\nKnots Landing\tKnots-Landing\t8\nNo Good Nick\tNo-Good-Nick\t8\nAcacias 38\tAcacias-38\t8\nGlory Days\tGlory-Days\t8\nRFDS\tRFDS\t8\nHoneymooners\tHoneymooners\t8\nRed Cap\tRed-Cap\t8\nIcerde\tIcerde\t8\nSkam France\tSkam-France\t8\nWhole Truth\tWhole-Truth\t8\nKrypton\tKrypton\t8\nKidnapped\tKidnapped\t8\nNaeil's Cantabile\tNaeil-s-Cantabile\t8\nCatch\tCatch\t8\nStar\tStar\t8\nCable Girls\tCable-Girls\t8\nOdyssey\tOdyssey\t8\nMillennium\tMillennium\t8\nTales from the Darkside\tTales-from-the-Darkside\t8\n...e le stelle stanno a guardare\te-le-stelle-stanno-a-guardare\t8\nWire\tWire\t8\nNoah's Arc\tNoah-s-Arc\t8\nMcKenna\tMcKenna\t8\nBrotherhood\tBrotherhood\t8\nGo On\tGo-On\t8\nAffair\tAffair\t8\nNew Amsterdam\tNew-Amsterdam\t8\nProject Blue Book\tProject-Blue-Book\t8\nFísica o Química\tF%C3%ADsica-o-Qu%C3%ADmica\t8\nAmar en tiempos revueltos\tAmar-en-tiempos-revueltos\t8\nPolitician\tPolitician\t8\nLove Island\tLove-Island\t8\nSecrets of Sulphur Springs\tSecrets-of-Sulphur-Springs\t7\nShades of Blue\tShades-of-Blue\t7\nDa Vinci's Inquest\tDa-Vinci-s-Inquest\t7\nWhitney\tWhitney\t7\nSalute Your Shorts\tSalute-Your-Shorts\t7\nGuardian, 2018\tGuardian-2018\t7\nWorkaholics\tWorkaholics\t7\nIdentity, 2010\tIdentity-2010\t7\nHarry O\tHarry-O\t7\nKing & Maxwell\tKing-Maxwell\t7\nWizard\tWizard\t7\nPhoenix\tPhoenix\t7\nStreet Justice\tStreet-Justice\t7\nSpiral, 2005\tSpiral-2005\t7\nEver Decreasing Circles\tEver-Decreasing-Circles\t7\nK9\tK9\t7\nTomica Hero Series\tTomica-Hero-Series\t7\nThorn Birds\tThorn-Birds\t7\nMy Lady Jane\tMy-Lady-Jane\t7\nCatherine Tate Show\tCatherine-Tate-Show\t7\nLa Reina del Sur\tLa-Reina-del-Sur\t7\nVengeance Unlimited\tVengeance-Unlimited\t7\nBorgen\tBorgen\t7\nCybill\tCybill\t7\nWinchesters\tWinchesters\t7\nHollow Crown\tHollow-Crown\t7\nMr. Lucky\tMr-Lucky\t7\nVampirina: Teenage Vampire\tVampirina-Teenage-Vampire\t7\nMrs. Brown's Boys\tMrs-Brown-s-Boys\t7\nVegas\tVegas\t7\nPose\tPose\t7\nBenidorm\tBenidorm\t7\nUltraviolet, 1998\tUltraviolet-1998\t7\nNobuta wo Produce, 2005\tNobuta-wo-Produce-2005\t7\nPatty Duke Show\tPatty-Duke-Show\t7\nAPB\tAPB\t7\nMental\tMental\t7\nLos Protegidos\tLos-Protegidos\t7\nGood Burger\tGood-Burger\t7\nFrom\tFrom\t7\nReturned, 2015\tReturned-2015\t7\nOnce a Thief\tOnce-a-Thief\t7\nFugitive, 1963\tFugitive-1963\t7\nHome Fires, 2015\tHome-Fires-2015\t7\nSoldier of Fortune\tSoldier-of-Fortune\t7\nSingle Father\tSingle-Father\t7\nFree Rein, 2017\tFree-Rein-2017\t7\nYou Me Her\tYou-Me-Her\t7\nReno 911\tReno-911\t7\nBy Any Means\tBy-Any-Means\t7\nStarhunter\tStarhunter\t7\nLair\tLair\t7\nBecker\tBecker\t7\nShiritsu Bakaleya Koukou\tShiritsu-Bakaleya-Koukou\t7\nMartial Law\tMartial-Law\t7\nKingdom, 2014\tKingdom-2014\t7\nPrivate Eyes\tPrivate-Eyes\t7\nDyo xenoi\tDyo-xenoi\t7\nDoctor's Diary – Männer sind die b...\tDoctor-s-Diary-M%C3%A4nner-sind-die-beste-Medizin\t7\nLife Goes On\tLife-Goes-On\t7\nEl Cor de la Ciutat\tEl-Cor-de-la-Ciutat\t7\nCristela\tCristela\t7\nSanta Clauses\tSanta-Clauses\t7\nGood Behavior\tGood-Behavior\t7\nPersonal Preference\tPersonal-Preference\t7\nReply series\tReply-series\t7\nStumptown\tStumptown\t7\nFall Guy, 1981\tFall-Guy-1981\t7\nSplit, 2018\tSplit-2018\t7\nPsychoville\tPsychoville\t7\nRiver, 2015\tRiver-2015\t7\nHank Zipzer\tHank-Zipzer\t7\nWorld's End\tWorld-s-End\t7\nMistresses\tMistresses\t6\nIris\tIris\t6\nMarry Me, Mary!\tMarry-Me-Mary\t6\nNorth Shore\tNorth-Shore\t6\nSuburban Shootout\tSuburban-Shootout\t6\nSpellbinder\tSpellbinder\t6\nCloak & Dagger\tCloak-Dagger\t6\nMercy, 2009\tMercy-2009\t6\nImmortal, 2000\tImmortal-2000\t6\nDeception\tDeception\t6\nTierra de lobos\tTierra-de-lobos\t6\nLast Man on Earth\tLast-Man-on-Earth\t6\nCover Up\tCover-Up\t6\nWho Are You: School 2015\tWho-Are-You-School-2015\t6\nChicago Justice\tChicago-Justice\t6\nBletchley Circle\tBletchley-Circle\t6\nTime After Time, 2017\tTime-After-Time-2017\t6\nMathnet\tMathnet\t6\nSpinning Out\tSpinning-Out\t6\nBetween the Lions\tBetween-the-Lions\t6\nYou're My Pet\tYou-re-My-Pet\t6\nBeyond The Gates\tBeyond-The-Gates\t6\nAngela's Eyes\tAngela-s-Eyes\t6\nMen in Trees\tMen-in-Trees\t6\nI Dream\tI-Dream\t6\n4 O'Clock Club\t4-O-Clock-Club\t6\nDon't Trust the B---- in Apartment...\tDon-t-Trust-the-B-in-Apartment-23\t6\nOrthros no Inu\tOrthros-no-Inu\t6\nTatort\tTatort\t6\nScrap Teacher\tScrap-Teacher\t6\nInstinct\tInstinct\t6\nGood Guys\tGood-Guys\t6\nAbsolutely\tAbsolutely\t6\nLess Than Perfect\tLess-Than-Perfect\t6\nDown With Love, 2010\tDown-With-Love-2010\t6\nLodge, 2016\tLodge-2016\t6\nPolice Woman\tPolice-Woman\t6\nLove Rain\tLove-Rain\t6\nJake and the Fatman\tJake-and-the-Fatman\t6\nWhat About Joan?\tWhat-About-Joan\t6\nFootballers' Wives\tFootballers-Wives\t6\nDwight in Shining Armor\tDwight-in-Shining-Armor\t6\nNOS4A2\tNOS4A2\t6\nFlight of The Conchords\tFlight-of-The-Conchords\t6\nDon't Ever Wipe Tears Without Glov...\tDon-t-Ever-Wipe-Tears-Without-Gloves\t6\nBig Shots\tBig-Shots\t6\nCasados Con Hijos\tCasados-Con-Hijos\t6\nGortimer Gibbon's Life on Normal S...\tGortimer-Gibbon-s-Life-on-Normal-Street\t6\nGrown-ish\tGrown-ish\t6\nPerdona Nuestros Pecados\tPerdona-Nuestros-Pecados\t6\nAltered Carbon\tAltered-Carbon\t6\nDeadly Class\tDeadly-Class\t6\nSummer Heights High\tSummer-Heights-High\t6\nDevil's Whore\tDevil-s-Whore\t6\nSweet/Vicious\tSweet-Vicious\t6\nExtraordinary Attorney Woo\tExtraordinary-Attorney-Woo\t6\nA Love So Beautiful\tA-Love-So-Beautiful\t6\nAncient Dogoo Girls\tAncient-Dogoo-Girls\t6\nBeautiful Life\tBeautiful-Life\t6\nYou, Me and the Apocalypse\tYou-Me-and-the-Apocalypse\t6\nGood Life, 1975\tGood-Life-1975\t6\nBeautiful People, 2005\tBeautiful-People-2005\t6\nKurosagi, 2006\tKurosagi-2006\t6\n19-2\t19-2\t6\nFlower Boy Next Door\tFlower-Boy-Next-Door\t6\nDadnapped\tDadnapped\t6\nSeigi no Mikata\tSeigi-no-Mikata\t6\nBrotherly Love\tBrotherly-Love\t6\nChronicle\tChronicle\t5\nReGenesis\tReGenesis\t5\nFalcon Crest\tFalcon-Crest\t5\nGolden Boy\tGolden-Boy\t5\nFirm, 2012\tFirm-2012\t5\nJourneyman\tJourneyman\t5\nEnlisted\tEnlisted\t5\nBroad City\tBroad-City\t5\nI magissa\tI-magissa\t5\nCrazy Ones\tCrazy-Ones\t5\nT@gged\tT-gged\t5\nTodd and the book of pure evil\tTodd-and-the-book-of-pure-evil\t5\nQuiz Show\tQuiz-Show\t5\nCasanova, 2005\tCasanova-2005\t5\nRocket’s Island\tRocket-s-Island\t5\nAutoman\tAutoman\t5\nAnimal Show\tAnimal-Show\t5\nBluff City Law\tBluff-City-Law\t5\nIce Fantasy\tIce-Fantasy\t5\nImposters\tImposters\t5\nGood vs Evil\tGood-vs-Evil\t5\nExtraordinary You\tExtraordinary-You\t5\nLevel 9\tLevel-9\t5\nArthdal Chronicles\tArthdal-Chronicles\t5\nEvil\tEvil\t5\nSecret Diary of a Call Girl\tSecret-Diary-of-a-Call-Girl\t5\nDesperate Romantics\tDesperate-Romantics\t5\nFriends with Benefits\tFriends-with-Benefits\t5\nTurks\tTurks\t5\nWay We Live Now\tWay-We-Live-Now\t5\nBlue Mountain State\tBlue-Mountain-State\t5\nRaven, 1992\tRaven-1992\t5\nK-Ville\tK-Ville\t5\nDead Set\tDead-Set\t5\nLoving\tLoving\t5\nMarcella\tMarcella\t5\n800 Words\t800-Words\t5\nBetty en NY\tBetty-en-NY\t5\nDalziel and Pascoe\tDalziel-and-Pascoe\t5\nParty Down\tParty-Down\t5\nBest Years\tBest-Years\t5\n666 Park Avenue\t666-Park-Avenue\t5\nZoop\tZoop\t5\nLipstick Jungle\tLipstick-Jungle\t5\nWar and Remembrance\tWar-and-Remembrance\t5\nCuffs\tCuffs\t5\nKids Are Alright\tKids-Are-Alright\t5\nLeftovers\tLeftovers\t5\nHalo\tHalo\t5\nRanch\tRanch\t5\nSecret Garden, 2010\tSecret-Garden-2010\t5\nJohnny Ringo\tJohnny-Ringo\t5\nBlue Whisper\tBlue-Whisper\t5\nIshqbaaz\tIshqbaaz\t5\nRead it and Weep\tRead-it-and-Weep\t5\nWanted: Dead or Alive\tWanted-Dead-or-Alive\t5\nPortal\tPortal\t5\nKaisi Yeh Yaariyaan\tKaisi-Yeh-Yaariyaan\t5\nShakespeare & Hathaway: Private In...\tShakespeare-Hathaway-Private-Investigators\t5\nScoundrels\tScoundrels\t5\nTangle\tTangle\t5\nSwamp Thing, 2019\tSwamp-Thing-2019\t5\nByker Grove\tByker-Grove\t5\nNowhere Man\tNowhere-Man\t5\nGirltrash!\tGirltrash\t5\nFortysomething\tFortysomething\t5\nMasters of Horror\tMasters-of-Horror\t5\nAntarctica, 2011\tAntarctica-2011\t5\nSeis Hermanas\tSeis-Hermanas\t5\nReporters, 2015\tReporters-2015\t5\nKunt u mij de weg naar Hamelen ver...\tKunt-u-mij-de-weg-naar-Hamelen-vertellen-mijnheer\t5\nRangrasiya\tRangrasiya\t5\nSadda Haq\tSadda-Haq\t5\nWizards and Warriors\tWizards-and-Warriors\t5\nLassie\tLassie\t5\nAnyone But Me\tAnyone-But-Me\t5\nKung Fu\tKung-Fu\t5\nClient List\tClient-List\t5\nKingdom, 2019\tKingdom-2019\t5\nHeartbreak High, 1994\tHeartbreak-High-1994\t5\nLiar Game, 2007\tLiar-Game-2007\t5\nAccording to Jim\tAccording-to-Jim\t5\nIn Treatment\tIn-Treatment\t5\ntlc\ttlc\t5\nMoving\tMoving\t5\nCriminologist Himura and Mystery W...\tCriminologist-Himura-and-Mystery-Writer-Arisugawa\t5\nSpy\tSpy\t5\nDickensian\tDickensian\t5\nBeyond\tBeyond\t5\nNearly Famous\tNearly-Famous\t5\nCruel Summer, 2021\tCruel-Summer-2021\t5\nGuns of Will Sonnett\tGuns-of-Will-Sonnett\t5\nTut\tTut\t5\nDefending Jacob\tDefending-Jacob\t5\nMy Roommate is a Detective\tMy-Roommate-is-a-Detective\t5\nOutcasts, 2010\tOutcasts-2010\t5\nHawaiian Eye\tHawaiian-Eye\t5\nHotel Babylon\tHotel-Babylon\t5\nMurder in the First\tMurder-in-the-First\t5\nReal Love\tReal-Love\t4\nThat Girl Lay Lay\tThat-Girl-Lay-Lay\t4\nFollyfoot\tFollyfoot\t4\nSweet Tooth\tSweet-Tooth\t4\nFarmer's Daughter, 1963\tFarmer-s-Daughter-1963\t4\nPanic\tPanic\t4\nHouse of Flowers\tHouse-of-Flowers\t4\nCentennial\tCentennial\t4\nMiley Jab Hum Tum\tMiley-Jab-Hum-Tum\t4\nQuest, 2014\tQuest-2014\t4\nShe Was Pretty\tShe-Was-Pretty\t4\nSafe Harbor\tSafe-Harbor\t4\nLovesick\tLovesick\t4\nAquarius\tAquarius\t4\nStrange Empire\tStrange-Empire\t4\nRaffles\tRaffles\t4\nHotel del Luna\tHotel-del-Luna\t4\nBurning Zone\tBurning-Zone\t4\nOutsourced, 2010\tOutsourced-2010\t4\nReal O'Neals\tReal-O-Neals\t4\nBaby\tBaby\t4\nJametown\tJametown\t4\nHuge, 2010\tHuge-2010\t4\nRoommate\tRoommate\t4\nFatmagül'ün Suçu Ne?\tFatmag%C3%BCl-%C3%BCn-Su%C3%A7u-Ne\t4\nBig Little Lies\tBig-Little-Lies\t4\nMerry Happy Whatever\tMerry-Happy-Whatever\t4\nAahat\tAahat\t4\nRESCUE - 特别高度救助队\tRESCUE-%E7%89%B9%E5%88%AB%E9%AB%98%E5%BA%A6%E6%95%91%E5%8A%A9%E9%98%9F\t4\nFingersmith\tFingersmith\t4\nMisfits of Science\tMisfits-of-Science\t4\nRooftop Prince\tRooftop-Prince\t4\nUntil We Meet Again\tUntil-We-Meet-Again\t4\nTrinity, 2009\tTrinity-2009\t4\nUnit One\tUnit-One\t4\nComanche Moon\tComanche-Moon\t4\nMy Girlfriend is a Nine-Tailed Fox\tMy-Girlfriend-is-a-Nine-Tailed-Fox\t4\nAlways and Everyone\tAlways-and-Everyone\t4\nE-Ring\tE-Ring\t4\nEvermoor\tEvermoor\t4\nDoctor X: Surgeon Michiko Daimon\tDoctor-X-Surgeon-Michiko-Daimon\t4\nSisters\tSisters\t4\nOzark\tOzark\t4\nHey Dude\tHey-Dude\t4\nFresh Off the Boat\tFresh-Off-the-Boat\t4\nWolf Pack\tWolf-Pack\t4\nFreezing, 2008\tFreezing-2008\t4\nUtopia\tUtopia\t4\nHave Gun Will Travel\tHave-Gun-Will-Travel\t4\nMaou\tMaou\t4\nMob Doctor\tMob-Doctor\t4\nTotal Recall 2070\tTotal-Recall-2070\t4\nHappy!\tHappy\t4\nAngel from Hell\tAngel-from-Hell\t4\nMy Favorite Martian\tMy-Favorite-Martian\t4\nAccidentally in Love\tAccidentally-in-Love\t4\nTwo of a Kind\tTwo-of-a-Kind\t4\nFear Clinic\tFear-Clinic\t4\nFugitive, 2000\tFugitive-2000\t4\nEastwick\tEastwick\t4\nQuincy, M.E.\tQuincy-M-E\t4\nDanger Man\tDanger-Man\t4\nForsyte Saga\tForsyte-Saga\t4\nMulberry\tMulberry\t4\nSorry I Love You\tSorry-I-Love-You\t4\nFame\tFame\t4\nWITS Academy\tWITS-Academy\t4\nAll Rise\tAll-Rise\t4\nNine Perfect Strangers\tNine-Perfect-Strangers\t4\nTen\tTen\t4\nBen and Kate\tBen-and-Kate\t4\nReunion\tReunion\t4\nGood Times, Bad Times\tGood-Times-Bad-Times\t4\nLegends\tLegends\t4\nDirt\tDirt\t4\nAlchemy of Souls\tAlchemy-of-Souls\t4\nRyan's Hope\tRyan-s-Hope\t4\nLast Friends\tLast-Friends\t4\nRemedy\tRemedy\t4\nLove It or List It\tLove-It-or-List-It\t4\nMalibu Country\tMalibu-Country\t4\nSo Awkward\tSo-Awkward\t4\nBlossom\tBlossom\t4\nWendell and Vinnie\tWendell-and-Vinnie\t4\nB.J. and the Bear\tB-J-and-the-Bear\t4\nRed Widow\tRed-Widow\t4\nSplitting Up Together\tSplitting-Up-Together\t4\nPit\tPit\t4\nRich Man, Poor Woman\tRich-Man-Poor-Woman\t4\nYoung Pope\tYoung-Pope\t4\nPolice Surgeon/Dr. Simon Locke\tPolice-Surgeon-Dr-Simon-Locke\t4\nRiches\tRiches\t4\nKate & Allie\tKate-Allie\t4\nAny Day Now\tAny-Day-Now\t4\nDevil Beside You\tDevil-Beside-You\t4\nCowboys\tCowboys\t4\nSeventeen Moments of Spring\tSeventeen-Moments-of-Spring\t4\nState of Grace\tState-of-Grace\t4\nL.A. Law\tL-A-Law\t4\nBetrayal\tBetrayal\t4\nQueen In Hyun's Man\tQueen-In-Hyun-s-Man\t4\nMission Genesis\tMission-Genesis\t4\nMVP\tMVP\t4\nBlack Box\tBlack-Box\t4\nAdderly\tAdderly\t4\nSpecial Ops: Lioness\tSpecial-Ops-Lioness\t4\nMister Ed\tMister-Ed\t4\nSummer in Transylvania\tSummer-in-Transylvania\t4\nForeign Exchange\tForeign-Exchange\t4\nGeneration War\tGeneration-War\t4\nMy Girl, 2005\tMy-Girl-2005\t4\nHetty Feather\tHetty-Feather\t4\nOutpost\tOutpost\t4\nA Series of Unfortunate Events, 20...\tA-Series-of-Unfortunate-Events-2017\t4\nKO One\tKO-One\t4\nFall of the House of Usher\tFall-of-the-House-of-Usher\t4\nLegend of Dick and Dom\tLegend-of-Dick-and-Dom\t4\nKnightfall\tKnightfall\t4\nVelvet\tVelvet\t4\nMy Wife and Kids\tMy-Wife-and-Kids\t4\nMoolah Beach\tMoolah-Beach\t4\nLast Enemy\tLast-Enemy\t3\nBetter With You\tBetter-With-You\t3\nDaybreak, 2019\tDaybreak-2019\t3\nNew Adventures of Old Christine\tNew-Adventures-of-Old-Christine\t3\nJack Ryan\tJack-Ryan\t3\nCardinal\tCardinal\t3\nFoursome\tFoursome\t3\nEnglish Game\tEnglish-Game\t3\nExtant\tExtant\t3\nSketch\tSketch\t3\nBeast, 2009\tBeast-2009\t3\nGolden Hour\tGolden-Hour\t3\nSwans Crossing\tSwans-Crossing\t3\nHope Springs\tHope-Springs\t3\nHometown Cha-Cha-Cha\tHometown-Cha-Cha-Cha\t3\nSchloss Einstein\tSchloss-Einstein\t3\nMajor Dad\tMajor-Dad\t3\nDurrells\tDurrells\t3\nCountry Comfort\tCountry-Comfort\t3\nAnger Management\tAnger-Management\t3\nGreenleaf\tGreenleaf\t3\nVienna Blood\tVienna-Blood\t3\nSamurai Girl\tSamurai-Girl\t3\nKirby Buckets\tKirby-Buckets\t3\nSlings and Arrows\tSlings-and-Arrows\t3\nFresh Meat\tFresh-Meat\t3\nKatts and Dog/Rin Tin Tin: K-9 Cop\tKatts-and-Dog-Rin-Tin-Tin-K-9-Cop\t3\nMy Life in Film\tMy-Life-in-Film\t3\nInsatiable\tInsatiable\t3\nAlert\tAlert\t3\nFor the People\tFor-the-People\t3\nAs The Bell Rings\tAs-The-Bell-Rings\t3\nAround the World in 80 Days\tAround-the-World-in-80-Days\t3\nWhite Shadow\tWhite-Shadow\t3\nStill Standing\tStill-Standing\t3\nCastle Rock\tCastle-Rock\t3\nLegend of Fuyao\tLegend-of-Fuyao\t3\nJustice\tJustice\t3\nTexas Rising\tTexas-Rising\t3\nHow the West Was Won\tHow-the-West-Was-Won\t3\nMagic City\tMagic-City\t3\nSirens, 2014\tSirens-2014\t3\nClass, 2006\tClass-2006\t3\nCall Me Kat\tCall-Me-Kat\t3\nMongrels\tMongrels\t3\nLife Sentence\tLife-Sentence\t3\nMeerkat Manor\tMeerkat-Manor\t3\nFor All Mankind\tFor-All-Mankind\t3\nPoor Nastya\tPoor-Nastya\t3\nAanch\tAanch\t3\nMad Love\tMad-Love\t3\nBooker\tBooker\t3\nParadox\tParadox\t3\nTalia in the Kitchen\tTalia-in-the-Kitchen\t3\nBetween\tBetween\t3\nGolden Rainbow\tGolden-Rainbow\t3\nVillage\tVillage\t3\nMorangos com Açúcar\tMorangos-com-A%C3%A7%C3%BAcar\t3\nHogan Family\tHogan-Family\t3\nTom Stone\tTom-Stone\t3\nResurrection Blvd.\tResurrection-Blvd\t3\nAliados\tAliados\t3\nA Million Little Things\tA-Million-Little-Things\t3\nReal Humans\tReal-Humans\t3\nProfit\tProfit\t3\nForbidden Love\tForbidden-Love\t3\nTo the Beautiful You\tTo-the-Beautiful-You\t3\nConagher\tConagher\t3\nMost Extreme Elimination Challenge\tMost-Extreme-Elimination-Challenge\t3\nMama's Family\tMama-s-Family\t3\nByron\tByron\t3\nYo Soy Bea\tYo-Soy-Bea\t3\nTrue Justice\tTrue-Justice\t3\nFlikken Maastricht\tFlikken-Maastricht\t3\nSix Flying Dragons\tSix-Flying-Dragons\t3\nHyde, Jekyll, and I\tHyde-Jekyll-and-I\t3\nDoogie Kamealoha, M.D.\tDoogie-Kamealoha-M-D\t3\nSin City\tSin-City\t3\nTask\tTask\t3\nGallant Men\tGallant-Men\t3\nMaster\tMaster\t3\nSapne Suhane Ladakpan Ke\tSapne-Suhane-Ladakpan-Ke\t3\nPath\tPath\t3\nLincoln Heights\tLincoln-Heights\t3\nBehind Her Eyes\tBehind-Her-Eyes\t3\nDill Mill Gayye\tDill-Mill-Gayye\t3\nLa madrasta, 2005\tLa-madrasta-2005\t3\nDig\tDig\t3\nDong Yi\tDong-Yi\t3\nAmar sin límites\tAmar-sin-l%C3%ADmites\t3\nPeople of Earth\tPeople-of-Earth\t3\nDave the Barbarian\tDave-the-Barbarian\t3\nTiny Angels\tTiny-Angels\t3\nManhattan\tManhattan\t3\nAsh vs Evil Dead\tAsh-vs-Evil-Dead\t3\nTwo Pints of Lager and a Packet of...\tTwo-Pints-of-Lager-and-a-Packet-of-Crisps\t3\nMystery 101\tMystery-101\t3\n9-1-1: Nashville\t9-1-1-Nashville\t3\nMarianne\tMarianne\t3\nMy Sister Sam\tMy-Sister-Sam\t3\nSkippy\tSkippy\t3\nMystery Men\tMystery-Men\t3\nWild Kat\tWild-Kat\t3\nMortal Kombat: Conquest\tMortal-Kombat-Conquest\t3\nFound, 2023\tFound-2023\t3\nWMAC Masters\tWMAC-Masters\t3\nFriends with Better Lives\tFriends-with-Better-Lives\t3\nMurder Rooms\tMurder-Rooms\t3\nSee Dad Run\tSee-Dad-Run\t3\nFlower of Evil\tFlower-of-Evil\t3\nRaising Dion\tRaising-Dion\t3\nWorst Year of My Life, Again\tWorst-Year-of-My-Life-Again\t3\nSecret Love\tSecret-Love\t3\nHoly Pearl\tHoly-Pearl\t3\nFreakish\tFreakish\t3\nMonstar\tMonstar\t3\nRed Road\tRed-Road\t3\nBack in the Game\tBack-in-the-Game\t2\nSwamp Thing, 1990\tSwamp-Thing-1990\t2\nMan in a Suitcase\tMan-in-a-Suitcase\t2\nStarhyke\tStarhyke\t2\nParkers\tParkers\t2\nCover-Girl\tCover-Girl\t2\nArmor Hero\tArmor-Hero\t2\nSweeney\tSweeney\t2\nCurb Your Enthusiasm\tCurb-Your-Enthusiasm\t2\nAaah Detective Agency\tAaah-Detective-Agency\t2\nTyrant\tTyrant\t2\nRepublic of Sarah\tRepublic-of-Sarah\t2\nSanjivani – A Medical Boon\tSanjivani-A-Medical-Boon\t2\nWeird Science\tWeird-Science\t2\nEverything's Gonna Be Okay\tEverything-s-Gonna-Be-Okay\t2\nMaddigan's Quest\tMaddigan-s-Quest\t2\nSpotless\tSpotless\t2\nColony\tColony\t2\nRussian Doll\tRussian-Doll\t2\nLA. Heat\tLA-Heat\t2\nPinocchio, 2014\tPinocchio-2014\t2\nKingdom, UK\tKingdom-UK\t2\nSkip*Beat!\tSkip-Beat\t2\nAddicted Heroin\tAddicted-Heroin\t2\nRookie: Feds\tRookie-Feds\t2\nTombstone Territory\tTombstone-Territory\t2\nBeyond the Break\tBeyond-the-Break\t2\nHer Private Life\tHer-Private-Life\t2\nShattered\tShattered\t2\nDepartment S/Jason King\tDepartment-S-Jason-King\t2\nHaunted\tHaunted\t2\nAkai Ito\tAkai-Ito\t2\nGroove High\tGroove-High\t2\nPrime Suspect, UK\tPrime-Suspect-UK\t2\nJungle Fish\tJungle-Fish\t2\nArang and the Magistrate\tArang-and-the-Magistrate\t2\nLove Keeps Going\tLove-Keeps-Going\t2\nMouse, 2021\tMouse-2021\t2\nGuinevere Jones\tGuinevere-Jones\t2\nMoon Embracing the Sun\tMoon-Embracing-the-Sun\t2\nLaw & Order: Division of Field Inv...\tLaw-Order-Division-of-Field-Investigation\t2\nPerfect Couples\tPerfect-Couples\t2\nBonnie and Clyde\tBonnie-and-Clyde\t2\nVirtuality\tVirtuality\t2\n37 Days\t37-Days\t2\nHuff\tHuff\t2\nBrokenwood Mysteries\tBrokenwood-Mysteries\t2\nGirlfriends' Guide to Divorce\tGirlfriends-Guide-to-Divorce\t2\nReprisal\tReprisal\t2\nRita Rocks\tRita-Rocks\t2\nThat '80s Show\tThat-80s-Show\t2\nHotel\tHotel\t2\nOur Miss Brooks\tOur-Miss-Brooks\t2\nKumkum Bhagya\tKumkum-Bhagya\t2\nSubstitute Princess\tSubstitute-Princess\t2\nUnbreakable Kimmy Schmidt\tUnbreakable-Kimmy-Schmidt\t2\nTin Star\tTin-Star\t2\nJack & Jill\tJack-Jill\t2\nHalcyon, 2017\tHalcyon-2017\t2\nDo No Harm\tDo-No-Harm\t2\nShazam!\tShazam\t2\nBeauty Boys Celebrity\tBeauty-Boys-Celebrity\t2\nRide, 2023\tRide-2023\t2\nHana Kimi, 2007\tHana-Kimi-2007\t2\nGrid\tGrid\t2\nSpace Precinct\tSpace-Precinct\t2\nBellevue\tBellevue\t2\nBirdsong, 2012\tBirdsong-2012\t2\nQuest\tQuest\t2\nDear White People\tDear-White-People\t2\nInsecure\tInsecure\t2\nNCIS: Origins\tNCIS-Origins\t2\nDracula: The Series\tDracula-The-Series\t2\nJust the Ten of Us\tJust-the-Ten-of-Us\t2\nFalcon Beach\tFalcon-Beach\t2\nMad About You\tMad-About-You\t2\nOpen Heart\tOpen-Heart\t2\nEk Hazaaron Mein Meri Behna Hai\tEk-Hazaaron-Mein-Meri-Behna-Hai\t2\nWhispers\tWhispers\t2\nRescue: HI-Surf\tRescue-HI-Surf\t2\nHancock's Half Hour\tHancock-s-Half-Hour\t2\nSchool Spirits\tSchool-Spirits\t2\nA come Andromeda\tA-come-Andromeda\t2\nCan You Hear My Heart\tCan-You-Hear-My-Heart\t2\nIn Justice\tIn-Justice\t2\nWhite Lotus\tWhite-Lotus\t2\nAnnedroids\tAnnedroids\t2\nBetween the Sheets\tBetween-the-Sheets\t2\nCI5: The New Professionals\tCI5-The-New-Professionals\t2\nWalker: Independence\tWalker-Independence\t2\nMatroesjka's\tMatroesjka-s\t2\nLos Luchadores\tLos-Luchadores\t2\nDelicious Academy, 2007\tDelicious-Academy-2007\t2\nDash & Lily\tDash-Lily\t2\nDr. Odyssey\tDr-Odyssey\t2\nEarth Star Voyager\tEarth-Star-Voyager\t2\nPlayboy Club\tPlayboy-Club\t2\nStuck in the Suburbs\tStuck-in-the-Suburbs\t2\nX-Bomber/Star Fleet\tX-Bomber-Star-Fleet\t2\nJourney of Flower\tJourney-of-Flower\t2\nLost Room\tLost-Room\t2\nI'm Alan Partridge\tI-m-Alan-Partridge\t2\nA Young Doctor's Notebook\tA-Young-Doctor-s-Notebook\t2\nEverything Sucks\tEverything-Sucks\t2\nOutcast\tOutcast\t2\nSweet Dreams\tSweet-Dreams\t2\nUnhappily Ever After\tUnhappily-Ever-After\t2\nDark Skies\tDark-Skies\t2\nGood Cop\tGood-Cop\t2\nMiracle Workers\tMiracle-Workers\t2\nSlasher\tSlasher\t2\nRook\tRook\t2\nMaggie\tMaggie\t2\nQueer as Folk, UK\tQueer-as-Folk-UK\t2\nPixelface\tPixelface\t2\nBloodline\tBloodline\t2\nSeverance\tSeverance\t2\nSanta Barbara\tSanta-Barbara\t2\nKitani Mohabbat Hai\tKitani-Mohabbat-Hai\t2\nSadie J\tSadie-J\t2\nJohnny and the Sprites\tJohnny-and-the-Sprites\t2\nSmuggler\tSmuggler\t2\nConnected\tConnected\t2\nYou Rang, M'Lord?\tYou-Rang-M-Lord\t2\nPhilly\tPhilly\t2\nLine of Fire\tLine-of-Fire\t2\nMy Parents are Aliens\tMy-Parents-are-Aliens\t2\nHigh Kick\tHigh-Kick\t2\nUncanny Counter\tUncanny-Counter\t2\nSS-GB\tSS-GB\t2\nLa Brea\tLa-Brea\t2\nCracked\tCracked\t2\nJupiter's Legacy\tJupiter-s-Legacy\t2\nLife is Wild\tLife-is-Wild\t2\nLightning Point\tLightning-Point\t2\nNichols\tNichols\t2\nBIMA Satria Garuda\tBIMA-Satria-Garuda\t2\nPaper Chase\tPaper-Chase\t2\nSamurai High School, 2009\tSamurai-High-School-2009\t2\nOther Kingdom\tOther-Kingdom\t2\nÕnne 13\t%C3%95nne-13\t2\nTokyo Ghost Trip\tTokyo-Ghost-Trip\t2\nHPI Haut Potentiel Intellectuel\tHPI-Haut-Potentiel-Intellectuel\t2\nO Clone\tO-Clone\t2\nHow to Make a Perfect Prince\tHow-to-Make-a-Perfect-Prince\t2\nRoadies\tRoadies\t2\nSpenser: For Hire\tSpenser-For-Hire\t2\nAim High\tAim-High\t2\nBoys Before Friends\tBoys-Before-Friends\t2\nLos Misterios de Laura\tLos-Misterios-de-Laura\t2\nMarried Single Other\tMarried-Single-Other\t2\nShoebox Zoo\tShoebox-Zoo\t2\nSave Me\tSave-Me\t2\nWhy Why Love\tWhy-Why-Love\t2\nDarcy's Wild Life\tDarcy-s-Wild-Life\t2\nCops LAC\tCops-LAC\t2\nIkemen desune\tIkemen-desune\t2\nBrothers García\tBrothers-Garc%C3%ADa\t2\nBhabi Ji Ghar Par Hai\tBhabi-Ji-Ghar-Par-Hai\t2\nI Miss You\tI-Miss-You\t2\nI Can Hear Your Voice\tI-Can-Hear-Your-Voice\t2\nNicolas Le Floch\tNicolas-Le-Floch\t2\nLeague, 2009\tLeague-2009\t2\nJudge Is a Woman\tJudge-Is-a-Woman\t2\nBooth at the End\tBooth-at-the-End\t2\nUn village français\tUn-village-fran%C3%A7ais\t2\n3 Will Be Free\t3-Will-Be-Free\t2\nArk\tArk\t2\nHack\tHack\t2\nCarga Pesada\tCarga-Pesada\t2\nReturned\tReturned\t2\nRange Rider\tRange-Rider\t2\nDefenders, 2010\tDefenders-2010\t2\nNorth of North\tNorth-of-North\t2\nSneaky Pete\tSneaky-Pete\t2\nMysteries of Laura\tMysteries-of-Laura\t2\nTaxi Brooklyn\tTaxi-Brooklyn\t2\nGirls on Top\tGirls-on-Top\t2\nTujhse Hai Raabta\tTujhse-Hai-Raabta\t2\nNevers\tNevers\t2\nPrincess Sarah, 2007\tPrincess-Sarah-2007\t2\nChicken Girls\tChicken-Girls\t2\nIt's About Time\tIt-s-About-Time\t2\nCracker\tCracker\t2\nUndeclared\tUndeclared\t2\nMop Girl\tMop-Girl\t2\nFiery Priest\tFiery-Priest\t2\nFated to Love You\tFated-to-Love-You\t2\nThrough the Darkness\tThrough-the-Darkness\t2\nSiblings\tSiblings\t2\nK.O. 3an Guo\tK-O-3an-Guo\t2\nBeaver Falls\tBeaver-Falls\t2\nHow I Met Your Father\tHow-I-Met-Your-Father\t2\nWeb Therapy\tWeb-Therapy\t2\nMaid Marian and Her Merry Men\tMaid-Marian-and-Her-Merry-Men\t2\nKitchen Confidential\tKitchen-Confidential\t2\nShe-Hulk: Attorney at Law\tShe-Hulk-Attorney-at-Law\t2\nTrophy Wife\tTrophy-Wife\t2\nDorm Life\tDorm-Life\t2\nWhile You Were Sleeping, 2024\tWhile-You-Were-Sleeping-2024\t2\nMissing, 2012\tMissing-2012\t2\nVice\tVice\t2\nFeud\tFeud\t2\nCriminal: UK\tCriminal-UK\t2\nC.I.D.: Special Bureau\tC-I-D-Special-Bureau\t2\nLa Fea más Bella\tLa-Fea-m%C3%A1s-Bella\t2\nGirl From Nowhere\tGirl-From-Nowhere\t2\nChildren of the Stones\tChildren-of-the-Stones\t2\nCarol's Second Act\tCarol-s-Second-Act\t2\nCharlie Jade\tCharlie-Jade\t2\nGloomy Salad Days\tGloomy-Salad-Days\t2\nHand of God\tHand-of-God\t1\nOobi\tOobi\t1\nGakko ja Oshierarenai!\tGakko-ja-Oshierarenai\t1\nBrzydUla\tBrzydUla\t1\nZ Cars\tZ-Cars\t1\nLupin\tLupin\t1\nAnother Life\tAnother-Life\t1\nBusted\tBusted\t1\nHunger\tHunger\t1\nCorrelli\tCorrelli\t1\nNo Such Thing As Nice Guys\tNo-Such-Thing-As-Nice-Guys\t1\nUpper Hand\tUpper-Hand\t1\nWuthering Heights\tWuthering-Heights\t1\nFashion House\tFashion-House\t1\nExtended Family\tExtended-Family\t1\nWild Cards, 2024\tWild-Cards-2024\t1\nWhat About Brian\tWhat-About-Brian\t1\nLaw School\tLaw-School\t1\nCrow: Stairway to Heaven\tCrow-Stairway-to-Heaven\t1\nMarco Polo, 2014\tMarco-Polo-2014\t1\nCover Me\tCover-Me\t1\nBotineras\tBotineras\t1\nPramface\tPramface\t1\nCSI: Vegas\tCSI-Vegas\t1\nProven Innocent\tProven-Innocent\t1\nIn from the Cold\tIn-from-the-Cold\t1\nStreet\tStreet\t1\nTekWar\tTekWar\t1\nMy Girl, 2008\tMy-Girl-2008\t1\nTime of Our Lives\tTime-of-Our-Lives\t1\nUntamed, 2025\tUntamed-2025\t1\nEagle\tEagle\t1\nPornographer\tPornographer\t1\nEclipse, 2022\tEclipse-2022\t1\nCult\tCult\t1\nPennyworth\tPennyworth\t1\nComing of Age, 2007\tComing-of-Age-2007\t1\nAllegiance\tAllegiance\t1\nSunshine Angel\tSunshine-Angel\t1\nMcCloud\tMcCloud\t1\nSmart Guy\tSmart-Guy\t1\nOrgulho e Paixão\tOrgulho-e-Paix%C3%A3o\t1\nMr & Mrs Murder\tMr-Mrs-Murder\t1\nPinks\tPinks\t1\nHouse of Lies\tHouse-of-Lies\t1\nBookish\tBookish\t1\nDeath Train\tDeath-Train\t1\nBaxter\tBaxter\t1\nSilversun\tSilversun\t1\nWarmachine\tWarmachine\t1\nHelp! I'm a Teenage Outlaw\tHelp-I-m-a-Teenage-Outlaw\t1\nLet's Watch the Meteor Shower\tLet-s-Watch-the-Meteor-Shower\t1\nPromised Land\tPromised-Land\t1\nWish Me Luck\tWish-Me-Luck\t1\nLabyrinth\tLabyrinth\t1\nWhitstable Pearl\tWhitstable-Pearl\t1\nBlood & Oil\tBlood-Oil\t1\nNasaan Ka Maruja?\tNasaan-Ka-Maruja\t1\nLucky Jim\tLucky-Jim\t1\nBig Four\tBig-Four\t1\nLast Man on Earth, 2015\tLast-Man-on-Earth-2015\t1\nWorking Class\tWorking-Class\t1\nJillaroo\tJillaroo\t1\nBeowulf: Return to the Shieldlands\tBeowulf-Return-to-the-Shieldlands\t1\nHow to Be Indie\tHow-to-Be-Indie\t1\nMind Games\tMind-Games\t1\nTenko\tTenko\t1\nDolly Parton's Heartstrings\tDolly-Parton-s-Heartstrings\t1\nVampire Academy, 2022\tVampire-Academy-2022\t1\nDoctor Doctor\tDoctor-Doctor\t1\nFades\tFades\t1\nYemin\tYemin\t1\nFamily Biz\tFamily-Biz\t1\nMi pecado\tMi-pecado\t1\nEight Is Enough\tEight-Is-Enough\t1\nGimme a Break!\tGimme-a-Break\t1\nStage Beauty\tStage-Beauty\t1\nWill Trent\tWill-Trent\t1\nSerpent Queen\tSerpent-Queen\t1\nHotellet\tHotellet\t1\nRiot Women\tRiot-Women\t1\nVagabond, 2019\tVagabond-2019\t1\nRookie Cops\tRookie-Cops\t1\nDr. Nice\tDr-Nice\t1\nTokyo Juliet\tTokyo-Juliet\t1\nZoobilee Zoo\tZoobilee-Zoo\t1\nSailor Suit and Machine Gun\tSailor-Suit-and-Machine-Gun\t1\nBureau of Magical Things\tBureau-of-Magical-Things\t1\nVikings: Valhalla\tVikings-Valhalla\t1\nSpa\tSpa\t1\nLocked Up\tLocked-Up\t1\nSuddenly Susan\tSuddenly-Susan\t1\nJohn from Cincinnati\tJohn-from-Cincinnati\t1\nLandman\tLandman\t1\nQuart\tQuart\t1\nLA Ink\tLA-Ink\t1\nRubicon\tRubicon\t1\nWonderland\tWonderland\t1\nFrom Here on OUT\tFrom-Here-on-OUT\t1\nHappy's Place\tHappy-s-Place\t1\nRosemary & Thyme\tRosemary-Thyme\t1\nLaw & Order: Los Angeles\tLaw-Order-Los-Angeles\t1\nEl Cid\tEl-Cid\t1\nGrinder\tGrinder\t1\nAJ and the Queen\tAJ-and-the-Queen\t1\nNaomi\tNaomi\t1\nAijou Ippon\tAijou-Ippon\t1\nLegend of the Blue Sea\tLegend-of-the-Blue-Sea\t1\nHouse of Payne\tHouse-of-Payne\t1\nBronco\tBronco\t1\nTaiga Drama\tTaiga-Drama\t1\nPaper\tPaper\t1\nLou Grant\tLou-Grant\t1\nTriangle\tTriangle\t1\nSistas/Zatima\tSistas-Zatima\t1\nTestaments\tTestaments\t1\nAttila\tAttila\t1\nInspectors\tInspectors\t1\nTomorrow Is Ours\tTomorrow-Is-Ours\t1\nPepper Chocolate\tPepper-Chocolate\t1\nPromise of Migratory Birds\tPromise-of-Migratory-Birds\t1\nBefore We Die\tBefore-We-Die\t1\nSugo\tSugo\t1\nBurden of Truth\tBurden-of-Truth\t1\nMartin\tMartin\t1\nUma Rosa Com Amor, 2010\tUma-Rosa-Com-Amor-2010\t1\nMom at Sixteen\tMom-at-Sixteen\t1\nThose About to Die\tThose-About-to-Die\t1\nBrookside\tBrookside\t1\nReef Doctors\tReef-Doctors\t1\nLook and Read\tLook-and-Read\t1\nLes yeux bleus\tLes-yeux-bleus\t1\nAlien Dawn\tAlien-Dawn\t1\nTo The Lake\tTo-The-Lake\t1\nDeep\tDeep\t1\nLove Shuffle\tLove-Shuffle\t1\nChinese Paladin 5\tChinese-Paladin-5\t1\nKidsongs\tKidsongs\t1\nDerrick\tDerrick\t1\nTrust Me\tTrust-Me\t1\nMann Kee Awaaz Pratigya\tMann-Kee-Awaaz-Pratigya\t1\nMy Little Princess\tMy-Little-Princess\t1\nOctober Faction\tOctober-Faction\t1\nAstronaut Wives Club\tAstronaut-Wives-Club\t1\nHell Is Other People\tHell-Is-Other-People\t1\nBirth of a Rich Man\tBirth-of-a-Rich-Man\t1\nSiska\tSiska\t1\nHammer Session!\tHammer-Session\t1\nClipped\tClipped\t1\nLion Pride\tLion-Pride\t1\nCity Hall\tCity-Hall\t1\nThree Lives, Three Worlds, Ten Mil...\tThree-Lives-Three-Worlds-Ten-Miles-of-Peach-Blossoms\t1\nV no Arashi\tV-no-Arashi\t1\nJoséphine, ange gardien\tJos%C3%A9phine-ange-gardien\t1\nGuyane\tGuyane\t1\nAdventures of Spin and Marty\tAdventures-of-Spin-and-Marty\t1\nSean Saves The World\tSean-Saves-The-World\t1\nManhunt, 1969\tManhunt-1969\t1\nTime Traveler's Wife\tTime-Traveler-s-Wife\t1\nAndra Avenyn\tAndra-Avenyn\t1\nMozu\tMozu\t1\nMaria Clara at Ibarra\tMaria-Clara-at-Ibarra\t1\nBanacek\tBanacek\t1\nPearson\tPearson\t1\nParadise Cafe\tParadise-Cafe\t1\nMobLand\tMobLand\t1\nCómplices Al Rescate\tC%C3%B3mplices-Al-Rescate\t1\nArctic Air\tArctic-Air\t1\nMr. Brain\tMr-Brain\t1\nBlack Saddle\tBlack-Saddle\t1\nRighteous Gemstones\tRighteous-Gemstones\t1\nNightMan\tNightMan\t1\nCrumbs\tCrumbs\t1\nBig Leap\tBig-Leap\t1\nMick\tMick\t1\nBosch\tBosch\t1\nSecret Agent Man\tSecret-Agent-Man\t1\nYoung Indiana Jones Chronicles\tYoung-Indiana-Jones-Chronicles\t1\nScreen Savers\tScreen-Savers\t1\nGil Mayo Mysteries\tGil-Mayo-Mysteries\t1\nLast Prince\tLast-Prince\t1\nStairway to Heaven, 2003\tStairway-to-Heaven-2003\t1\nInto the Night\tInto-the-Night\t1\nCentury City\tCentury-City\t1\nThat's Life, 2000\tThat-s-Life-2000\t1\nPretty Freekin Scary\tPretty-Freekin-Scary\t1\nIkebukuro West Gate Park, 2000\tIkebukuro-West-Gate-Park-2000\t1\nWindfall\tWindfall\t1\nImpastor\tImpastor\t1\nSex Lives of College Girls\tSex-Lives-of-College-Girls\t1\nOmega Factor\tOmega-Factor\t1\nUta no Oniisan\tUta-no-Oniisan\t1\nHidden\tHidden\t1\nYoung James Herriot\tYoung-James-Herriot\t1\nFamily Reunion\tFamily-Reunion\t1\nOut of the Blue\tOut-of-the-Blue\t1\nDave's World\tDave-s-World\t1\nNazotoki wa Dinner no Ato de\tNazotoki-wa-Dinner-no-Ato-de\t1\nGye Baek\tGye-Baek\t1\nSaraswatichandra\tSaraswatichandra\t1\nJapanese The Japanese Don't Know\tJapanese-The-Japanese-Don-t-Know\t1\nFrequency\tFrequency\t1\nCampion\tCampion\t1\nChained by Her Love\tChained-by-Her-Love\t1\nDeadly Games\tDeadly-Games\t1\nYancy Derringer\tYancy-Derringer\t1\nGreetings from Home\tGreetings-from-Home\t1\nOn The Way To The Airport\tOn-The-Way-To-The-Airport\t1\nCoach\tCoach\t1\nGemini Division\tGemini-Division\t1\nLittle Mosque On The Prairie\tLittle-Mosque-On-The-Prairie\t1\nReckless, 2014\tReckless-2014\t1\nLa madrasta, 1981\tLa-madrasta-1981\t1\nPET Squad Files\tPET-Squad-Files\t1\nDaisy Jones & the Six\tDaisy-Jones-the-Six\t1\nTrick, 2000\tTrick-2000\t1\nCluster Agency\tCluster-Agency\t1\nEyes\tEyes\t1\nYoung Badlands\tYoung-Badlands\t1\nDeadwind\tDeadwind\t1\nNo Heroics\tNo-Heroics\t1\nBetryal\tBetryal\t1\nAscension\tAscension\t1\nDae Jang Geum\tDae-Jang-Geum\t1\nIvanhoe\tIvanhoe\t1\nSecret Lives\tSecret-Lives\t1\nPresident's Man\tPresident-s-Man\t1\nSons of Tucson\tSons-of-Tucson\t1\nLife Begins\tLife-Begins\t1\nMy Country: The New Age\tMy-Country-The-New-Age\t1\nRice Family\tRice-Family\t1\nLetter\tLetter\t1\nFoundation, 2021\tFoundation-2021\t1\nGrazilda\tGrazilda\t1\nHouse of Eliott\tHouse-of-Eliott\t1\nSabel\tSabel\t1\nA Vida da Gente\tA-Vida-da-Gente\t1\nState Within\tState-Within\t1\nPrime Minister and I\tPrime-Minister-and-I\t1\nCarla Cametti PD\tCarla-Cametti-PD\t1\nCold Squad\tCold-Squad\t1\nHard Times of RJ Berger\tHard-Times-of-RJ-Berger\t1\nCherry Blossoms After Winter\tCherry-Blossoms-After-Winter\t1\n1600 Penn\t1600-Penn\t1\nLa Pecera de Eva\tLa-Pecera-de-Eva\t1\nEast Los High\tEast-Los-High\t1\nAliens in America\tAliens-in-America\t1\nMcHale's Navy\tMcHale-s-Navy\t1\nStreet Hawk\tStreet-Hawk\t1\nMr. Belvedere\tMr-Belvedere\t1\nSpooks: Code 9\tSpooks-Code-9\t1\nMiss Match\tMiss-Match\t1\nNarrow Road to the Deep North\tNarrow-Road-to-the-Deep-North\t1\nRogue Heroes\tRogue-Heroes\t1\nOpposite Sex\tOpposite-Sex\t1\nNight Stalker\tNight-Stalker\t1\nWives and Daughters\tWives-and-Daughters\t1\nReboot, 2022\tReboot-2022\t1\nTell Me What You Saw\tTell-Me-What-You-Saw\t1\nPowers That Be, 1992\tPowers-That-Be-1992\t1\nWPC 56\tWPC-56\t1\n4 gegen Z\t4-gegen-Z\t1\nNorth and South, 1985\tNorth-and-South-1985\t1\nTrigger\tTrigger\t1\nWar at Home\tWar-at-Home\t1\nProject R.E.D. series\tProject-R-E-D-series\t1\nVeronica's Closet\tVeronica-s-Closet\t1\nDamo\tDamo\t1\nMen with Swords\tMen-with-Swords\t1\nUnderbelly, 2008\tUnderbelly-2008\t1\nKaya\tKaya\t1\nNew Loretta Young Show\tNew-Loretta-Young-Show\t1\nBuzzer Beat\tBuzzer-Beat\t1\nCapri\tCapri\t1\nFi\tFi\t1\nJulie e os Fantasmas\tJulie-e-os-Fantasmas\t1\nMy Mother and Other Strangers\tMy-Mother-and-Other-Strangers\t1\nLovers in Paris, 2009\tLovers-in-Paris-2009\t1\nSeeking Love\tSeeking-Love\t1\nGood Boy\tGood-Boy\t1\nLake\tLake\t1\nConfession\tConfession\t1\nIsis\tIsis\t1\n35 sai no Koukousei\t35-sai-no-Koukousei\t1\nFireball XL5\tFireball-XL5\t1\nWrecked\tWrecked\t1\nRock & Chips\tRock-Chips\t1\nStrangers with Candy\tStrangers-with-Candy\t1\nLife and Times of Grizzly Adams\tLife-and-Times-of-Grizzly-Adams\t1\nPhenom\tPhenom\t1\nBecause This Is My First Life\tBecause-This-Is-My-First-Life\t1\nSecond Chance\tSecond-Chance\t1\nRichie Rich\tRichie-Rich\t1\nGarth Marenghi's Darkplace\tGarth-Marenghi-s-Darkplace\t1\nGood Girls Revolt\tGood-Girls-Revolt\t1\nMeet the Browns\tMeet-the-Browns\t1\nFather, I'll Take Care of You\tFather-I-ll-Take-Care-of-You\t1",
};
// SNAPSHOT:END
// Fandom search results shown in the picker.
const MATCH_LIMIT = 60;
// Ranked fandoms shown when nothing is searched, like the official app's list.
const TOP_LIMIT = 300;

/** A fandom of a section's list: name, archive path (e.g. book/Harry-Potter), story count. */
type FandomEntry = { n: string; p: string; c: number };

/** Lowercase words without punctuation, so "Percy Jackson & the Olympians" matches "percy jackson and". */
const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** How well a fandom name matches a search, 0 for no match. */
const matchScore = (query: string, name: string): number => {
  const q = normalize(query);
  const n = normalize(name);
  if (!q) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  const words = n.split(' ');
  if (words.some(word => word.startsWith(q))) return 60;
  // Initials: "mlp" finds My Little Pony.
  if (
    !q.includes(' ') &&
    q.length > 1 &&
    words
      .map(w => w[0])
      .join('')
      .startsWith(q)
  )
    return 50;
  // Every typed word starts a word of the name: "harry pot" or "potter harry".
  if (q.split(' ').every(part => words.some(word => word.startsWith(part))))
    return 45;
  if (n.includes(q)) return 40;
  if (n.replace(/ /g, '').includes(q.replace(/ /g, ''))) return 30;
  return 0;
};

const storyCount = (text: string): number => {
  const match = text.match(/([\d.,]+)\s*([KM]?)/);
  if (!match) return 0;
  const value = parseFloat(match[1].replace(/,/g, ''));
  return Math.round(
    value * (match[2] === 'M' ? 1e6 : match[2] === 'K' ? 1e3 : 1),
  );
};

/** Character and world choices of an archive's filter form, as [name, id]. */
type FilterPickerData = {
  characters: [string, string][];
  worlds: [string, string][];
  secondWorlds: [string, string][];
};

/** The bundled fandoms of a section, most popular first. */
const snapshotEntries = (section: string, limit = Infinity): FandomEntry[] => {
  const entries: FandomEntry[] = [];
  for (const line of (SNAPSHOT[section] || '').split('\n')) {
    if (entries.length >= limit) break;
    if (!line) continue;
    const [n, slug, count] = line.split('\t');
    entries.push({ n, p: `${section}/${slug}`, c: Number(count) });
  }
  return entries;
};

/** 852000 -> "852K", 1200000 -> "1.2M". */
const formatCount = (count: number): string =>
  count >= 1e6
    ? `${+(count / 1e6).toFixed(1)}M`
    : count >= 1e3
      ? `${+(count / 1e3).toFixed(count < 1e4 ? 1 : 0)}K`
      : `${count}`;

/** The biggest fandoms of all sections, for the picker before anything is loaded. */
const topFandomOptions = () =>
  SECTIONS.flatMap(([section]) => snapshotEntries(section, TOP_LIMIT))
    .sort((x, y) => y.c - x.c)
    .slice(0, TOP_LIMIT)
    .map(entry => ({
      label: `${entry.n} (${SECTION_LABELS[entry.p.split('/')[0]]}) · ${formatCount(entry.c)}`,
      value: entry.p,
    }));

type FetchViaWebview = (
  url: string,
  options?: { waitForSelector?: string; timeoutMs?: number; settleMs?: number },
) => Promise<{ ok: boolean; html: string }>;

/** Fields of the gray metadata line under a story ("Rated: T - English - ... - Words: 1,234 - ..."). */
type StoryMeta = {
  fandom?: string;
  rating?: string;
  language?: string;
  genres: string[];
  fields: Record<string, string>;
  complete: boolean;
};

class FanFictionNetPlugin implements Plugin.PluginBase {
  id = 'fanfictionnet';
  name = 'FanFiction.Net';
  icon = 'src/en/fanfictionnet/icon.png';
  site = 'https://www.fanfiction.net';
  version = '1.13.0';
  supportsSearchFilters = true;
  supportsAuthorSearch = true;
  imageRequestInit: Plugin.ImageRequestInit = {
    headers: {
      'Referer': 'https://www.fanfiction.net/',
      'User-Agent': DESKTOP_USER_AGENT,
    },
  };

  filters = {
    list: {
      type: FilterTypes.Picker,
      label: 'List',
      value: 'archive',
      options: [
        { label: 'Archive', value: 'archive' },
        { label: 'My favorites', value: 'favorites' },
        { label: 'My follows', value: 'follows' },
      ],
    },
    section: {
      type: FilterTypes.Picker,
      label: 'Section',
      value: 'all',
      options: [
        { label: 'All sections', value: 'all' },
        ...SECTIONS.map(([value, label]) => ({ label, value })),
      ],
    },
    findFandom: {
      type: FilterTypes.TextInput,
      label: 'Find fandom (any part of the name, or paste a link)',
      value: '',
    },
    fandom: {
      type: FilterTypes.Picker,
      label: 'Fandom (refreshes after Filter)',
      value: '',
      // Like the official app: the biggest fandoms of all sections, by story count.
      options: [ALL_FANDOMS_OPTION, ...topFandomOptions()],
    },
    searchMatch: {
      type: FilterTypes.Picker,
      label: 'Search in (Search only)',
      value: 'any',
      options: [
        { label: 'Title & summary', value: 'any' },
        { label: 'Title only', value: 'title' },
        { label: 'Summary only', value: 'summary' },
        { label: 'Writer name', value: 'writer' },
      ],
    },
    crossover: {
      type: FilterTypes.Picker,
      label: 'Crossovers',
      value: 'none',
      options: [
        { label: 'No crossovers', value: 'none' },
        { label: 'Crossovers with any fandom', value: 'any' },
        { label: 'Crossovers with the fandom below', value: 'with' },
      ],
    },
    findCrossover: {
      type: FilterTypes.TextInput,
      label: 'Find crossover fandom',
      value: '',
    },
    crossoverFandom: {
      type: FilterTypes.Picker,
      label: 'Crossover fandom (refreshes after Filter)',
      value: '',
      options: [{ label: 'Type a name above first', value: '' }],
    },
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort by',
      value: '0',
      options: [
        { label: 'Default (Relevance / Update date)', value: '0' },
        { label: 'Update date', value: '1' },
        { label: 'Publish date', value: '2' },
        { label: 'Reviews', value: '3' },
        { label: 'Favorites', value: '4' },
        { label: 'Follows', value: '5' },
      ],
    },
    timeRange: {
      type: FilterTypes.Picker,
      label: 'Time range',
      value: '0',
      options: [
        { label: 'All', value: '0' },
        { label: 'Updated within 24 hours', value: '1' },
        { label: 'Updated within 1 week', value: '2' },
        { label: 'Updated within 1 month', value: '3' },
        { label: 'Updated within 6 months', value: '4' },
        { label: 'Updated within 1 year', value: '5' },
        { label: 'Published within 24 hours', value: '11' },
        { label: 'Published within 1 week', value: '12' },
        { label: 'Published within 1 month', value: '13' },
        { label: 'Published within 6 months', value: '14' },
        { label: 'Published within 1 year', value: '15' },
      ],
    },
    genre1: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '0',
      options: [{ label: 'All', value: '0' }, ...GENRE_OPTIONS],
    },
    genre2: {
      type: FilterTypes.Picker,
      label: 'Second genre',
      value: '0',
      options: [{ label: 'All', value: '0' }, ...GENRE_OPTIONS],
    },
    excludeGenre: {
      type: FilterTypes.Picker,
      label: 'Exclude genre',
      value: '0',
      options: [{ label: 'None', value: '0' }, ...GENRE_OPTIONS],
    },
    rating: {
      type: FilterTypes.Picker,
      label: 'Rating',
      value: '10',
      options: [
        { label: 'All', value: '10' },
        { label: 'K to T', value: '103' },
        { label: 'K to K+', value: '102' },
        { label: 'K', value: '1' },
        { label: 'K+', value: '2' },
        { label: 'T', value: '3' },
        { label: 'M', value: '4' },
      ],
    },
    language: {
      type: FilterTypes.Picker,
      label: 'Language',
      value: '0',
      options: [{ label: 'All', value: '0' }, ...LANGUAGE_OPTIONS],
    },
    length: {
      type: FilterTypes.Picker,
      label: 'Length',
      value: '0',
      options: [
        { label: 'All', value: '0' },
        { label: 'Under 1K words', value: '11' },
        { label: 'Under 5K words', value: '51' },
        { label: 'Over 1K words', value: '1' },
        { label: 'Over 5K words', value: '5' },
        { label: 'Over 10K words', value: '10' },
        { label: 'Over 20K words', value: '20' },
        { label: 'Over 40K words', value: '40' },
        { label: 'Over 60K words', value: '60' },
        { label: 'Over 100K words', value: '100' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '0',
      options: [
        { label: 'All', value: '0' },
        { label: 'In progress', value: '1' },
        { label: 'Complete', value: '2' },
      ],
    },
    character1: {
      type: FilterTypes.Picker,
      label: 'Character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    character2: {
      type: FilterTypes.Picker,
      label: 'Character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    character3: {
      type: FilterTypes.Picker,
      label: 'Character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    character4: {
      type: FilterTypes.Picker,
      label: 'Character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    pairing: {
      type: FilterTypes.Switch,
      label: 'Characters must be a pairing',
      value: false,
    },
    excludeCharacter1: {
      type: FilterTypes.Picker,
      label: 'Exclude character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    excludeCharacter2: {
      type: FilterTypes.Picker,
      label: 'Exclude character',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    world1: {
      type: FilterTypes.Picker,
      label: 'World',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    world2: {
      type: FilterTypes.Picker,
      label: 'Second world (crossovers)',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
    excludeWorld: {
      type: FilterTypes.Picker,
      label: 'Exclude world',
      value: '',
      options: [{ label: 'Any', value: '' }],
    },
  } satisfies Filters;

  private readonly pageQueue: PageRequest[] = [];
  private readonly inFlightPages = new Map<
    string,
    { readonly ticket: PageTicket; readonly promise: Promise<string> }
  >();
  private drainingPages = false;
  private lastRequestStart = 0;
  private readonly requestStats = {
    requests: 0,
    coalesced: 0,
    cacheHits: 0,
    staleHits: 0,
    challenges: 0,
    throttled: 0,
  };

  getRequestDiagnostics() {
    return { ...this.requestStats };
  }

  private readPauseRecord(): PauseRecord | undefined {
    const record = storage.get<PauseRecord>(SOURCE_PAUSE_KEY);
    if (
      !record ||
      typeof record.retryAt !== 'number' ||
      !Number.isFinite(record.retryAt)
    )
      return;
    return record;
  }

  private readPause(): SourceUpdatePaused | undefined {
    const record = this.readPauseRecord();
    if (!record || record.retryAt <= Date.now()) return;
    return new SourceUpdatePaused(record.message, this.id, record.retryAt);
  }

  private pauseNotifiedUntil = 0;
  private batchPauseActive = false;

  private clearPause() {
    storage.delete(SOURCE_PAUSE_KEY);
    this.pauseNotifiedUntil = 0;
    this.batchPauseActive = false;
  }

  private isSourceUpdatePaused(error: unknown): error is SourceUpdatePaused {
    return error instanceof Error && error.name === 'SourceUpdatePaused';
  }

  private handleBackgroundPause(
    pause: SourceUpdatePaused,
    storyPath: string,
    baseline?: NovelBaseline,
    fallbackName?: string,
  ): Plugin.SourceNovel {
    this.batchPauseActive = true;
    const now = Date.now();
    if (now >= this.pauseNotifiedUntil) {
      this.pauseNotifiedUntil = Math.max(pause.retryAt, now + MIN_PAUSE_MS);
      throw pause;
    }
    this.requestStats.cacheHits += 1;
    return (
      baseline?.novel ?? {
        path: storyPath,
        name: fallbackName ?? '',
        chapters: [],
      }
    );
  }

  onSourceWebViewVerified() {
    const record = this.readPauseRecord();
    if (record?.needsVerification) this.clearPause();
  }

  private pauseRequests(
    message: string,
    retryAfter: string | null | undefined,
    needsVerification = false,
  ): never {
    const existing = this.readPauseRecord();
    const strikes = (existing?.strikes ?? 0) + 1;
    const seconds = Number(retryAfter);
    const date = retryAfter ? Date.parse(retryAfter) : NaN;
    const now = Date.now();
    const parsedDelay =
      seconds > 0 && Number.isFinite(seconds)
        ? seconds * 1000
        : Number.isFinite(date) && date > now
          ? date - now
          : undefined;
    const backoff =
      CHALLENGE_BACKOFF_MS[
        Math.min(strikes - 1, CHALLENGE_BACKOFF_MS.length - 1)
      ];
    const delay =
      parsedDelay !== undefined
        ? Math.min(MAX_PAUSE_MS, Math.max(MIN_PAUSE_MS, parsedDelay))
        : backoff;
    const retryAt = now + delay;
    storage.set<PauseRecord>(
      SOURCE_PAUSE_KEY,
      { message, retryAt, strikes, needsVerification },
      now + MAX_PAUSE_MS * 2,
    );
    throw new SourceUpdatePaused(message, this.id, retryAt);
  }

  private readStoryBudget(now: number): number[] {
    const raw = storage.get<number[]>(STORY_BUDGET_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      ts =>
        typeof ts === 'number' &&
        ts <= now &&
        now - ts < STORY_BUDGET_WINDOW_MS,
    );
  }

  private assertStoryBudget(now: number) {
    const recent = this.readStoryBudget(now);
    if (recent.length >= STORY_BUDGET_MAX) {
      const retryAt = recent[0] + STORY_BUDGET_WINDOW_MS;
      throw new SourceUpdatePaused(
        `FanFiction.Net paused after ${STORY_BUDGET_MAX} live story checks to protect your IP. Wait a few minutes before updating again.`,
        this.id,
        retryAt,
      );
    }
  }

  private recordStoryFetch(now: number) {
    const next = [...this.readStoryBudget(now), now];
    storage.set(STORY_BUDGET_KEY, next, now + STORY_BUDGET_WINDOW_MS);
  }

  private async getPage(
    url: string,
    waitForSelector: string,
    options?: {
      readonly account?: boolean;
      readonly priority?: Plugin.RequestPriority;
    },
  ): Promise<CheerioAPI> {
    const priority = options?.priority ?? 'interactive';
    const key = `${options?.account ? 'account' : 'public'}:${url}`;
    const pending = this.inFlightPages.get(key);
    if (pending) {
      if (priority === 'interactive') pending.ticket.priority = priority;
      this.requestStats.coalesced += 1;
      return loadCheerio(await pending.promise);
    }

    const ticket: PageTicket = { priority };
    const promise = new Promise<string>((resolve, reject) => {
      this.pageQueue.push({
        key,
        ticket,
        run: signal =>
          this.fetchPageHtml(
            url,
            waitForSelector,
            options?.account ?? false,
            signal,
          ),
        resolve,
        reject,
      });
    });
    this.inFlightPages.set(key, { ticket, promise });
    if (!this.drainingPages) void this.drainPages();
    return loadCheerio(await promise);
  }

  private nextPageRequest() {
    const interactive = this.pageQueue.findIndex(
      task => task.ticket.priority === 'interactive',
    );
    return interactive < 0 ? 0 : interactive;
  }

  private requestSpacing(priority: Plugin.RequestPriority): number {
    if (priority === 'interactive') return INTERACTIVE_SPACING_MS;
    return (
      BATCH_SPACING_MIN_MS + Math.floor(Math.random() * BATCH_SPACING_JITTER_MS)
    );
  }

  private async withTimeout<T>(
    run: (signal?: FetchSignal) => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    const controller =
      typeof AbortController === 'function' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('FanFiction.Net request timed out.'));
      }, timeoutMs);
    });
    const pending = run(controller?.signal);
    pending.catch(() => undefined);
    try {
      return await Promise.race([pending, timeout]);
    } finally {
      if (timer !== undefined && typeof clearTimeout === 'function')
        clearTimeout(timer);
    }
  }

  private async drainPages() {
    this.drainingPages = true;
    try {
      while (this.pageQueue.length) {
        const nextIndex = this.nextPageRequest();
        const next = this.pageQueue[nextIndex];
        const pause = this.readPause();
        if (pause) {
          this.pageQueue.splice(nextIndex, 1);
          this.inFlightPages.delete(next.key);
          next.reject(pause);
          continue;
        }
        const spacing = this.requestSpacing(next.ticket.priority);
        const wait =
          this.lastRequestStart > 0
            ? this.lastRequestStart + spacing - Date.now()
            : 0;
        if (wait > 0)
          await new Promise<void>(resolve => setTimeout(resolve, wait));
        const [task] = this.pageQueue.splice(this.nextPageRequest(), 1);
        try {
          const pendingPause = wait > 0 ? this.readPause() : undefined;
          if (pendingPause) throw pendingPause;
          this.lastRequestStart = Date.now();
          this.requestStats.requests += 1;
          task.resolve(await this.withTimeout(task.run, REQUEST_TIMEOUT_MS));
        } catch (error) {
          task.reject(error);
        } finally {
          this.inFlightPages.delete(task.key);
        }
      }
    } finally {
      this.drainingPages = false;
    }
  }

  private mobileFallbackUrl(url: string): string {
    if (url.includes('/favorites/story.php'))
      return url.replace(
        /^https?:\/\/www\.fanfiction\.net\/favorites\/story\.php/i,
        'https://m.fanfiction.net/m/f_story.php',
      );
    if (url.includes('/alert/story.php'))
      return url.replace(
        /^https?:\/\/www\.fanfiction\.net\/alert\/story\.php/i,
        'https://m.fanfiction.net/m/a_story.php',
      );
    return url;
  }

  private isChallengeResponse(
    res: Response,
    html: string,
    useWebViewSession: boolean,
  ): boolean {
    return (
      res.headers.get('cf-mitigated') === 'challenge' ||
      this.isChallenge(html) ||
      (!useWebViewSession && res.status === 403)
    );
  }

  private preferNativeAccountUntil = 0;

  private async fetchPageHtml(
    url: string,
    waitForSelector: string,
    useWebViewSession: boolean,
    signal?: FetchSignal,
  ): Promise<string> {
    let res: Response;
    let html: string;

    if (useWebViewSession && Date.now() < this.preferNativeAccountUntil) {
      const nativeInit: FetchOptions = { credentials: 'include' };
      if (signal) nativeInit.signal = signal;
      res = await fetchLib.fetchApi(this.mobileFallbackUrl(url), nativeInit);
      if (res.status === 429) {
        this.requestStats.throttled += 1;
        this.pauseRequests(
          'FanFiction.Net is limiting requests. Wait before retrying.',
          res.headers.get('Retry-After'),
        );
      }
      html = await res.text();
      if (
        !res.ok ||
        this.isChallengeResponse(res, html, useWebViewSession)
      ) {
        this.preferNativeAccountUntil = 0;
      }
    } else {
      const desktopInit: FetchOptions = {
        credentials: 'include',
        headers: { 'User-Agent': DESKTOP_USER_AGENT },
      };
      if (signal) desktopInit.signal = signal;
      res = await fetchLib.fetchApi(url, desktopInit);
      if (res.status === 429) {
        this.requestStats.throttled += 1;
        this.pauseRequests(
          'FanFiction.Net is limiting requests. Wait before retrying.',
          res.headers.get('Retry-After'),
        );
      }
      html = await res.text();

      // If desktop UA hits Cloudflare, retry once with WebView's native UA + cookies so solved cf_clearance applies.
      if (this.isChallengeResponse(res, html, useWebViewSession)) {
        const nativeInit: FetchOptions = { credentials: 'include' };
        if (signal) nativeInit.signal = signal;
        const fallbackUrl = this.mobileFallbackUrl(url);
        const fallbackRes = await fetchLib.fetchApi(fallbackUrl, nativeInit);
        if (fallbackRes.status === 429) {
          this.requestStats.throttled += 1;
          this.pauseRequests(
            'FanFiction.Net is limiting requests. Wait before retrying.',
            fallbackRes.headers.get('Retry-After'),
          );
        }
        const fallbackHtml = await fallbackRes.text();
        if (
          fallbackRes.ok &&
          !this.isChallengeResponse(fallbackRes, fallbackHtml, useWebViewSession)
        ) {
          res = fallbackRes;
          html = fallbackHtml;
          if (useWebViewSession) {
            this.preferNativeAccountUntil = Date.now() + NATIVE_ACCOUNT_PREFER_TTL_MS;
          }
        }
      }
    }

    if (this.isChallengeResponse(res, html, useWebViewSession)) {
      this.requestStats.challenges += 1;
      const message =
        'FanFiction.Net needs verification. Open it in WebView to continue.';
      const fetchViaWebview = (
        fetchLib as { fetchViaWebview?: FetchViaWebview }
      ).fetchViaWebview;
      if (typeof fetchViaWebview !== 'function')
        this.pauseRequests(message, null, true);
      try {
        const rendered = await fetchViaWebview(url, {
          waitForSelector,
          timeoutMs: 20000,
          settleMs: 300,
        });
        if (rendered?.ok && rendered.html && !this.isChallenge(rendered.html)) {
          html = rendered.html;
        } else {
          this.pauseRequests(message, null, true);
        }
      } catch (error) {
        if (!(error instanceof Error) || error.name === 'SourceUpdatePaused')
          throw error;
        this.pauseRequests(message, null, true);
      }
    } else if (
      useWebViewSession &&
      (res.status === 401 || res.status === 403)
    ) {
      throw new AccountListError(
        'Sign in to FanFiction.Net using WebView, then retry.',
      );
    } else if (res.status >= 500) {
      this.pauseRequests(
        'FanFiction.Net is temporarily unavailable. Wait before retrying.',
        res.headers.get('Retry-After'),
      );
    } else if (!res.ok) {
      throw new Error(`FanFiction.Net returned ${res.status} for ${url}`);
    }
    this.clearPause();
    return html;
  }

  // Real pages embed /cdn-cgi/challenge-platform/scripts/jsd/main.js passively, so match interstitials only.
  private isChallenge(html: string): boolean {
    return (
      /<title>\s*Just a moment/i.test(html) ||
      /Attention Required!\s*\|\s*Cloudflare/i.test(html) ||
      /Sorry, you have been blocked/i.test(html) ||
      html.includes('cf-chl-widget') ||
      html.includes('cf-error-details')
    );
  }

  /** Story id from a link such as /s/14595620/1/Something-Worth-Saving. */
  private storyId(href: string | undefined): string | undefined {
    return href?.match(/\/s\/(\d+)/)?.[1];
  }

  /** Author id from a link such as /u/42/Author-Name/. */
  private authorIdFromHref(href: string | undefined): string | undefined {
    return href?.match(/\/u\/(\d+)(?:\/|$)/)?.[1];
  }

  private cacheAuthorLink(
    authorName: string | undefined,
    authorId: string | undefined,
    storyId?: string,
  ) {
    if (!authorId || !/^\d+$/.test(authorId)) return;
    const trimmed = authorName?.trim() || '';
    const expires = Date.now() + BASELINE_TTL_MS;
    if (trimmed) {
      storage.set(`author-id:${trimmed.toLowerCase()}`, authorId, expires);
    }
    if (storyId) {
      storage.set<CachedStoryAuthor>(
        `story-author:${storyId}`,
        { id: authorId, name: trimmed },
        expires,
      );
    }
  }

  private absoluteCover(src: string | undefined, size: number): string {
    // Stories without a cover show a placeholder from /static/images/.
    if (!src || src.includes('/static/')) return defaultCover;
    const url = src.startsWith('//')
      ? 'https:' + src
      : src.startsWith('/')
        ? this.site + src
        : src;
    // Cover URLs end in /<width>/; ask for a larger size than the thumbnails use.
    return url.replace(/\/\d+\/?$/, `/${size}/`);
  }

  private parseMeta(text: string): StoryMeta {
    const meta: StoryMeta = { genres: [], fields: {}, complete: false };
    const parts = text
      .replace(/\s+/g, ' ')
      .replace('Hurt/Comfort', 'Hurt-Comfort')
      .split(/ - /)
      .map(part => part.trim())
      .filter(Boolean);

    const ratedIndex = parts.findIndex(part => /^Rated:/i.test(part));
    if (ratedIndex > 0) {
      meta.fandom = parts.slice(0, ratedIndex).join(' - ');
    }
    const metaParts = ratedIndex > 0 ? parts.slice(ratedIndex) : parts;

    for (const part of metaParts) {
      const colon = part.indexOf(':');
      if (colon > 0) {
        const key = part.slice(0, colon).trim();
        const value = part.slice(colon + 1).trim();
        if (key === 'Rated') meta.rating = value.replace(/^Fiction\s+/, '');
        else if (key === 'Status') meta.complete = value === 'Complete';
        else meta.fields[key] = value;
      } else if (part === 'Complete') {
        meta.complete = true;
      } else if (!meta.language) {
        meta.language = part;
      } else if (meta.genres.length === 0) {
        const genres = part
          .split('/')
          .map(g => g.replace('Hurt-Comfort', 'Hurt/Comfort'));
        if (genres.every(g => GENRES.includes(g))) meta.genres = genres;
      }
    }
    return meta;
  }

  /** Story list items of archive and search pages (desktop and mobile). */
  private parseList($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('div.z-list').each((_, element) => {
      const row = $(element);
      const link = row.find('a.stitle').first();
      const id = this.storyId(link.attr('href'));
      if (!id) return;
      const authorLink = row.find('a[href*="/u/"]').first();
      this.cacheAuthorLink(
        authorLink.text(),
        this.authorIdFromHref(authorLink.attr('href')),
        id,
      );
      const image = link.find('img.cimage');
      novels.push({
        name: link.text().trim() || 'Untitled',
        path: `s/${id}/`,
        cover: this.absoluteCover(
          image.attr('data-original') || image.attr('src'),
          180,
        ),
      });
    });
    if (novels.length) return novels;
    $('div.bs').each((_, element) => {
      const row = $(element);
      const link = row.find('a[href*="/s/"]').first();
      const id = this.storyId(link.attr('href'));
      if (!id) return;
      const authorLink = row.find('a[href*="/u/"]').first();
      this.cacheAuthorLink(
        authorLink.text(),
        this.authorIdFromHref(authorLink.attr('href')),
        id,
      );
      novels.push({
        name: link.text().trim() || 'Untitled',
        path: `s/${id}/`,
        cover: defaultCover,
      });
    });
    return novels;
  }

  private indexCache: Record<string, FandomEntry[]> = {};
  private indexAge: Record<string, number> = {};
  private refreshing: Record<string, boolean> = {};

  private snapshot(section: string): FandomEntry[] {
    return snapshotEntries(section);
  }

  /**
   * A section's fandoms, most popular first: the newer of the bundled snapshot and the copy
   * refreshed on the device. Never waits on the network.
   */
  private async sectionIndex(section: string): Promise<FandomEntry[]> {
    const memory = this.indexCache[section];
    if (memory) return memory;
    const stored = (await storage.get(`index:${section}`)) as
      { at: number; entries: FandomEntry[] } | undefined;
    const fresh = stored && stored.at > SNAPSHOT_DATE && stored.entries.length;
    this.indexAge[section] = fresh ? stored.at : SNAPSHOT_DATE;
    return (this.indexCache[section] = fresh
      ? stored.entries
      : this.snapshot(section));
  }

  /** Re-reads a section's fandom list from the site and keeps it on the device. */
  private async refreshSection(section: string): Promise<void> {
    this.refreshing[section] = true;
    try {
      const $ = await this.getPage(`${this.site}/${section}/`, '#list_output', {
        priority: 'background',
      });
      const html = $.html();
      const entries: FandomEntry[] = [];
      const pattern = new RegExp(
        `<a[^>]+href=['"]/(${section}/[^/'"]+)/['"][^>]*>([^<]+)</a>\\s*<span[^>]*>\\s*\\(([^)]*)\\)`,
        'g',
      );
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(html))) {
        entries.push({
          p: match[1],
          n: $('<i>').html(match[2]).text().trim(),
          c: storyCount(match[3]),
        });
      }
      // A changed page layout must not wipe out a working list.
      if (entries.length < 10) return;
      entries.sort((x, y) => y.c - x.c);
      const at = Date.now();
      await storage.set(`index:${section}`, { at, entries });
      this.indexCache[section] = entries;
      this.indexAge[section] = at;
    } catch {
      // Keep the current list; try again on a later search.
    } finally {
      this.refreshing[section] = false;
    }
  }

  /** Refreshes the oldest outdated section, one at a time, without delaying the caller. */
  private refreshInBackground(sections: string[]) {
    if (Object.values(this.refreshing).some(Boolean)) return;
    const outdated = sections
      .filter(s => Date.now() - (this.indexAge[s] || 0) > INDEX_MAX_AGE_MS)
      .sort((x, y) => (this.indexAge[x] || 0) - (this.indexAge[y] || 0));
    if (outdated.length) void this.refreshSection(outdated[0]);
  }

  private async fandomsOf(section: string): Promise<FandomEntry[]> {
    const sections =
      section === 'all' ? SECTIONS.map(([key]) => key) : [section];
    const all: FandomEntry[] = [];
    for (const key of sections) all.push(...(await this.sectionIndex(key)));
    this.refreshInBackground(sections);
    return sections.length > 1 ? all.sort((x, y) => y.c - x.c) : all;
  }

  private async cachedBrowse<T>(
    key: string,
    load: () => Promise<T>,
  ): Promise<T> {
    this.pruneExpired();
    const cacheKey = `browse:${key}`;
    const cached = await storage.get<BrowseCache<T>>(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      this.requestStats.cacheHits += 1;
      return cached.value;
    }
    try {
      const value = await load();
      const now = Date.now();
      await storage.set(
        cacheKey,
        { value, expiresAt: now + LIST_TTL_MS },
        now + STALE_BROWSE_TTL_MS,
      );
      return value;
    } catch (error) {
      if (
        !cached ||
        !(error instanceof Error) ||
        error.name !== 'SourceUpdatePaused'
      )
        throw error;
      this.requestStats.staleHits += 1;
      return cached.value;
    }
  }

  private pruned = false;

  /** Expired entries are only hidden by storage, so delete them once per app session. */
  private pruneExpired() {
    if (this.pruned) return;
    this.pruned = true;
    try {
      for (const key of storage.getAllKeys()) {
        if (
          !/^(browse|list|search|author|author-id|story-author|novel|novel-baseline|novel-delta|chapter):/.test(
            key,
          )
        )
          continue;
        const entry = storage.get(key, true) as
          { expires?: number } | undefined;
        if (!entry || (entry.expires && entry.expires < Date.now()))
          storage.delete(key);
      }
    } catch {
      // Pruning is housekeeping only.
    }
  }

  /** Keeps chapter text for 30 days, at most the last CHAPTER_CACHE_SIZE chapters. */
  private async cacheChapter(path: string, text: string) {
    const order = ((await storage.get('chapters:order')) as string[]) || [];
    const next = [...order.filter(p => p !== path), path];
    for (const old of next.splice(
      0,
      Math.max(0, next.length - CHAPTER_CACHE_SIZE),
    ))
      await storage.delete(`chapter:${old}`);
    await storage.set(`chapter:${path}`, text, Date.now() + CHAPTER_TTL_MS);
    await storage.set('chapters:order', next);
  }

  private chapterText($: CheerioAPI): string | undefined {
    const text = $('#storytext').length ? $('#storytext') : $('#storycontent');
    if (!text.length) return undefined;
    text.find('div.google-auto-placed, script').remove();
    return text.html() || undefined;
  }

  private label(entry: FandomEntry, withSection: boolean): string {
    const section = SECTION_LABELS[entry.p.split('/')[0]];
    const name = withSection && section ? `${entry.n} (${section})` : entry.n;
    return `${name} · ${formatCount(entry.c)}`;
  }

  /**
   * Resolves a fandom from a search text and a picked value, and refreshes the picker's options
   * with the matches. Returns the archive path to use.
   */
  private async resolveFandom(
    section: string,
    query: string,
    picked: string,
    picker: { options: { label: string; value: string }[] },
    emptyLabel?: string,
  ): Promise<string | undefined> {
    const pasted = query
      .replace(/^https?:\/\/[^/]+/, '')
      .replace(/^\/+|\/+$/g, '');
    if (/^[a-z]+\/[^/]+$/.test(pasted)) {
      picker.options = [{ label: pasted, value: pasted }];
      return pasted;
    }

    const fandoms = await this.fandomsOf(query ? 'all' : section);
    const matches = query
      ? fandoms
          .map(entry => ({ entry, score: matchScore(query, entry.n) }))
          .filter(m => m.score > 0)
          .sort((x, y) => y.score - x.score || y.entry.c - x.entry.c)
          .slice(0, MATCH_LIMIT)
          .map(m => m.entry)
      : emptyLabel
        ? []
        : fandoms.slice(0, TOP_LIMIT);

    const pickedEntry = fandoms.find(entry => entry.p === picked);
    const keepAllFandoms = !emptyLabel && !query && picked === '';
    const chosen =
      pickedEntry && (!query || matches.includes(pickedEntry))
        ? pickedEntry
        : keepAllFandoms && section === 'all'
          ? undefined
          : matches[0];
    const shown =
      chosen && !matches.includes(chosen) ? [chosen, ...matches] : matches;
    const withSection = Boolean(query) || section === 'all';
    const baseOptions = shown.length
      ? shown.map(entry => ({
          label: this.label(entry, withSection),
          value: entry.p,
        }))
      : [{ label: emptyLabel || `No fandom matches "${query}"`, value: '' }];
    picker.options =
      !emptyLabel && shown.length
        ? [ALL_FANDOMS_OPTION, ...baseOptions]
        : baseOptions;
    if (query && !matches.length)
      throw new Error(`No fandom matches "${query}".`);
    return chosen?.p;
  }

  /** The site's numeric id of a fandom, needed for crossover archives. Read from its archive page. */
  private async fandomId(path: string): Promise<string> {
    const stored = (await storage.get(`id:${path}`)) as string | undefined;
    if (stored) return stored;
    const $ = await this.getPage(`${this.site}/${path}/`, 'div.z-list');
    const id = $.html().match(/cid1:\s*(\d+)/)?.[1];
    if (!id) throw new Error(`Could not find the id of ${path}.`);
    await storage.set(`id:${path}`, id);
    return id;
  }

  /** The character and world choices of the archive page just loaded. */
  private filterPickerData($: CheerioAPI): FilterPickerData {
    const options = (select: string) =>
      $(`select[name=${select}] option`)
        .toArray()
        .map((option): [string, string] => [
          $(option).text().trim(),
          $(option).attr('value') || '0',
        ])
        .filter(([, id]) => id !== '0');
    return {
      characters: options('characterid1'),
      worlds: options('verseid1'),
      secondWorlds: options('verseid2'),
    };
  }

  /** Fills the character and world pickers; values carry the archive they belong to. */
  private applyFilterPickers(data: FilterPickerData, key: string) {
    const options = (list: [string, string][]) => [
      { label: 'Any', value: '' },
      ...list.map(([name, id]) => ({ label: name, value: `${key}#${id}` })),
    ];
    const characters = options(data.characters);
    for (const name of [
      'character1',
      'character2',
      'character3',
      'character4',
      'excludeCharacter1',
      'excludeCharacter2',
    ] as const) {
      this.filters[name].options = characters;
    }
    this.filters.world1.options = options(data.worlds);
    this.filters.excludeWorld.options = options(data.worlds);
    this.filters.world2.options = data.secondWorlds.length
      ? options(data.secondWorlds)
      : [{ label: 'Only for crossovers with a fandom', value: '' }];
  }

  private activeAccountId: string | undefined;
  private readonly accountPages = new Map<string, AccountPage>();
  private readonly accountPageNext = new Map<
    string,
    { readonly checkedAt: number; readonly next: boolean }
  >();
  private accountDelta: AccountDeltaState | undefined;
  private accountUnavailableUntil = 0;

  private clearAccountCache() {
    this.activeAccountId = undefined;
    this.accountPages.clear();
    this.accountPageNext.clear();
    this.accountDelta = undefined;
    storage.delete(ACCOUNT_INDEX_STORAGE_KEY);
  }

  private emptyPersistedAccountIndex(): PersistedAccountIndex {
    return {
      followsMembers: [],
      favoritesMembers: [],
      fullLists: {},
      listSyncedAt: {},
      seenDates: {},
    };
  }

  private readPersistedAccountIndex(now: number): PersistedAccountIndex {
    const raw = storage.get<
      PersistedAccountIndex & { pendingRetries?: Record<string, number> }
    >(ACCOUNT_INDEX_STORAGE_KEY);
    if (!raw || typeof raw !== 'object') return this.emptyPersistedAccountIndex();
    const expiredMembership =
      typeof raw.fullIndexAt === 'number' &&
      now - raw.fullIndexAt > ACCOUNT_MEMBERSHIP_TTL_MS;
    const seenDates: Record<string, number> = {};
    for (const source of [raw.pendingRetries, raw.seenDates]) {
      if (!source || typeof source !== 'object') continue;
      for (const [id, ts] of Object.entries(source)) {
        if (typeof ts === 'number' && Number.isFinite(ts)) {
          const prev = seenDates[id];
          if (prev === undefined || ts > prev) seenDates[id] = ts;
        }
      }
    }
    return {
      accountId: typeof raw.accountId === 'string' ? raw.accountId : undefined,
      followsMembers: Array.isArray(raw.followsMembers)
        ? raw.followsMembers.filter(id => typeof id === 'string')
        : [],
      favoritesMembers: Array.isArray(raw.favoritesMembers)
        ? raw.favoritesMembers.filter(id => typeof id === 'string')
        : [],
      fullLists:
        !expiredMembership && raw.fullLists && typeof raw.fullLists === 'object'
          ? { ...raw.fullLists }
          : {},
      listSyncedAt:
        raw.listSyncedAt && typeof raw.listSyncedAt === 'object'
          ? { ...raw.listSyncedAt }
          : {},
      fullIndexAt:
        !expiredMembership && typeof raw.fullIndexAt === 'number'
          ? raw.fullIndexAt
          : undefined,
      seenDates,
    };
  }

  private writePersistedAccountIndex(index: PersistedAccountIndex) {
    storage.set<PersistedAccountIndex>(
      ACCOUNT_INDEX_STORAGE_KEY,
      index,
      Date.now() + BASELINE_TTL_MS,
    );
  }

  private ensureAccountDelta(now: number): AccountDeltaState {
    if (
      !this.accountDelta ||
      now - this.accountDelta.startedAt > ACCOUNT_INDEX_TTL_MS
    ) {
      this.accountDelta = {
        startedAt: now,
        dates: new Map<string, number>(),
        titles: new Map<string, string>(),
        listIndex: 0,
        page: 1,
        pagesScanned: 0,
        done: false,
      };
    }
    return this.accountDelta;
  }

  private async advanceAccountDeltaPage(
    delta: AccountDeltaState,
    onProgress?: (statusText: string) => void,
  ): Promise<void> {
    const list = ACCOUNT_LIST_ORDER[delta.listIndex];
    const page = delta.page;
    const listLabel = list === 'follows' ? 'Story Alerts' : 'Favorites';
    onProgress?.(`FanFiction.Net: scanning ${listLabel} (page ${page})`);
    delta.pagesScanned += 1;
    const result = await this.accountPage(list, page, 'background', ACCOUNT_UPDATE_PAGE_TTL_MS);
    for (const item of result.novels) {
      if (item.name && !delta.titles.has(item.path)) {
        delta.titles.set(item.path, item.name);
      }
    }
    result.updateDates.forEach((updatedBefore, path) => {
      const existing = delta.dates.get(path);
      if (existing === undefined || updatedBefore > existing)
        delta.dates.set(path, updatedBefore);
    });
    // If page 1 returned stories with no update dates at all, this view cannot provide delta dates.
    const missingDatesOnFirstPage =
      page === 1 && result.novels.length > 0 && result.updateDates.size === 0;
    if (result.next && !missingDatesOnFirstPage) {
      delta.page += 1;
    } else {
      delta.listIndex += 1;
      delta.page = 1;
      if (delta.listIndex >= ACCOUNT_LIST_ORDER.length) delta.done = true;
    }
  }

  private async browseAccountList(
    list: AccountList,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    if (pageNo > 1) {
      const previous = this.accountPageNext.get(`${list}:${pageNo - 1}`);
      const freshPrevious =
        previous && Date.now() - previous.checkedAt < ACCOUNT_PAGE_TTL_MS
          ? previous
          : undefined;
      if (freshPrevious && !freshPrevious.next) return [];
      if (
        !freshPrevious &&
        !(await this.accountPage(list, pageNo - 1, 'interactive')).next
      )
        return [];
    }
    return (await this.accountPage(list, pageNo, 'interactive')).novels;
  }

  private async lookupAccountDelta(
    storyPath: string,
  ): Promise<{ readonly updatedBefore: number; readonly name?: string } | undefined> {
    const now = Date.now();
    if (now < this.accountUnavailableUntil) return;
    const delta = this.ensureAccountDelta(now);
    const cachedDate = delta.dates.get(storyPath);
    if (cachedDate !== undefined) {
      return { updatedBefore: cachedDate, name: delta.titles.get(storyPath) };
    }
    if (delta.done) return;

    try {
      while (
        !delta.done &&
        delta.pagesScanned < ACCOUNT_INDEX_MAX_PAGES &&
        delta.listIndex < ACCOUNT_LIST_ORDER.length
      ) {
        await this.advanceAccountDeltaPage(delta);
        if (this.accountDelta !== delta) return;
        const foundDate = delta.dates.get(storyPath);
        if (foundDate !== undefined) {
          return {
            updatedBefore: foundDate,
            name: delta.titles.get(storyPath),
          };
        }
      }
      if (delta.pagesScanned >= ACCOUNT_INDEX_MAX_PAGES) delta.done = true;
    } catch (error) {
      if (error instanceof Error && error.name === 'AccountListError') {
        this.accountUnavailableUntil = Date.now() + ACCOUNT_UNAVAILABLE_TTL_MS;
        return;
      }
      throw error;
    }
    const finalDate = delta.dates.get(storyPath);
    if (finalDate === undefined) return;
    return { updatedBefore: finalDate, name: delta.titles.get(storyPath) };
  }

  private calendarDayUpperBound(
    year: number,
    month: number,
    day: number,
  ): number | undefined {
    const fullYear = year < 100 ? 2000 + year : year;
    const start = Date.UTC(fullYear, month - 1, day);
    if (
      new Date(start).getUTCMonth() !== month - 1 ||
      new Date(start).getUTCDate() !== day
    )
      return;
    // The list exposes a calendar date. Keep same-day changes eligible in every time zone.
    return start + 2 * 24 * 60 * 60 * 1000;
  }

  private listingUpdateUpperBound(text?: string): number | undefined {
    if (!text) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const mdy = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/);
    if (mdy) {
      const [, month, day, year] = mdy.map(Number);
      return this.calendarDayUpperBound(year, month, day);
    }

    const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (ymd) {
      const [, year, month, day] = ymd.map(Number);
      return this.calendarDayUpperBound(year, month, day);
    }

    const monthNames: Record<string, number> = {
      jan: 1,
      feb: 2,
      mar: 3,
      apr: 4,
      may: 5,
      jun: 6,
      jul: 7,
      aug: 8,
      sep: 9,
      oct: 10,
      nov: 11,
      dec: 12,
    };
    const named = trimmed.match(
      /^([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{2}|\d{4}))?$/,
    );
    if (named) {
      const month = monthNames[named[1].slice(0, 3).toLowerCase()];
      const day = Number(named[2]);
      if (month) {
        const now = new Date();
        let year = named[3] ? Number(named[3]) : now.getUTCFullYear();
        if (!named[3]) {
          const candidate = Date.UTC(year, month - 1, day);
          if (candidate > now.getTime() + 2 * 24 * 60 * 60 * 1000) year -= 1;
        }
        return this.calendarDayUpperBound(year, month, day);
      }
    }

    if (
      /^(?:just now|today|\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)(?:\s+ago)?)$/i.test(
        trimmed,
      )
    ) {
      const now = new Date();
      return this.calendarDayUpperBound(
        now.getUTCFullYear(),
        now.getUTCMonth() + 1,
        now.getUTCDate(),
      );
    }

    if (/^yesterday$/i.test(trimmed)) {
      const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
      return this.calendarDayUpperBound(
        d.getUTCFullYear(),
        d.getUTCMonth() + 1,
        d.getUTCDate(),
      );
    }

    const daysAgo = trimmed.match(/^(\d+)\s*(?:d|day|days)(?:\s+ago)?$/i);
    if (daysAgo) {
      const d = new Date(Date.now() - Number(daysAgo[1]) * 24 * 60 * 60 * 1000);
      return this.calendarDayUpperBound(
        d.getUTCFullYear(),
        d.getUTCMonth() + 1,
        d.getUTCDate(),
      );
    }
    return undefined;
  }

  private extractAccountId($: CheerioAPI): string | undefined {
    const scriptId = $.html().match(
      /(?:var|let|const)?\s*userid\s*=\s*['"]?([1-9]\d*)['"]?/i,
    )?.[1];
    if (scriptId) return `uid:${scriptId}`;

    const attrId = (
      $('meta[name="userid"]').attr('content') ||
      $('[data-userid]').first().attr('data-userid') ||
      ''
    ).trim();
    if (/^[1-9]\d*$/.test(attrId)) return `uid:${attrId}`;

    const chromeLinks = $('a[href]').filter(
      (_, element) => !$(element).closest('table').length,
    );
    let profileId: string | undefined;
    let accountName: string | undefined;
    chromeLinks.each((_, element) => {
      if (profileId) return;
      const link = $(element);
      const href = (link.attr('href') ?? '').replace(
        /^https?:\/\/(?:www|m)\.fanfiction\.net(?=\/)/i,
        '',
      );
      const userMatch = href.match(/^\/u\/([1-9]\d*)(?:\/|$)/i);
      if (userMatch) {
        profileId = `u:${userMatch[1]}`;
        return;
      }
      if (
        !accountName &&
        /\/(?:account\/(?:settings|profile)|m\/settings)\.php/i.test(href)
      ) {
        const label = link.text().trim();
        if (
          label &&
          !/^(?:account|settings|profile|my account|log\s*out|logout|sign\s*out)$/i.test(
            label,
          )
        ) {
          accountName = `name:${label.toLowerCase()}`;
        }
      }
    });
    return profileId ?? accountName;
  }

  private async accountPage(
    list: AccountList,
    pageNo: number,
    priority: Plugin.RequestPriority,
    cacheTtlMs = ACCOUNT_PAGE_TTL_MS,
  ): Promise<AccountPage> {
    const accountId = this.activeAccountId;
    const cached = accountId
      ? this.accountPages.get(`${accountId}:${list}:${pageNo}`)
      : undefined;
    if (cached && Date.now() - cached.checkedAt < cacheTtlMs) {
      this.requestStats.cacheHits += 1;
      return cached;
    }
    try {
      const path = ACCOUNT_LISTS[list];
      const url = `${this.site}${path}${pageNo === 1 ? '' : `?p=${pageNo}`}`;
      const $ = await this.getPage(url, 'body', { account: true, priority });
      const result = this.parseAccountPage($, path, pageNo);
      this.accountUnavailableUntil = 0;
      if (result.accountId) {
        if (
          this.activeAccountId !== undefined &&
          this.activeAccountId !== result.accountId
        ) {
          this.clearAccountCache();
        }
        this.activeAccountId = result.accountId;
        this.accountPages.set(`${result.accountId}:${list}:${pageNo}`, result);
      } else {
        // Without a verified account id, do not retain private pages for stale reuse,
        // but preserve any in-progress accountDelta scan so batch checks do not restart.
        this.activeAccountId = undefined;
        this.accountPages.clear();
      }
      this.accountPageNext.set(`${list}:${pageNo}`, {
        checkedAt: result.checkedAt,
        next: result.next,
      });
      return result;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (error.name === 'AccountListError') this.clearAccountCache();
      const canServeStale =
        priority !== 'background' &&
        error.name === 'SourceUpdatePaused' &&
        this.activeAccountId !== undefined &&
        cached !== undefined &&
        cached.accountId === this.activeAccountId &&
        Date.now() - cached.checkedAt <= ACCOUNT_STALE_MAX_AGE_MS;
      if (!canServeStale) throw error;
      this.requestStats.staleHits += 1;
      return cached;
    }
  }

  private parseAccountPage(
    $: CheerioAPI,
    path: string,
    pageNo: number,
  ): AccountPage {
    if (
      !$(
        'a[href*="logout"], a[href*="/account/settings.php"], a[href*="/m/settings.php"]',
      ).length
    ) {
      throw new AccountListError(
        'Sign in to FanFiction.Net using the globe above, then return here and tap Retry.',
      );
    }
    const accountId = this.extractAccountId($);
    const novels = new Map<string, Plugin.NovelItem>();
    const updateDates = new Map<string, number>();
    const orderedDates: number[] = [];
    let next = false;
    const relative = path.slice(path.lastIndexOf('/') + 1);
    const mobilePath = this.mobileFallbackUrl(`${this.site}${path}`).replace(
      /^https?:\/\/[^/]+/i,
      '',
    );
    const mobileRelative = mobilePath.slice(mobilePath.lastIndexOf('/') + 1);
    const validPaginationPaths = new Set([
      '',
      path,
      relative,
      mobilePath,
      mobileRelative,
    ]);
    const updatedColumn = $('th')
      .filter((_, item) => $(item).text().trim() === 'Updated')
      .first()
      .index();

    $('a[href]').each((_, element) => {
      const link = $(element);
      const href = (link.attr('href') ?? '').replace(
        /^https?:\/\/(?:www|m)\.fanfiction\.net(?=\/)/i,
        '',
      );
      const id = href.match(/^\/s\/(\d+)(?:\/|$)/)?.[1];
      const title = link.text().trim();
      if (id && title && !novels.has(id)) {
        const storyPath = `s/${id}/`;
        novels.set(id, {
          name: title,
          path: storyPath,
          cover: this.absoluteCover(link.find('img').first().attr('src'), 180),
        });
        const rowContainer = link.closest('tr, div.bs, div.z-list, li');
        if (rowContainer.length) {
          const authorLink = rowContainer.find('a[href*="/u/"]').first();
          this.cacheAuthorLink(
            authorLink.text(),
            this.authorIdFromHref(authorLink.attr('href')),
            id,
          );
        }
        let date: number | undefined;
        if (updatedColumn >= 0) {
          date = this.listingUpdateUpperBound(
            link.closest('tr').children('td').eq(updatedColumn).text(),
          );
        }
        if (date === undefined) {
          const container = link.closest('tr, div.bs, div.z-list, li');
          if (container.length) {
            const xutime = Number(
              container.find('[data-xutime]').first().attr('data-xutime'),
            );
            if (Number.isFinite(xutime) && xutime > 0) {
              const d = new Date(xutime * 1000);
              date = this.calendarDayUpperBound(
                d.getUTCFullYear(),
                d.getUTCMonth() + 1,
                d.getUTCDate(),
              );
            }
            if (date === undefined) {
              const containerText = container.text().replace(/\s+/g, ' ');
              const updatedMatch = containerText.match(
                /\bUpdated:\s*([^·|\n]+?)(?=\s+(?:Published:|Added:|Rated:|Reviews:|Favs:|Follows:|Words:|Chapters:|-\s)|$)/i,
              );
              if (updatedMatch) {
                date = this.listingUpdateUpperBound(updatedMatch[1]);
              }
            }
          }
        }
        if (date !== undefined) {
          updateDates.set(storyPath, date);
          orderedDates.push(date);
        }
      }

      const [linkPath, query] = href.split('?');
      if (linkPath && !validPaginationPaths.has(linkPath)) return;
      const page = query?.match(/(?:^|&)(?:p|page|ppage)=(\d+)(?:&|#|$)/i);
      if (page && Number(page[1]) > pageNo) next = true;
    });
    const body = $('body').text().replace(/\s+/g, ' ');
    const total = body.match(
      /(?:Favorite Stories|Stories you are following)\s*\(([\d,]+)\)/i,
    )?.[1];
    if (total !== undefined)
      next = pageNo * ACCOUNT_PAGE_SIZE < Number(total.replace(/,/g, ''));
    const empty =
      !novels.size &&
      (total === '0' ||
        $('p, td, div, li, span, body')
          .toArray()
          .some(element =>
            /\b(?:no|0) (?:story|stories|favorites|alerts|entries|records)\b/i.test(
              $(element).text().replace(/\s+/g, ' '),
            ),
          ));
    if (!novels.size && !empty) {
      throw new AccountListError(
        'FanFiction.Net returned an unexpected story list. Try opening it in WebView.',
      );
    }
    let isDescendingByDate = orderedDates.length >= 2;
    for (let i = 1; i < orderedDates.length; i += 1) {
      if (orderedDates[i] > orderedDates[i - 1]) {
        isDescendingByDate = false;
        break;
      }
    }
    return {
      accountId,
      checkedAt: Date.now(),
      novels: Array.from(novels.values()),
      updateDates,
      firstUpdatedBefore: orderedDates[0],
      lastUpdatedBefore: orderedDates[orderedDates.length - 1],
      isDescendingByDate,
      next,
    };
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const value = <K extends keyof typeof this.filters>(key: K) =>
      (filters
        ? filters[key].value
        : this.filters[key].value) as (typeof this.filters)[K]['value'];

    const list = filters?.list?.value;
    if (!showLatestNovels && (list === 'favorites' || list === 'follows')) {
      return this.browseAccountList(list, pageNo);
    }

    const fandom =
      (await this.resolveFandom(
        value('section'),
        value('findFandom').trim(),
        value('fandom'),
        this.filters.fandom,
      )) || 'book/Harry-Potter';

    let base = `${this.site}/${fandom}/`;
    const crossover = value('crossover');
    if (crossover !== 'none') {
      const slug = fandom.split('/')[1];
      const id = await this.fandomId(fandom);
      const other =
        crossover === 'with'
          ? await this.resolveFandom(
              'all',
              value('findCrossover').trim(),
              value('crossoverFandom'),
              this.filters.crossoverFandom,
              'Type a name above first',
            )
          : undefined;
      base = other
        ? `${this.site}/${slug}-and-${other.split('/')[1]}-Crossovers/${id}/${await this.fandomId(other)}/`
        : `${this.site}/${slug}-Crossovers/${id}/0/`;
    }

    // Character and world choices belong to the archive they were loaded from; ignore stale ones.
    const key = base.slice(this.site.length);
    const id = (choice: string) =>
      choice.startsWith(key + '#') ? choice.slice(key.length + 1) : '0';
    const characters = [
      value('character1'),
      value('character2'),
      value('character3'),
      value('character4'),
    ]
      .map(id)
      .filter(c => c !== '0');

    const sortValue = value('sort');
    const archiveSort = showLatestNovels
      ? '1'
      : sortValue && sortValue !== '0'
        ? sortValue
        : '1';

    // Same parameters and order as the site's own filter form.
    const params: [string, string][] = [
      ['srt', archiveSort],
      ['g1', value('genre1') || '0'],
      ['g2', value('genre2') || '0'],
      ['_g1', value('excludeGenre') || '0'],
      ['lan', value('language') || '0'],
      ['r', value('rating') || '10'],
      ['len', value('length') || '0'],
      ['t', value('timeRange') || '0'],
      ['s', value('status') || '0'],
      ...characters.map((c, i): [string, string] => [`c${i + 1}`, c]),
      ['_c1', id(value('excludeCharacter1'))],
      ['_c2', id(value('excludeCharacter2'))],
      ['v1', id(value('world1'))],
      ['v2', id(value('world2'))],
      ['_v1', id(value('excludeWorld'))],
    ];
    if (value('pairing') && characters.length >= 2) params.push(['pm', '1']);

    let url = `${base}?`;
    for (const [param, v] of params) if (v !== '0') url += `&${param}=${v}`;
    url += `&p=${pageNo}`;

    const page = await this.cachedBrowse(`list:${url}`, async () => {
      const $ = await this.getPage(url, 'div.z-list');
      return {
        novels: this.parseList($),
        pickers: this.filterPickerData($),
        cid: $.html().match(/cid1:\s*(\d+)/)?.[1],
      };
    });
    this.applyFilterPickers(page.pickers, key);
    if (crossover === 'none' && page.cid)
      await storage.set(`id:${fandom}`, page.cid);
    return page.novels;
  }

  private readonly searchPageHasNext = new Map<string, boolean>();

  private parseCount(value?: string): number | undefined {
    if (!value) return undefined;
    const numeric = Number(value.replace(/,/g, '').trim());
    return Number.isFinite(numeric) ? numeric : undefined;
  }

  private parseAuthorQuery(
    searchTerm: string,
    searchMatch?: string,
  ): { readonly authorId?: string; readonly authorName?: string } | undefined {
    const trimmed = searchTerm.trim();
    if (!trimmed) return undefined;

    const urlMatch = trimmed.match(
      /^(?:https?:\/\/(?:www|m)\.fanfiction\.net)?\/u\/(\d+)(?:\/([^/?#]*))?/i,
    );
    if (urlMatch) {
      let decodedSlug: string | undefined;
      if (urlMatch[2]) {
        try {
          decodedSlug = decodeURIComponent(urlMatch[2]).replace(/-/g, ' ');
        } catch {
          decodedSlug = urlMatch[2].replace(/-/g, ' ');
        }
      }
      return {
        authorId: urlMatch[1],
        authorName: decodedSlug,
      };
    }

    const prefixMatch = trimmed.match(/^author:\s*(.+)$/i);
    if (prefixMatch) {
      const body = prefixMatch[1].trim();
      if (!body) return undefined;
      const idMatch = body.match(/^(\d+)(?::\s*(.*))?$/);
      if (idMatch) {
        return {
          authorId: idMatch[1],
          authorName: idMatch[2]?.trim() || undefined,
        };
      }
      return { authorName: body };
    }

    if (searchMatch === 'writer') {
      return { authorName: trimmed };
    }

    return undefined;
  }

  private async resolveAuthorId(
    query: { readonly authorId?: string; readonly authorName?: string },
    novelPath?: string,
  ): Promise<string | undefined> {
    if (query.authorId) return query.authorId;

    const nameKey = query.authorName?.trim().toLowerCase();
    const hintStoryId = novelPath ? this.storyId('/' + novelPath) : undefined;

    if (hintStoryId) {
      const cached = storage.get<CachedStoryAuthor>(
        `story-author:${hintStoryId}`,
      );
      if (
        cached?.id &&
        (!nameKey || !cached.name || cached.name.toLowerCase() === nameKey)
      ) {
        return cached.id;
      }
    }

    if (nameKey) {
      const cachedId = storage.get<string>(`author-id:${nameKey}`);
      if (cachedId) return cachedId;
    }

    if (hintStoryId) {
      try {
        await this.parseNovel(`s/${hintStoryId}/`, 'interactive');
      } catch (error) {
        if (this.isSourceUpdatePaused(error)) throw error;
      }
      const cached = storage.get<CachedStoryAuthor>(
        `story-author:${hintStoryId}`,
      );
      if (
        cached?.id &&
        (!nameKey || !cached.name || cached.name.toLowerCase() === nameKey)
      ) {
        return cached.id;
      }
    }

    const authorName = query.authorName?.trim();
    if (!authorName) return undefined;

    const url =
      `${this.site}/search/?keywords=${encodeURIComponent(authorName)}` +
      `&ready=1&type=writer&ppage=1`;
    const candidates = await this.cachedBrowse(
      `search:writer:${url}`,
      async () => {
        const $ = await this.getPage(url, '#content_wrapper_inner, #content');
        const found: { id: string; name: string }[] = [];
        const seen = new Set<string>();
        $('a[href*="/u/"]').each((_, element) => {
          const link = $(element);
          if (link.closest('#top, #name_login, header, nav').length) return;
          const id = this.authorIdFromHref(link.attr('href'));
          const name = link.text().trim();
          if (!id || !name || seen.has(id)) return;
          seen.add(id);
          found.push({ id, name });
        });
        return found;
      },
    );

    if (!candidates.length) return undefined;

    const normalizedQuery = normalize(authorName);
    const exact = candidates.find(
      c => c.name.toLowerCase() === authorName.toLowerCase(),
    );
    const normalizedMatch = candidates.find(
      c => normalize(c.name) === normalizedQuery,
    );
    const matched = exact ?? normalizedMatch ?? candidates[0];
    this.cacheAuthorLink(matched.name, matched.id);
    if (nameKey && matched.name.toLowerCase() !== nameKey) {
      this.cacheAuthorLink(authorName, matched.id);
    }
    return matched.id;
  }

  private parseAuthorStories($: CheerioAPI): AuthorStoryEntry[] {
    const entries: AuthorStoryEntry[] = [];
    const seenIds = new Set<string>();

    const desktopRows = $('#st_inside div.z-list.mystories').length
      ? $('#st_inside div.z-list.mystories')
      : $('div.z-list.mystories');

    desktopRows.each((_, element) => {
      const row = $(element);
      const link = row.find('a.stitle').first();
      const id = this.storyId(link.attr('href')) || row.attr('data-storyid');
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);

      const image = link.find('img.cimage');
      const metaText = row.find('div.z-padtop2.xgray').first().text();
      const meta = this.parseMeta(metaText);
      const xutimes = row
        .find('span[data-xutime]')
        .toArray()
        .map(el => Number($(el).attr('data-xutime')))
        .filter(n => Number.isFinite(n) && n > 0);

      const dataDateUpdate = Number(row.attr('data-dateupdate'));
      const dataDateSubmit = Number(row.attr('data-datesubmit'));
      const updatedAt =
        Number.isFinite(dataDateUpdate) && dataDateUpdate > 0
          ? dataDateUpdate * 1000
          : xutimes.length >= 2
            ? xutimes[0] * 1000
            : xutimes.length === 1 && /Updated:/i.test(metaText)
              ? xutimes[0] * 1000
              : this.listingUpdateUpperBound(meta.fields['Updated']);
      const publishedAt =
        Number.isFinite(dataDateSubmit) && dataDateSubmit > 0
          ? dataDateSubmit * 1000
          : xutimes.length >= 2
            ? xutimes[1] * 1000
            : xutimes.length === 1
              ? xutimes[0] * 1000
              : this.listingUpdateUpperBound(meta.fields['Published']);

      const dataWords = this.parseCount(row.attr('data-wordcount'));
      const dataReviews = this.parseCount(row.attr('data-reviews'));
      const dataStatusId = row.attr('data-statusid');
      const fandom = (row.attr('data-category') || meta.fandom || '').trim();
      const isCrossover =
        /Crossover/i.test(fandom) ||
        /\s&\s/.test(fandom) ||
        /\s\+\s/.test(fandom);

      entries.push({
        item: {
          name:
            link.text().trim() || row.attr('data-title')?.trim() || 'Untitled',
          path: `s/${id}/`,
          cover: this.absoluteCover(
            image.attr('data-original') || image.attr('src'),
            180,
          ),
        },
        rating: meta.rating,
        language: meta.language,
        genres: meta.genres,
        words: dataWords ?? this.parseCount(meta.fields['Words']),
        reviews: dataReviews ?? this.parseCount(meta.fields['Reviews']),
        favs: this.parseCount(meta.fields['Favs']),
        follows: this.parseCount(meta.fields['Follows']),
        updatedAt,
        publishedAt,
        complete: meta.complete || dataStatusId === '2',
        fandom: fandom || undefined,
        isCrossover,
      });
    });

    if (entries.length) return entries;

    // Mobile fallback: collect story items before any Favorite Stories section.
    let inFavorites = false;
    $('#content')
      .find('div.bs, div.tcat, b, h2, h3, h4')
      .each((_, element) => {
        const node = $(element);
        if (!node.is('div.bs')) {
          const text = node.text().trim();
          if (/^Favorite Stories\b/i.test(text)) inFavorites = true;
          else if (/^(?:My )?Stories\b/i.test(text)) inFavorites = false;
          return;
        }
        if (inFavorites) return;
        const link = node.find('a[href*="/s/"]').first();
        const id = this.storyId(link.attr('href'));
        if (!id || seenIds.has(id)) return;
        seenIds.add(id);
        const meta = this.parseMeta(node.text());
        entries.push({
          item: {
            name: link.text().trim() || 'Untitled',
            path: `s/${id}/`,
            cover: defaultCover,
          },
          rating: meta.rating,
          language: meta.language,
          genres: meta.genres,
          words: this.parseCount(meta.fields['Words']),
          reviews: this.parseCount(meta.fields['Reviews']),
          favs: this.parseCount(meta.fields['Favs']),
          follows: this.parseCount(meta.fields['Follows']),
          updatedAt: this.listingUpdateUpperBound(meta.fields['Updated']),
          publishedAt: this.listingUpdateUpperBound(meta.fields['Published']),
          complete: meta.complete,
          fandom: meta.fandom,
          isCrossover: Boolean(
            meta.fandom &&
              (/Crossover/i.test(meta.fandom) ||
                /\s&\s/.test(meta.fandom) ||
                /\s\+\s/.test(meta.fandom)),
          ),
        });
      });

    return entries;
  }

  private matchesRating(rating: string | undefined, filterValue: string): boolean {
    if (!filterValue || filterValue === '10') return true;
    if (!rating) return true;
    const r = rating.toUpperCase();
    if (filterValue === '103') return r === 'K' || r === 'K+' || r === 'T';
    if (filterValue === '102') return r === 'K' || r === 'K+';
    if (filterValue === '1') return r === 'K';
    if (filterValue === '2') return r === 'K+';
    if (filterValue === '3') return r === 'T';
    if (filterValue === '4') return r === 'M';
    return true;
  }

  private matchesLength(words: number | undefined, filterValue: string): boolean {
    if (!filterValue || filterValue === '0' || words === undefined) return true;
    if (filterValue === '11') return words < 1000;
    if (filterValue === '51') return words < 5000;
    const minThousands = Number(filterValue);
    if (Number.isFinite(minThousands) && minThousands > 0) {
      return words >= minThousands * 1000;
    }
    return true;
  }

  private filterAndSortAuthorStories(
    entries: readonly AuthorStoryEntry[],
    filters?: FilterToValues<typeof this.filters>,
  ): AuthorStoryEntry[] {
    if (!filters) return [...entries];

    const rating = filters.rating?.value || '10';
    const languageId = filters.language?.value || '0';
    const languageName =
      languageId !== '0' ? LANGUAGE_ID_TO_NAME[languageId]?.toLowerCase() : undefined;
    const genre1 =
      filters.genre1?.value && filters.genre1.value !== '0'
        ? GENRE_ID_TO_NAME[filters.genre1.value]
        : undefined;
    const genre2 =
      filters.genre2?.value && filters.genre2.value !== '0'
        ? GENRE_ID_TO_NAME[filters.genre2.value]
        : undefined;
    const excludeGenre =
      filters.excludeGenre?.value && filters.excludeGenre.value !== '0'
        ? GENRE_ID_TO_NAME[filters.excludeGenre.value]
        : undefined;
    const status = filters.status?.value || '0';
    const length = filters.length?.value || '0';
    const crossover = filters.crossover?.value || 'none';
    const timeRange = filters.timeRange?.value || '0';
    const findFandom = filters.findFandom?.value?.trim() || '';
    const pickedFandom = filters.fandom?.value || '';
    const fandomQuery = findFandom
      ? normalize(findFandom)
      : pickedFandom
        ? normalize(pickedFandom.split('/').slice(1).join(' ').replace(/-/g, ' '))
        : '';

    const now = Date.now();
    const maxAgeDays = TIME_RANGE_DAYS[timeRange];
    const cutoffMs =
      maxAgeDays !== undefined ? now - maxAgeDays * 24 * 60 * 60 * 1000 : undefined;
    const usePublishedForTime = Number(timeRange) >= 11;

    const filtered = entries.filter(entry => {
      if (!this.matchesRating(entry.rating, rating)) return false;
      if (
        languageName &&
        entry.language &&
        entry.language.toLowerCase() !== languageName
      ) {
        return false;
      }
      if (genre1 && !entry.genres.includes(genre1)) return false;
      if (genre2 && !entry.genres.includes(genre2)) return false;
      if (excludeGenre && entry.genres.includes(excludeGenre)) return false;
      if (status === '1' && entry.complete) return false;
      if (status === '2' && !entry.complete) return false;
      if (!this.matchesLength(entry.words, length)) return false;
      if (
        (crossover === 'any' || crossover === 'with') &&
        !entry.isCrossover
      ) {
        return false;
      }
      if (fandomQuery && entry.fandom) {
        if (!normalize(entry.fandom).includes(fandomQuery)) return false;
      }
      if (cutoffMs !== undefined) {
        const ts = usePublishedForTime
          ? entry.publishedAt
          : (entry.updatedAt ?? entry.publishedAt);
        if (ts !== undefined && ts < cutoffMs) return false;
      }
      return true;
    });

    const sort = filters.sort?.value || '0';
    if (sort === '0') return filtered;

    const metric = (entry: AuthorStoryEntry): number => {
      if (sort === '1') return entry.updatedAt ?? entry.publishedAt ?? 0;
      if (sort === '2') return entry.publishedAt ?? entry.updatedAt ?? 0;
      if (sort === '3') return entry.reviews ?? 0;
      if (sort === '4') return entry.favs ?? 0;
      if (sort === '5') return entry.follows ?? 0;
      return 0;
    };

    return filtered
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => metric(b.entry) - metric(a.entry) || a.index - b.index)
      .map(x => x.entry);
  }

  private async browseAuthorStories(
    query: { readonly authorId?: string; readonly authorName?: string },
    pageNo: number,
    options?: SearchNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const authorId = await this.resolveAuthorId(query, options?.novelPath);
    if (!authorId) return [];

    const url = `${this.site}/u/${authorId}/`;
    const entries = await this.cachedBrowse(`author:${url}`, async () => {
      const $ = await this.getPage(url, '#st_inside, #bio, #content');
      const profileName =
        $('#content_wrapper_inner span[style*="font-weight:bold"]')
          .first()
          .text()
          .trim() || query.authorName;
      if (profileName) this.cacheAuthorLink(profileName, authorId);
      return this.parseAuthorStories($);
    });

    const matched = this.filterAndSortAuthorStories(entries, options?.filters);
    const start = (Math.max(1, pageNo) - 1) * AUTHOR_PAGE_SIZE;
    return matched.slice(start, start + AUTHOR_PAGE_SIZE).map(e => e.item);
  }

  private hasNextSearchPage($: CheerioAPI, pageNo: number, count: number): boolean {
    if (count === 0) return false;
    let sawPagination = false;
    let hasHigherPage = false;
    $('a[href]').each((_, element) => {
      const href = $(element).attr('href') ?? '';
      if (!/\/search\/|\b(?:ppage|p|page)=/i.test(href)) return;
      const match = href.match(/(?:[?&])(?:ppage|p|page)=(\d+)(?:&|#|$)/i);
      if (!match) return;
      sawPagination = true;
      if (Number(match[1]) > pageNo) hasHigherPage = true;
    });
    if (hasHigherPage) return true;
    if (sawPagination) return false;
    return count >= 20;
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
    options?: SearchNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const filters = options?.filters;
    const authorQuery = this.parseAuthorQuery(
      searchTerm,
      filters?.searchMatch?.value,
    );
    if (authorQuery) {
      return this.browseAuthorStories(authorQuery, pageNo, options);
    }

    const term = searchTerm.trim();
    if (!term) return [];

    const params: [string, string][] = [
      ['keywords', term],
      ['ready', '1'],
      ['type', 'story'],
      ['censorid', filters?.rating?.value || '10'],
    ];

    if (filters) {
      const searchMatch = filters.searchMatch?.value;
      if (searchMatch === 'title' || searchMatch === 'summary') {
        params.push(['match', searchMatch]);
      }
      const crossover = filters.crossover?.value;
      if (crossover === 'any' || crossover === 'with') {
        params.push(['formatid', '2']);
      }
      const sortMapped = SEARCH_SORT_MAP[filters.sort?.value || '0'];
      if (sortMapped) params.push(['sort', sortMapped]);
      const genre1 = filters.genre1?.value;
      if (genre1 && genre1 !== '0') params.push(['genreid1', genre1]);
      const genre2 = filters.genre2?.value;
      if (genre2 && genre2 !== '0') params.push(['genreid2', genre2]);
      const language = filters.language?.value;
      if (language && language !== '0') params.push(['languageid', language]);
      const status = filters.status?.value;
      if (status && status !== '0') params.push(['statusid', status]);
      const wordsMapped = SEARCH_LENGTH_MAP[filters.length?.value || '0'];
      if (wordsMapped) params.push(['words', wordsMapped]);
      const timeRange = filters.timeRange?.value;
      if (timeRange && timeRange !== '0') {
        const normalizedDate =
          Number(timeRange) >= 11
            ? String(Number(timeRange) - 10)
            : timeRange;
        params.push(['date', normalizedDate]);
      }

      const findFandom = filters.findFandom?.value?.trim() || '';
      const pickedFandom = filters.fandom?.value || '';
      const section = filters.section?.value || 'all';
      if (findFandom || pickedFandom) {
        const resolvedFandom = await this.resolveFandom(
          section,
          findFandom,
          pickedFandom,
          this.filters.fandom,
        );
        if (resolvedFandom) {
          params.push(['categoryid', await this.fandomId(resolvedFandom)]);
        }
      }
    }

    const baseQuery = params
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
    if (pageNo > 1 && this.searchPageHasNext.get(`${baseQuery}#${pageNo - 1}`) === false) {
      return [];
    }

    const url = `${this.site}/search/?${baseQuery}&ppage=${pageNo}`;
    const result = await this.cachedBrowse<SearchPageResult>(
      `search:v2:${url}`,
      async () => {
        const $ = await this.getPage(url, 'div.z-list, #content');
        const novels = this.parseList($);
        return {
          novels,
          hasNext: this.hasNextSearchPage($, pageNo, novels.length),
        };
      },
    );
    this.searchPageHasNext.set(`${baseQuery}#${pageNo}`, result.hasNext);
    return result.novels;
  }

  private lastParseNovelAt = 0;
  private lastParseNovelId: string | undefined;

  private resolveNovelPriority(
    id: string,
    explicitPriority?: Plugin.RequestPriority,
  ): Plugin.RequestPriority {
    if (explicitPriority) return explicitPriority;
    const now = Date.now();
    const isBatch =
      this.lastParseNovelId !== undefined &&
      this.lastParseNovelId !== id &&
      now - this.lastParseNovelAt <= BATCH_DETECT_WINDOW_MS;
    return isBatch ? 'background' : 'interactive';
  }

  private parseTimestampMs(value?: string | null): number | undefined {
    if (!value || typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(' ', 'T') + 'Z'
      : trimmed;
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : undefined;
  }

  /**
   * Optional batch pre-filter called by LNReader before looping novels one-by-one.
   * When signed in, scans Story Alerts and Favorites once, compares against each
   * novel's stored baseline / lastUpdatedAt, and returns only the paths that need
   * a live parseNovel fetch. Returns undefined when signed out so LNReader runs
   * its normal cursor-rotated queue.
   */
  async checkLibraryUpdates(
    candidates: readonly LibraryUpdateCandidate[],
    options?: LibraryUpdateCheckOptions,
  ): Promise<string[] | undefined> {
    this.pruneExpired();
    const pause = this.readPause();
    if (pause) throw pause;
    if (!candidates.length) return [];

    const now = Date.now();
    if (this.accountUnavailableUntil > now) return;

    const normalized = candidates.map(candidate => {
      const id = this.storyId('/' + candidate.path);
      return {
        candidate,
        id,
        storyPath: id ? `s/${id}/` : undefined,
      };
    });

    const wantedIds: string[] = [];
    const seenWanted = new Set<string>();
    for (const item of normalized) {
      if (item.id && !seenWanted.has(item.id)) {
        seenWanted.add(item.id);
        wantedIds.push(item.id);
      }
    }

    let persisted = this.readPersistedAccountIndex(now);
    let resolvedAccountId = persisted.accountId;
    let followsMembers = new Set<string>(persisted.followsMembers);
    let favoritesMembers = new Set<string>(persisted.favoritesMembers);
    let fullLists: Partial<Record<AccountList, boolean>> = {
      ...persisted.fullLists,
    };
    let listSyncedAt: Partial<Record<AccountList, number>> = {
      ...persisted.listSyncedAt,
    };
    let fullIndexAt = persisted.fullIndexAt;
    let seenDates: Record<string, number> = {
      ...persisted.seenDates,
    };

    const deltaDates = new Map<string, number>();
    const deltaTitles = new Map<string, string>();
    const completedLists: Partial<Record<AccountList, boolean>> = {};
    let pagesScanned = 0;

    try {
      for (const list of ACCOUNT_LIST_ORDER) {
        if (pagesScanned >= ACCOUNT_INDEX_MAX_PAGES) break;

        // If Story Alerts already covers every candidate (by live date or known membership), skip Favorites.
        if (
          list === 'favorites' &&
          completedLists.follows &&
          wantedIds.every(
            id => deltaDates.has(`s/${id}/`) || followsMembers.has(id),
          )
        ) {
          continue;
        }

        const listLabel = list === 'follows' ? 'Story Alerts' : 'Favorites';
        const listMembers =
          list === 'follows' ? followsMembers : favoritesMembers;
        const watermark = listSyncedAt[list];
        const uncoveredWanted = wantedIds.filter(
          id =>
            !deltaDates.has(`s/${id}/`) &&
            !(completedLists.follows && followsMembers.has(id)),
        );
        let canEarlyStop =
          watermark !== undefined &&
          (fullLists[list] === true ||
            uncoveredWanted.every(id => listMembers.has(id)));

        let page = 1;
        let listDescending = true;
        let prevLastDate: number | undefined;

        while (pagesScanned < ACCOUNT_INDEX_MAX_PAGES) {
          options?.onProgress?.(
            `FanFiction.Net: scanning ${listLabel} (page ${page})`,
          );
          pagesScanned += 1;
          const result = await this.accountPage(
            list,
            page,
            'background',
            ACCOUNT_UPDATE_PAGE_TTL_MS,
          );

          if (result.accountId) {
            if (
              resolvedAccountId !== undefined &&
              resolvedAccountId !== result.accountId
            ) {
              persisted = this.emptyPersistedAccountIndex();
              followsMembers = new Set<string>();
              favoritesMembers = new Set<string>();
              fullLists = {};
              listSyncedAt = {};
              fullIndexAt = undefined;
              seenDates = {};
              canEarlyStop = false;
            }
            resolvedAccountId = result.accountId;
          }

          const currentMembers =
            list === 'follows' ? followsMembers : favoritesMembers;
          for (const item of result.novels) {
            const itemId = this.storyId('/' + item.path);
            if (itemId) currentMembers.add(itemId);
            if (item.name && !deltaTitles.has(item.path)) {
              deltaTitles.set(item.path, item.name);
            }
          }
          result.updateDates.forEach((updatedBefore, path) => {
            const existing = deltaDates.get(path);
            if (existing === undefined || updatedBefore > existing)
              deltaDates.set(path, updatedBefore);
            const itemId = this.storyId('/' + path);
            if (itemId) {
              const prevSeen = seenDates[itemId];
              if (prevSeen === undefined || updatedBefore > prevSeen) {
                seenDates[itemId] = updatedBefore;
              }
            }
          });

          const missingDatesOnFirstPage =
            page === 1 &&
            result.novels.length > 0 &&
            result.updateDates.size === 0;
          if (missingDatesOnFirstPage) {
            break;
          }

          if (
            prevLastDate !== undefined &&
            result.firstUpdatedBefore !== undefined &&
            result.firstUpdatedBefore > prevLastDate
          ) {
            listDescending = false;
          }
          if (result.updateDates.size >= 2 && !result.isDescendingByDate) {
            listDescending = false;
          }
          if (result.lastUpdatedBefore !== undefined) {
            prevLastDate = result.lastUpdatedBefore;
          }

          const reachedWatermark =
            canEarlyStop &&
            watermark !== undefined &&
            listDescending &&
            result.lastUpdatedBefore !== undefined &&
            result.lastUpdatedBefore < watermark - WATERMARK_SAFETY_MS;

          if (reachedWatermark) {
            completedLists[list] = true;
            break;
          }

          if (!result.next) {
            completedLists[list] = true;
            fullLists[list] = true;
            break;
          }

          if (
            !canEarlyStop &&
            wantedIds.length > 0 &&
            wantedIds.every(
              id =>
                deltaDates.has(`s/${id}/`) ||
                (completedLists.follows && followsMembers.has(id)),
            )
          ) {
            completedLists[list] = true;
            break;
          }

          page += 1;
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AccountListError') {
        this.accountUnavailableUntil = Date.now() + ACCOUNT_UNAVAILABLE_TTL_MS;
        return;
      }
      throw error;
    }

    if (
      deltaDates.size === 0 &&
      !completedLists.follows &&
      !completedLists.favorites
    ) {
      return;
    }

    const pathsToUpdate: string[] = [];

    for (const { candidate, id, storyPath } of normalized) {
      if (!id || !storyPath) {
        pathsToUpdate.push(candidate.path);
        continue;
      }

      const baseline = storage.get<NovelBaseline>(`novel-baseline:${id}`);
      if (baseline && now - baseline.fetchedAt < NOVEL_TTL_MS) {
        this.requestStats.cacheHits += 1;
        continue;
      }

      const liveUpdatedBefore = deltaDates.get(storyPath);
      const persistedUpdatedBefore = seenDates[id];
      const deltaUpdatedBefore =
        liveUpdatedBefore !== undefined && persistedUpdatedBefore !== undefined
          ? Math.max(liveUpdatedBefore, persistedUpdatedBefore)
          : (liveUpdatedBefore ?? persistedUpdatedBefore);

      const isCompleted =
        candidate.status === NovelStatus.Completed ||
        baseline?.novel.status === NovelStatus.Completed;

      if (deltaUpdatedBefore !== undefined) {
        if (baseline && deltaUpdatedBefore <= baseline.fetchedAt) {
          this.requestStats.cacheHits += 1;
          continue;
        }

        const marker = storage.get<NovelDeltaMarker>(`novel-delta:${id}`);
        if (marker && deltaUpdatedBefore <= marker.seenUpdatedBefore) {
          this.requestStats.cacheHits += 1;
          continue;
        }

        const dbUpdatedAt = this.parseTimestampMs(candidate.lastUpdatedAt);
        const listingDayStart = deltaUpdatedBefore - 2 * 24 * 60 * 60 * 1000;
        const coveredByDbDate =
          dbUpdatedAt !== undefined &&
          deltaUpdatedBefore <= now &&
          dbUpdatedAt >= listingDayStart - 12 * 60 * 60 * 1000;

        if (coveredByDbDate) {
          storage.set<NovelDeltaMarker>(
            `novel-delta:${id}`,
            {
              seenUpdatedBefore: deltaUpdatedBefore,
              checkedAt: now,
              name: deltaTitles.get(storyPath) ?? candidate.name,
            },
            now + BASELINE_TTL_MS,
          );
          this.requestStats.cacheHits += 1;
          continue;
        }

        if (
          !baseline &&
          !marker &&
          dbUpdatedAt === undefined &&
          deltaUpdatedBefore < now - COLD_START_RECENT_WINDOW_MS
        ) {
          storage.set<NovelDeltaMarker>(
            `novel-delta:${id}`,
            {
              seenUpdatedBefore: deltaUpdatedBefore,
              checkedAt: now,
              name: deltaTitles.get(storyPath) ?? candidate.name,
            },
            now + BASELINE_TTL_MS,
          );
          this.requestStats.cacheHits += 1;
          continue;
        }

        pathsToUpdate.push(candidate.path);
        continue;
      }

      // Not present in the scanned window — if this story is a known member of a
      // list that completed or early-stopped past the watermark, it has not updated.
      if (
        (completedLists.follows && followsMembers.has(id)) ||
        (completedLists.favorites && favoritesMembers.has(id))
      ) {
        this.requestStats.cacheHits += 1;
        continue;
      }

      // Not present in Alerts or Favorites.
      if (isCompleted) {
        this.requestStats.cacheHits += 1;
        continue;
      }
      if (
        baseline &&
        now - baseline.fetchedAt < BACKGROUND_FALLBACK_COOLDOWN_MS
      ) {
        this.requestStats.cacheHits += 1;
        continue;
      }
      pathsToUpdate.push(candidate.path);
    }

    if (completedLists.follows) listSyncedAt.follows = now;
    if (completedLists.favorites) listSyncedAt.favorites = now;
    if (fullLists.follows && fullLists.favorites && fullIndexAt === undefined) {
      fullIndexAt = now;
    }

    this.writePersistedAccountIndex({
      accountId: resolvedAccountId,
      followsMembers: Array.from(followsMembers),
      favoritesMembers: Array.from(favoritesMembers),
      fullLists,
      listSyncedAt,
      fullIndexAt,
      seenDates,
    });

    return pathsToUpdate;
  }

  async parseNovel(
    novelPath: string,
    priorityOrOptions?: Plugin.RequestPriority | ParseNovelOptions,
  ): Promise<Plugin.SourceNovel> {
    const id = this.storyId('/' + novelPath);
    if (!id) throw new Error(`Not a FanFiction.Net story path: ${novelPath}`);
    const storyPath = `s/${id}/`;
    const now = Date.now();
    const isConsecutiveBatchCall =
      this.lastParseNovelId !== undefined &&
      this.lastParseNovelId !== id &&
      now - this.lastParseNovelAt <= BATCH_DETECT_WINDOW_MS;
    const hostHandlesPause =
      typeof priorityOrOptions === 'object' &&
      priorityOrOptions !== null &&
      priorityOrOptions.isBackground === true;
    const explicitPriority: Plugin.RequestPriority | undefined =
      typeof priorityOrOptions === 'string'
        ? priorityOrOptions
        : hostHandlesPause
          ? 'background'
          : undefined;
    const priority = this.resolveNovelPriority(id, explicitPriority);
    if (!isConsecutiveBatchCall) {
      this.batchPauseActive = false;
    }
    this.lastParseNovelAt = now;
    this.lastParseNovelId = id;
    try {
      this.pruneExpired();
      const baseline = storage.get<NovelBaseline>(`novel-baseline:${id}`);
      const novelTtlMs =
        priority === 'background' ? NOVEL_TTL_MS : INTERACTIVE_NOVEL_TTL_MS;
      if (baseline && now - baseline.fetchedAt < novelTtlMs) {
        this.requestStats.cacheHits += 1;
        return baseline.novel;
      }

      if (
        priority === 'background' &&
        !hostHandlesPause &&
        this.batchPauseActive
      ) {
        this.requestStats.cacheHits += 1;
        return (
          baseline?.novel ?? {
            path: storyPath,
            name: '',
            chapters: [],
          }
        );
      }

      let deltaEntry:
        | { readonly updatedBefore: number; readonly name?: string }
        | undefined;
      if (priority === 'background') {
        if (
          baseline &&
          baseline.novel.status === NovelStatus.Completed &&
          now - baseline.fetchedAt < COMPLETED_RECHECK_MS
        ) {
          this.requestStats.cacheHits += 1;
          return baseline.novel;
        }

        try {
          deltaEntry = await this.lookupAccountDelta(storyPath);
        } catch (error) {
          if (this.isSourceUpdatePaused(error)) {
            if (hostHandlesPause) throw error;
            return this.handleBackgroundPause(error, storyPath, baseline);
          }
          throw error;
        }

        if (deltaEntry !== undefined) {
          if (baseline) {
            if (deltaEntry.updatedBefore <= baseline.fetchedAt) {
              this.requestStats.cacheHits += 1;
              return baseline.novel;
            }
          } else {
            const marker = storage.get<NovelDeltaMarker>(`novel-delta:${id}`);
            if (marker) {
              if (deltaEntry.updatedBefore <= marker.seenUpdatedBefore) {
                this.requestStats.cacheHits += 1;
                return {
                  path: storyPath,
                  name: deltaEntry.name ?? marker.name ?? '',
                  chapters: [],
                };
              }
            } else if (
              deltaEntry.updatedBefore < now - COLD_START_RECENT_WINDOW_MS
            ) {
              storage.set<NovelDeltaMarker>(
                `novel-delta:${id}`,
                {
                  seenUpdatedBefore: deltaEntry.updatedBefore,
                  checkedAt: now,
                  name: deltaEntry.name,
                },
                now + BASELINE_TTL_MS,
              );
              this.requestStats.cacheHits += 1;
              return {
                path: storyPath,
                name: deltaEntry.name ?? '',
                chapters: [],
              };
            }
          }
        } else if (
          !hostHandlesPause &&
          baseline &&
          now - baseline.fetchedAt < BACKGROUND_FALLBACK_COOLDOWN_MS
        ) {
          this.requestStats.cacheHits += 1;
          return baseline.novel;
        }
      }

      const pause = this.readPause();
      if (pause) {
        if (priority === 'background' && !hostHandlesPause) {
          return this.handleBackgroundPause(
            pause,
            storyPath,
            baseline,
            deltaEntry?.name,
          );
        }
        throw pause;
      }

      const url = `${this.site}/s/${id}/1/`;
      const coalesced = this.inFlightPages.has(`public:${url}`);
      if (!coalesced) {
        if (priority === 'background') {
          try {
            this.assertStoryBudget(Date.now());
          } catch (error) {
            if (this.isSourceUpdatePaused(error)) {
              if (hostHandlesPause) throw error;
              return this.handleBackgroundPause(
                error,
                storyPath,
                baseline,
                deltaEntry?.name,
              );
            }
            throw error;
          }
        }
        this.recordStoryFetch(Date.now());
      }

      let $: CheerioAPI;
      try {
        $ = await this.getPage(url, '#profile_top', { priority });
      } catch (error) {
        if (
          priority === 'background' &&
          !hostHandlesPause &&
          this.isSourceUpdatePaused(error)
        ) {
          return this.handleBackgroundPause(
            error,
            storyPath,
            baseline,
            deltaEntry?.name,
          );
        }
        throw error;
      }
      const novel = this.novelFromPage($, id);
      const fetchedAt = Date.now();
      storage.set<NovelBaseline>(
        `novel-baseline:${id}`,
        { fetchedAt, novel },
        fetchedAt + BASELINE_TTL_MS,
      );
      storage.delete(`novel-delta:${id}`);
      // The story page is chapter 1, so reading it later costs no request.
      const first = this.chapterText($);
      if (first) await this.cacheChapter(`s/${id}/1/`, first);
      return novel;
    } finally {
      this.lastParseNovelAt = Date.now();
      this.lastParseNovelId = id;
    }
  }

  private mobileNovelFromPage($: CheerioAPI, id: string): Plugin.SourceNovel {
    const content = $('#content');
    const header = content.find('div[align="center"]').first();
    const title = header.find('b').first().text().trim();
    if (!title) throw new Error('Story not found. It may have been deleted.');
    const authorLink = header.find('a[href^="/u/"]').first();
    const author = authorLink.text().trim() || undefined;
    this.cacheAuthorLink(
      author,
      this.authorIdFromHref(authorLink.attr('href')),
      id,
    );
    const fandoms = content
      .children('a[href]')
      .map((_, a) => $(a).text().trim())
      .get()
      .slice(-1)
      .flatMap(text => text.replace(/ Crossover$/, '').split(' + '))
      .filter(Boolean);
    const complete = $('img[src*="script-attribute-c"]').length > 0;
    const html = $.html();
    const chsMatch =
      html.match(/\bvar\s+chs\s*=\s*(\d+)/) ||
      html.match(/Ch\s+\d+\s+of\s+<a[^>]+>(\d+)<\/a>/i);
    const chapterCount = Math.max(1, Number(chsMatch?.[1] || 1));
    const chapters: Plugin.ChapterItem[] = [];
    for (let number = 1; number <= chapterCount; number += 1) {
      chapters.push({
        name: chapterCount === 1 ? title : `Chapter ${number}`,
        path: `s/${id}/${number}/`,
        chapterNumber: number,
      });
    }
    return {
      path: `s/${id}/`,
      name: title,
      author,
      genres: fandoms.join(', ') || undefined,
      status: complete ? NovelStatus.Completed : NovelStatus.Ongoing,
      chapters,
    };
  }

  private novelFromPage($: CheerioAPI, id: string): Plugin.SourceNovel {
    const profile = $('#profile_top');
    if (!profile.length) {
      if (
        $('#storycontent').length ||
        $('#content div[align="center"] b').length
      )
        return this.mobileNovelFromPage($, id);
      throw new Error('Story not found. It may have been deleted.');
    }

    const meta = this.parseMeta(profile.find('span.xgray').first().text());
    const fandoms = $('#pre_story_links a')
      .map((_, a) => $(a).text().trim())
      .get()
      // The first link is the section (Books, Anime/Manga...), not the fandom.
      .slice(-1)
      .flatMap(text => text.replace(/ Crossover$/, '').split(' + '));

    const authorLink = profile.find('a[href^="/u/"]').first();
    const author = authorLink.text().trim() || undefined;
    this.cacheAuthorLink(
      author,
      this.authorIdFromHref(authorLink.attr('href')),
      id,
    );

    const novel: Plugin.SourceNovel = {
      path: `s/${id}/`,
      name: profile.find('b.xcontrast_txt').first().text().trim() || 'Untitled',
      author,
      summary:
        profile.find('div.xcontrast_txt').first().text().trim() || undefined,
      cover: this.absoluteCover(
        profile.find('img.cimage').first().attr('src'),
        180,
      ),
      genres: [...fandoms, ...meta.genres].join(', ') || undefined,
      status: meta.complete ? NovelStatus.Completed : NovelStatus.Ongoing,
    };

    const info: { label: string; value: string }[] = [];
    if (meta.rating) info.push({ label: 'Rating', value: meta.rating });
    if (meta.language) info.push({ label: 'Language', value: meta.language });
    for (const key of [
      'Words',
      'Reviews',
      'Favs',
      'Follows',
      'Updated',
      'Published',
    ]) {
      if (meta.fields[key]) info.push({ label: key, value: meta.fields[key] });
    }
    if (info.length) novel.info = info;

    // The chapter selector appears above and below the text; use the first. One-shots have none.
    const options = $('select#chap_select').first().find('option');
    const chapters: Plugin.ChapterItem[] = [];
    if (options.length) {
      options.each((_, option) => {
        const number = Number($(option).attr('value'));
        if (!number) return;
        chapters.push({
          // Labels repeat the number ("12. Title"); LNReader numbers chapters itself.
          name:
            $(option)
              .text()
              .trim()
              .replace(/^\d+\.\s*/, '') || `Chapter ${number}`,
          path: `s/${id}/${number}/`,
          chapterNumber: number,
        });
      });
    } else {
      chapters.push({ name: novel.name, path: `s/${id}/1/`, chapterNumber: 1 });
    }
    novel.chapters = chapters;
    return novel;
  }

  async parseChapter(
    chapterPath: string,
    priority?: Plugin.RequestPriority,
  ): Promise<string> {
    const path = chapterPath.replace(/^\/+/, '');
    const hit = (await storage.get(`chapter:${path}`)) as string | undefined;
    if (hit) {
      this.requestStats.cacheHits += 1;
      return hit;
    }
    const $ = await this.getPage(`${this.site}/${path}`, '#storytext', {
      priority,
    });
    const text = this.chapterText($);
    if (!text) throw new Error('Chapter text not found.');
    await this.cacheChapter(path, text);
    return text;
  }

  resolveUrl = (path: string) => `${this.site}/${path.replace(/^\/+/, '')}`;
}

export default new FanFictionNetPlugin();
