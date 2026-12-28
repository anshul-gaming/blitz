import { BASE_FIVE_SHOTS, FIRST_TIME_SHOTS } from './constants.js';
import { pushEvent } from './matchUtils.js';
import type { MatchVenueInfo, MatchWeatherCycle, TeamSize } from '../types/fiveVfive.js';
import type { MatchState, ShotContextKind } from '../types/match.js';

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

/** Adjusts shot placement menus while Rain is active: Dribble -2, Long Shot = 5, Timed Shot = 4. */
export function getWeatherAdjustedShotOptions(
  context: ShotContextKind,
  baseOptions: readonly string[],
  isRain: boolean,
): readonly string[] {
  if (!isRain) return baseOptions;
  if (context === 'ATK_DRIBBLE' || context === 'MID_DRIBBLE' || context === 'DEF_DRIBBLE') {
    return baseOptions.slice(0, Math.max(2, baseOptions.length - 2));
  }
  if (context === 'ATK_LONG_SHOT' || context === 'MID_LONG_SHOT' || context === 'DEF_LONG_SHOT') {
    return BASE_FIVE_SHOTS;
  }
  if (context === 'ATK_TIMED_SHOT') {
    return FIRST_TIME_SHOTS;
  }
  return baseOptions;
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
      '🌧️ **Weather Shift: Sunny → Rain!**\n*Wet pitch conditions — Dribble shots **-2**, Long Shot **5**, Timed Shot **4**.*',
    );
    return;
  }

  if (wc.rainEndTurn !== null && match.turn >= wc.rainEndTurn && venue.weather === 'Rain') {
    venue.weather = 'Sunny';
    venue.tempC = Math.max(24, wc.initialTempC);
    pushEvent(match, events, '☀️ **Weather Shift: Rain → Sunny!**\n*Skies clear — all shot options return to normal.*');
  }
}
