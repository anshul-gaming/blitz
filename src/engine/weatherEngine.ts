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

/** Rain never reduces shot placement menus; kept as passthrough hook for compatibility. */
export function getWeatherAdjustedShotOptions(
  _context: ShotContextKind,
  baseOptions: readonly string[],
  _isRain: boolean,
): readonly string[] {
  return baseOptions;
}

/** True when Rain's Slippery Gloves causes Try #2+ saves to spill behind for a Corner Kick. */
export function shouldRainSpillSaveToCorner(
  match: Pick<MatchState, 'matchVenue'>,
  attempt: number,
  context: ShotContextKind,
): boolean {
  return isRainingMatch(match) && attempt >= 2 && context !== 'PENALTY';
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
      '🌧️ **Weather Shift: Sunny → Rain!**\n*Slippery Gloves — shot options stay normal, but **Try #2 saves** also spill for a **Corner Kick**!*',
    );
    return;
  }

  if (wc.rainEndTurn !== null && match.turn >= wc.rainEndTurn && venue.weather === 'Rain') {
    venue.weather = 'Sunny';
    venue.tempC = Math.max(24, wc.initialTempC);
    pushEvent(
      match,
      events,
      '☀️ **Weather Shift: Rain → Sunny!**\n*Gloves dry out — back to normal (Corner Kick on final Try #3 save).*',
    );
  }
}
