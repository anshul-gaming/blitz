import type { MatchVenueInfo } from '../types/fiveVfive.js';
import type { MatchState } from '../types/match.js';

export const LOBBY_TIMEOUT_MS = 16 * 60 * 1000;
export const LOBBY_WARNING_MS = 13 * 60 * 1000;

interface StadiumEntry {
  stadium: string;
  aliases: readonly string[];
}

const STADIUM_ENTRIES: readonly StadiumEntry[] = [
  { stadium: 'Wembley Stadium, England', aliases: ['wembley', 'wembley stadium'] },
  { stadium: 'Santiago Bernabeu, Spain', aliases: ['santiago bernabeu', 'bernabeu', 'real madrid'] },
  { stadium: 'Spotify Camp Nou, Spain', aliases: ['spotify camp nou', 'camp nou', 'fc barcelona', 'barcelona'] },
  { stadium: 'San Siro, Italy', aliases: ['san siro', 'giuseppe meazza', 'ac milan', 'inter milan'] },
  { stadium: 'Allianz Stadium (Turin), Italy', aliases: ['allianz stadium', 'juventus stadium', 'juventus', 'turin'] },
  { stadium: 'Allianz Arena, Germany', aliases: ['allianz arena', 'bayern munich', 'fc bayern', 'bayern'] },
  { stadium: 'Anfield, England', aliases: ['anfield', 'liverpool'] },
  { stadium: 'Signal Iduna Park, Germany', aliases: ['signal iduna park', 'signal iduna', 'westfalenstadion', 'borussia dortmund', 'dortmund'] },
  { stadium: 'Parc des Princes, France', aliases: ['parc des princes', 'paris saint germain', 'psg'] },
  { stadium: 'Old Trafford, England', aliases: ['old trafford', 'manchester united', 'man united', 'man utd'] },
  { stadium: 'Etihad Stadium, England', aliases: ['etihad stadium', 'etihad', 'manchester city', 'man city'] },
  { stadium: 'Emirates Stadium, England', aliases: ['emirates stadium', 'emirates', 'arsenal'] },
  { stadium: 'Stamford Bridge, England', aliases: ['stamford bridge', 'chelsea'] },
  { stadium: 'Tottenham Hotspur Stadium, England', aliases: ['tottenham hotspur stadium', 'tottenham hotspur', 'tottenham', 'spurs'] },
  { stadium: 'Metropolitano Stadium, Spain', aliases: ['metropolitano stadium', 'metropolitano', 'atletico madrid', 'atletico'] },
  { stadium: 'Stadio Olimpico, Italy', aliases: ['stadio olimpico', 'olimpico', 'as roma', 'lazio'] },
  { stadium: 'Johan Cruyff Arena, Netherlands', aliases: ['johan cruyff arena', 'johan cruyff', 'cruyff arena', 'ajax'] },
  { stadium: 'Estádio da Luz, Portugal', aliases: ['estadio da luz', 'da luz', 'benfica'] },
];

export const ALL_STADIUMS = STADIUM_ENTRIES.map((e) => e.stadium);
const STADIUMS = ALL_STADIUMS;

const PITCHES = [
  'Fast, Firm, and Dry',
  'Lush and Immaculate',
  'Slick Turf',
  'Compact and Quick',
];

const WEATHERS = [
  { label: 'Sunny', minC: 24, maxC: 33 },
  { label: 'Sunny', minC: 25, maxC: 32 },
  { label: 'Sunny', minC: 23, maxC: 31 },
  { label: 'Clear Night', minC: 14, maxC: 21 },
  { label: 'Cool Breeze', minC: 16, maxC: 22 },
  { label: 'Overcast', minC: 17, maxC: 23 },
];

const REFEREES = [
  'Howard Webb',
  'Daniele Orsato',
  'Pierluigi Collina',
  'Michael Oliver',
  'Szymon Marciniak',
];

function normalizeChannelTokens(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function resolveStadiumNameForChannel(channelName?: string): string | null {
  if (!channelName) return null;
  const hay = ` ${normalizeChannelTokens(channelName)} `;
  if (hay.trim().length < 2) return null;
  for (const entry of STADIUM_ENTRIES) {
    if (entry.aliases.some((alias) => hay.includes(` ${alias} `))) {
      return entry.stadium;
    }
  }
  return null;
}

export function pickRandomVenue(randomFn: () => number = Math.random, channelName?: string): MatchVenueInfo {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(randomFn() * arr.length) % arr.length]!;
  const weather = pick(WEATHERS);
  const tempC = weather.minC + Math.floor(randomFn() * (weather.maxC - weather.minC + 1));
  return {
    stadium: resolveStadiumNameForChannel(channelName) ?? pick(STADIUMS),
    pitch: pick(PITCHES),
    weather: weather.label,
    tempC,
    referee: pick(REFEREES),
  };
}

export function computePossessionPercentages(match: MatchState): { t1: number; t2: number } {
  const raw1 = match.possessionTurns?.[1] ?? 0;
  const raw2 = match.possessionTurns?.[2] ?? 0;
  const total = raw1 + raw2;
  if (total <= 0) return { t1: 50, t2: 50 };
  const t1 = Math.round((raw1 / total) * 100);
  return { t1, t2: 100 - t1 };
}

export function getLobbyRemainingMs(match: MatchState, now = Date.now()): number {
  const elapsed = Math.max(0, now - match.createdAt);
  return Math.max(0, LOBBY_TIMEOUT_MS - elapsed);
}

export function formatMinutesSeconds(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}
