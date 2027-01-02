import type { IMatchStore } from '../storage/types.js';
import type { GifEventKey, ShootoutDirection } from '../types/match.js';

/** Exact 9 (shotDir -> diveDir) combination GIFs verified from live .penalty matches. */
export const PENALTY_COMBO_GIFS: Record<ShootoutDirection, Record<ShootoutDirection, string>> = {
  LEFT: {
    LEFT: 'https://cdn.imgchest.com/files/eed90cc4cf4d.gif',
    CENTRE: 'https://cdn.imgchest.com/files/80851f1cb5e4.gif',
    RIGHT: 'https://cdn.imgchest.com/files/80851f1cb5e4.gif',
  },
  CENTRE: {
    LEFT: 'https://cdn.imgchest.com/files/80851f1cb5e4.gif',
    CENTRE: 'https://cdn.imgchest.com/files/a534902ae81c.gif',
    RIGHT: 'https://cdn.imgchest.com/files/80851f1cb5e4.gif',
  },
  RIGHT: {
    LEFT: 'https://cdn.imgchest.com/files/9d7ef1c2f661.gif',
    CENTRE: 'https://cdn.imgchest.com/files/6a4ec60a90a0.gif',
    RIGHT: 'https://cdn.imgchest.com/files/e5f98a53daf4.gif',
  },
};

const OLD_STOCK_SHOOTOUT_URLS = new Set([
  'https://cdn.imgchest.com/files/5cb54845c780.gif',
  'https://cdn.imgchest.com/files/28457c0396e1.gif',
  'https://cdn.imgchest.com/files/23bf98e5db40.gif',
  'https://cdn.imgchest.com/files/bdabd2a126c2.gif',
  'https://cdn.imgchest.com/files/eaba6a938c34.gif',
]);

export function isStockShootoutGifUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  if (OLD_STOCK_SHOOTOUT_URLS.has(url)) return true;
  for (const row of Object.values(PENALTY_COMBO_GIFS)) {
    if (Object.values(row).includes(url)) return true;
  }
  return false;
}

export function getPenaltyComboGifUrl(shotDir: ShootoutDirection, diveDir: ShootoutDirection): string {
  return PENALTY_COMBO_GIFS[shotDir][diveDir];
}

/** Permanent Spectra Backend ImgChest animated GIFs + distinct verified Tenor fallbacks. */
export const DEFAULT_GIF_URLS: Record<GifEventKey, string> = {
  kickoff: 'https://media.tenor.com/wIo3ymVJ2vgAAAAC/fc-bayern-fcbayernfcb.gif',
  kickoff_mid: 'https://media.tenor.com/3lrSJkVvdEQAAAAC/hcafc-hull.gif',
  kickoff_def: 'https://media.tenor.com/VHUPKBI_vr4AAAAC/football-tiki-taka.gif',
  dribble: 'https://cdn.imgchest.com/files/380b0be8700e.gif',
  dribble_shot: 'https://cdn.imgchest.com/files/363c12c75436.gif',
  dribble_shot_save: 'https://cdn.imgchest.com/files/105d19fdd6de.gif',
  keep: 'https://cdn.imgchest.com/files/72353fec94dd.gif',
  keep_hold: 'https://cdn.imgchest.com/files/a2aa91f0f347.gif',
  steam_through: 'https://media.tenor.com/uHi4kNmP4LMAAAAC/gareth-bale-soccer.gif',
  through_pass: 'https://media.tenor.com/VxnxY1uYra4AAAAC/debruyne-soccer.gif',
  through_pass_to_def: 'https://media.tenor.com/T786Y0Z6uIYAAAAM/farid-boulaya-boulaya.gif',
  pass_to_atk: 'https://media.tenor.com/TIYtFGsgs9YAAAAC/cancelo-sterling.gif',
  pass_to_mid: 'https://cdn.imgchest.com/files/8e3080ce245b.gif',
  pass_to_def: 'https://media.tenor.com/fEtDSzck7H0AAAAC/modric-futbol.gif',
  long_pass_to_atk: 'https://cdn.imgchest.com/files/3f6ccb793b24.gif',
  pass_back: 'https://cdn.imgchest.com/files/210bfcb6438f.gif',
  pass_right: 'https://cdn.imgchest.com/files/f5386d1adde2.gif',
  pass_left: 'https://cdn.imgchest.com/files/453a67ac3b1f.gif',
  whip_cross: 'https://cdn.imgchest.com/files/cd877f3ff676.gif',
  shot_clear: 'https://cdn.imgchest.com/files/b3144fe8e617.gif',
  pass: 'https://i.imgur.com/5pAPv8N.gif',
  tackle_win: 'https://media.tenor.com/i214LqaviQ4AAAAC/theo-hernandez-felipe-anderson.gif',
  foul_card: 'https://media.tenor.com/AZCrUmmqAjwAAAAC/mateu-lahoz-football.gif',
  interception: 'https://media.tenor.com/iqsVZ_MwAwYAAAAC/bayern20-joshuakimmich.gif',
  corner_interception: 'https://cdn.imgchest.com/files/b88536d85874.gif',
  possession_forfeited_def: 'https://i.imgur.com/oWjOAvo.gif',
  possession_forfeited_atk: 'https://i.imgur.com/LcfVzTM.gif',
  long_shot: 'https://cdn.imgchest.com/files/01a648371d87.gif',
  longshot_save: 'https://cdn.imgchest.com/files/734e258a2a5d.gif',
  timed_shot: 'https://media.tenor.com/1il07un_vfUAAAAC/messi-zidane-zidanemessi.gif',
  shot: 'https://media.tenor.com/90Cw2kauss8AAAAC/ronaldo-cristiano.gif',
  shot_missed: 'https://media.tenor.com/BKGCMPIQEJ8AAAAC/torres-miss-open-goal.gif',
  kicking: 'https://media.tenor.com/zZboTag7v1EAAAAC/kicking-inter-miami-cf.gif',
  corner_wasted: 'https://media.tenor.com/VaHdMDWkuvgAAAAC/sml-miss-net.gif',
  corner_afk_skip: 'https://media.tenor.com/Z0BiHhYJN-oAAAAC/benjammins-missed-goal.gif',
  shootout_afk_miss: 'https://media.tenor.com/qM7CJ3JT5DcAAAAM/bruno-fernandes-bruno-fernandes-fail-penalty.gif',
  shootout_afk_goal: 'https://cdn.imgchest.com/files/5cb54845c780.gif',
  free_kick_taken: 'https://media.tenor.com/t4-ud4BwnoIAAAAC/lionel-messi-10.gif',
  free_kick_cross: 'https://media.tenor.com/_6y0K_O-wlUAAAAC/pedro-lima-cross.gif',
  free_kick_cross_cleared: 'https://media.tenor.com/feTVDpuwkmcAAAAC/niklas-sule-goal-line-clearance.gif',
  free_kick_save: 'https://media.tenor.com/69hCbLjQSbIAAAAC/courtois-best-save.gif',
  free_kick: 'https://cdn.imgchest.com/files/d1440f4db70f.gif',
  free_kick_header_goal: 'https://media.tenor.com/gXN5jPbwJR0AAAAC/ronaldo-flying-head-juventas-goal.gif',
  penalty: 'https://media.tenor.com/vrcQQ9GceNQAAAAC/ronaldo-ronaldo-penalty.gif',
  penalty_save: 'https://cdn.imgchest.com/files/2ba48d4abf86.gif',
  shootout_kick: 'https://media.tenor.com/xbhxhm0IsycAAAAC/soccer-football.gif',
  shootout_goal: 'https://media.tenor.com/9wI2ubIr2iwAAAAC/qpr-queens-park-rangers.gif',
  shootout_save: 'https://media.tenor.com/xwrkxCUcg8QAAAAC/jose-sa-penalty.gif',
  shootout_left_goal: 'https://cdn.imgchest.com/files/80851f1cb5e4.gif',
  shootout_left_miss: 'https://cdn.imgchest.com/files/eed90cc4cf4d.gif',
  shootout_centre_goal: 'https://cdn.imgchest.com/files/28457c0396e1.gif',
  shootout_centre_miss: 'https://cdn.imgchest.com/files/a534902ae81c.gif',
  shootout_right_goal: 'https://cdn.imgchest.com/files/9d7ef1c2f661.gif',
  shootout_right_miss: 'https://cdn.imgchest.com/files/e5f98a53daf4.gif',
  corner: 'https://media.tenor.com/NTkf_YOZLtIAAAAd/corner-kick-major-league-soccer.gif',
  corner_crossed: 'https://cdn.imgchest.com/files/39f7d787a744.gif',
  corner_cleared: 'https://media.tenor.com/9TfkmRpcqB0AAAAM/arsenal-what-a-save.gif',
  corner_header: 'https://media.tenor.com/jrFf53IBzHsAAAAd/diving-header-goal-preston-judd.gif',
  save: 'https://media.tenor.com/0HF7-ZctjM8AAAAd/marteen-paes-marteenpaes.gif',
  corner_save: 'https://c.tenor.com/pvffauawiTAAAAAd/tenor.gif',
  dribble_shot_corner: 'https://c.tenor.com/3ajBpmDct-MAAAAd/tenor.gif',
  goal: 'https://media.tenor.com/1Bmneu7Ab0EAAAAd/lionel-messi-messi.gif',
  long_shot_goal: 'https://c.tenor.com/4vuqOPy2130AAAAd/tenor.gif',
  timed_shot_goal: 'https://c.tenor.com/4AgItMgsE5wAAAAd/tenor.gif',
  halftime: 'https://media.tenor.com/KEmjFeqjyo8AAAAC/wosogifs-stephanie-frappart.gif',
  fulltime: 'https://media.tenor.com/U4np9ntz4-MAAAAC/final-whistle.gif',
  toss: 'https://media.tenor.com/kzcBEKPPy3MAAAAC/coin-toss.gif',
  sub: 'https://media.tenor.com/e9iPxHbgWjoAAAAC/substituicao-replacement.gif',
  yeet: 'https://media.tenor.com/evi3bApSmpoAAAAC/red-card-referee.gif',
};

/** Populate unset GIF slots with curated defaults without overwriting custom entries. */
export async function seedMissingDefaultGifs(
  store: IMatchStore,
  guildId: string,
  updatedBy: string,
): Promise<number> {
  const existing = await store.listGifs(guildId);
  let added = 0;
  for (const [key, url] of Object.entries(DEFAULT_GIF_URLS) as Array<[GifEventKey, string]>) {
    if (!existing[key]) {
      await store.setGif(guildId, key, url, updatedBy);
      added++;
    }
  }
  return added;
}

/** Upgrade old stock Tenor defaults to Spectra ImgChest GIFs cleanly while preserving custom admin URLs. */
export async function upgradeStockTenorGifs(
  store: IMatchStore,
  guildId: string,
  updatedBy: string,
): Promise<number> {
  const existing = await store.listGifs(guildId);
  let updated = 0;
  for (const [key, url] of Object.entries(DEFAULT_GIF_URLS) as Array<[GifEventKey, string]>) {
    const cur = existing[key];
    const isMedia1 = Boolean(cur?.startsWith('https://media1.tenor.com/'));
    const isBrokenView = Boolean(cur?.startsWith('https://tenor.com/view/'));
    const isTempScratch = Boolean(cur && /ezgif\.com\/tmp\//i.test(cur));
    const isOldFulltime = key === 'fulltime' && cur?.includes('ikuwtCBQNxYAAAAC/real-madrid.gif');
    const isOldShootout = key.startsWith('shootout_') && Boolean(cur && cur !== url && OLD_STOCK_SHOOTOUT_URLS.has(cur));
    if (!cur || isMedia1 || isBrokenView || isTempScratch || isOldFulltime || isOldShootout || (cur.startsWith('https://media.tenor.com/') && url.startsWith('https://cdn.imgchest.com/'))) {
      await store.setGif(guildId, key, url, updatedBy);
      updated++;
    }
  }
  return updated;
}
