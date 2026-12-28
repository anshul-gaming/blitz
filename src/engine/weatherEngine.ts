import { pushEvent } from './matchUtils.js';
import type { MatchVenueInfo, MatchWeatherCycle, TeamSize } from '../types/fiveVfive.js';
import type { MatchState, ShotContextKind } from '../types/match.js';

const RAIN_SHOT_CAPS: Partial<Record<ShotContextKind, number>> = {
  ATK_DRIBBLE: 8,
  ATK_LONG_SHOT: 5,
  ATK_TIMED_SHOT: 4,
  MID_DRIBBLE: 5,
  MID_LONG_SHOT: 4,
  DEF_DRIBBLE: 5,
  DEF_LONG_SHOT: 4,
};

export function isRainingMatch(match: Pick<MatchState, 'matchVenue'>): boolean {
  return match.matchVenue?.weather === 'Rain';
}

export function createWeatherCycleForVenue(
  venue: MatchVenueInfo,
  teamSize: TeamSize = '3v3',
  randomFn: () => number = Math.random,
): MatchWeatherCycle {
  if (venue.weather !== 'Sunny') {
    return {
      initialWeather: venue.weather,
      initialTempC: venue.tempC,
      rainStartTurn: null,
      rainEndTurn: null,
      rainOccurred: false,
    };
  }
  const is5v5 = teamSize === '5v5';
  const rainStartTurn = is5v5 ? 6 + Math.floor(randomFn() * 5) : 4 + Math.floor(randomFn() * 4);
  const duration = is5v5 ? 7 + Math.floor(randomFn() * 4) : 5 + Math.floor(randomFn() * 3);
  return {
    initialWeather: venue.weather,
    initialTempC: venue.tempC,
    rainStartTurn,
    rainEndTurn: rainStartTurn + duration,
    rainOccurred: false,
  };
}

/** Adjusts shot placement menus while Rain is active: ATK 8/5/4, MID 5/4, DEF 5/4. */
export function getWeatherAdjustedShotOptions(
  context: ShotContextKind,
  baseOptions: readonly string[],
  isRain: boolean,
): readonly string[] {
  if (!isRain) return baseOptions;
  const cap = RAIN_SHOT_CAPS[context];
  return cap !== undefined ? baseOptions.slice(0, Math.min(cap, baseOptions.length)) : baseOptions;
}

/** Transitions match weather dynamically (Sunny -> Rain -> Sunny) as match turns progress. */
export function applyDynamicWeatherTick(match: MatchState, events: string[]): void {
  const venue = match.matchVenue;
  const wc = match.weatherCycle;
  if (!venue || !wc || match.status !== 'IN_PROGRESS') return;

  if (
    wc.rainStartTurn !== null &&
    !wc.rainOccurred &&
    match.turn >= wc.rainStartTurn &&
    (wc.rainEndTurn === null || match.turn < wc.rainEndTurn)
  ) {
    venue.weather = 'Rain';
    venue.tempC = Math.max(10, wc.initialTempC - 4);
    wc.rainOccurred = true;
    pushEvent(
      match,
      events,
      '🌧️ **Weather Shift: Sunny → Rain!**\n*Wet pitch conditions — ATK: **8/5/4** • MID: **5/4** • DEF: **5/4** shot options.*',
    );
    return;
  }

  if (wc.rainEndTurn !== null && match.turn >= wc.rainEndTurn && venue.weather === 'Rain') {
    venue.weather = 'Sunny';
    venue.tempC = Math.max(24, wc.initialTempC);
    pushEvent(match, events, '☀️ **Weather Shift: Rain → Sunny!**\n*Skies clear — all shot options return to normal.*');
  }
}
