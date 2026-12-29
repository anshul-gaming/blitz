import { EXTRA_TIME_HALF_TURN, HALFTIME_TURN, SLOT_MAPPING, TOTAL_TURNS, oppositeTeam } from './constants.js';
import { FIVE_V_FIVE_ET_HALF_TURN, FIVE_V_FIVE_HALFTIME_TURN, FIVE_V_FIVE_TOTAL_TURNS } from './fiveVfiveTables.js';
import { getNextSlotMeta5v5, getRequiredPlayerCount, is5v5Match } from './fiveVfiveEngine.js';
import { pruneNonSlotStats } from './matchStats.js';
import { pickRandomVenue } from './venueHelper.js';
import { createWeatherCycleForVenue } from './weatherEngine.js';
import {
  ensureStats,
  findPlayerSlot,
  getActorCaptainTeam,
  getPlayerCount,
  getSlot,
  getTeamCaptain,
  pushEvent,
  type UserIdentity,
} from './matchUtils.js';
import type { TeamSize } from '../types/fiveVfive.js';
import type { DesignTheme, EngineResult, GameMode, MatchState, MatchType, SlotNumber, TeamId, ViewMode } from '../types/match.js';

export function createMatch(params: {
  id: string;
  guildId: string;
  channelId: string;
  channelName?: string;
  hostId: string;
  mode?: GameMode;
  matchType?: MatchType;
  tournamentKind?: 'pending' | 'casual' | 'official';
  tournamentName?: string | null;
  teamSize?: TeamSize;
  design?: DesignTheme;
  viewMode?: ViewMode;
  now?: number;
}): MatchState {
  const now = params.now ?? Date.now();
  const teamSize: TeamSize = params.teamSize ?? '3v3';
  const mode: GameMode = params.mode ?? 'Classic';
  const matchType: MatchType = params.matchType ?? (mode === 'Tournament' ? 'Tournament' : 'Casual');
  const matchVenue = pickRandomVenue(Math.random, params.channelName);
  return {
    id: params.id,
    guildId: params.guildId,
    channelId: params.channelId,
    mode,
    matchType,
    tournamentKind: params.tournamentKind,
    tournamentName: params.tournamentName ?? null,
    teamSize,
    formations: teamSize === '5v5' ? { 1: '2-2-1', 2: '2-2-1' } : undefined,
    design: params.design ?? 'modern',
    viewMode: params.viewMode ?? 'pc',
    hostId: params.hostId,
    status: 'LOBBY',
    subPhase: null,
    slots: {},
    teams: {
      1: { id: 1, name: 'Team 1', score: 0, captainPosition: 'ATK', defReturningTurns: 0 },
      2: { id: 2, name: 'Team 2', score: 0, captainPosition: 'ATK', defReturningTurns: 0 },
    },
    toss: { winnerTeam: null, choice: null, firstHalfKickoffTeam: null, secondHalfKickoffTeam: null },
    turn: 0,
    maxTurns: teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS,
    addedTime: { firstHalf: 1 + Math.floor(Math.random() * 3), secondHalf: 3 + Math.floor(Math.random() * 4) },
    halfTimeTriggered: false,
    kickoffTeam: null,
    duel: null,
    captainPick: null,
    shooting: null,
    saving: null,
    cornerPass: null,
    cornerIntercept: null,
    lastPasserUserId: null,
    lastPasserTeam: null,
    lastSidePassTeam: null,
    possessionTurns: { 1: 0, 2: 0 },
    matchVenue,
    weatherCycle: createWeatherCycleForVenue(matchVenue, teamSize),
    subbedOutUserIds: [],
    stats: {},
    eventLog: [],
    timeline: [],
    livescoreMessageId: null,
    activePromptMessageId: null,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
  };
}

export function joinMatch(match: MatchState, user: UserIdentity): EngineResult {
  if (match.status !== 'LOBBY') {
    return { ok: false, error: 'The match lobby is already full or has started.', events: [] };
  }
  if (findPlayerSlot(match, user.id)) {
    return { ok: false, error: 'You have already joined this match.', events: [] };
  }

  const req = getRequiredPlayerCount(match);
  const slotList: SlotNumber[] = is5v5Match(match) ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5, 6];
  let assignedSlot: SlotNumber | null = null;
  for (const num of slotList) {
    if (!match.slots[num]) {
      assignedSlot = num;
      break;
    }
  }
  if (!assignedSlot) return { ok: false, error: `The match is full (${req}/${req} players).`, events: [] };

  const meta = is5v5Match(match)
    ? getNextSlotMeta5v5(match, assignedSlot)
    : { ...SLOT_MAPPING[assignedSlot as 1 | 2 | 3 | 4 | 5 | 6], role5v5: undefined };

  match.slots[assignedSlot] = {
    slot: assignedSlot,
    team: meta.team,
    position: meta.position,
    role5v5: meta.role5v5,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    warningCard: false,
    wasSubbedIn: false,
  };
  ensureStats(match, user, meta.team);

  const count = getPlayerCount(match);
  const events: string[] = [];
  pushEvent(match, events, `⚽ **${user.displayName}** joined #${assignedSlot} [${count}/${req}]`);

  if (count === req) {
    match.status = 'READY';
    return { ok: true, events, triggeredLivescore: true, phaseChanged: true };
  }
  return { ok: true, events };
}

export function leaveMatch(match: MatchState, userId: string): EngineResult {
  const existing = findPlayerSlot(match, userId);
  if (!existing) return { ok: false, error: 'You are not in this match.', events: [] };
  const req = getRequiredPlayerCount(match);
  if (getPlayerCount(match) < req || match.status === 'LOBBY') {
    return { ok: false, error: `Until ${req} players join, no joined player can leave the game.`, events: [] };
  }
  if (match.status !== 'READY') {
    return { ok: false, error: 'Cannot leave after kickoff. Ask your captain to use `/sub`.', events: [] };
  }

  delete match.slots[existing.slot];
  if (match.turn === 0) delete match.stats[existing.userId];
  match.status = 'LOBBY';
  match.toss = { winnerTeam: null, choice: null, firstHalfKickoffTeam: null, secondHalfKickoffTeam: null };
  const events: string[] = [];
  pushEvent(match, events, `👋 **${existing.displayName}** left (${getPlayerCount(match)}/${req})`);
  return { ok: true, events, phaseChanged: true };
}

export function yeetMatch(match: MatchState, actorId: string, isServerAdmin: boolean, now = Date.now()): EngineResult {
  if (actorId !== match.hostId && !isServerAdmin) {
    return { ok: false, error: 'Only the host or a server admin can yeet the match.', events: [] };
  }
  if (match.status === 'FINISHED' || match.status === 'YEETED') {
    return { ok: false, error: 'Match is already over.', events: [] };
  }
  match.status = 'YEETED';
  match.subPhase = null;
  match.duel = null;
  match.captainPick = null;
  match.shooting = null;
  match.saving = null;
  match.cornerPass = null;
  match.cornerIntercept = null;
  match.finishedAt = now;
  const events: string[] = [];
  pushEvent(match, events, '💥 Match cancelled.');
  return { ok: true, events, phaseChanged: true };
}

export function performToss(match: MatchState, actorId: string, randomFn: () => number = Math.random, isOwner = false): EngineResult {
  if (match.tournamentKind === 'pending') {
    return { ok: false, error: 'Host must choose **Casual Match** or a **Tournament** on the `/create` message first.', events: [] };
  }
  const req = getRequiredPlayerCount(match);
  if (match.status !== 'READY') return { ok: false, error: `Toss requires ${req} players pre-kickoff.`, events: [] };
  if (actorId !== match.hostId && getActorCaptainTeam(match, actorId) === null && !isOwner) {
    return { ok: false, error: 'Only host or a captain can run `/toss`.', events: [] };
  }
  if (match.toss.choice !== null) return { ok: false, error: 'Toss already completed.', events: [] };
  if (match.toss.winnerTeam !== null) return { ok: false, error: 'Captain already needs to pick Centre/Side.', events: [] };

  const winnerTeam: TeamId = randomFn() < 0.5 ? 1 : 2;
  match.toss.winnerTeam = winnerTeam;
  const events: string[] = [];
  pushEvent(match, events, `🪙 **${match.teams[winnerTeam].name}** won the toss!`);
  return { ok: true, events, gifEvent: 'toss' };
}

export function chooseTossOption(match: MatchState, actorId: string, choice: 'CENTRE' | 'SIDE', isOwner = false): EngineResult {
  if (match.status !== 'READY' || !match.toss.winnerTeam || match.toss.choice !== null) {
    return { ok: false, error: 'Toss choice is not active.', events: [] };
  }
  const winnerTeam = match.toss.winnerTeam;
  const captain = getTeamCaptain(match, winnerTeam);
  if (actorId !== captain.userId && !isOwner) return { ok: false, error: `Only **${captain.displayName}** can choose.`, events: [] };

  match.toss.choice = choice;
  match.toss.firstHalfKickoffTeam = choice === 'CENTRE' ? winnerTeam : oppositeTeam(winnerTeam);
  match.toss.secondHalfKickoffTeam = oppositeTeam(match.toss.firstHalfKickoffTeam);
  const events: string[] = [];
  pushEvent(match, events, `🪙 **${captain.displayName}** picked **${choice === 'CENTRE' ? 'Centre' : 'Side'}**.`);
  return { ok: true, events };
}

export function startMatch(match: MatchState, actorId: string, now = Date.now(), isOwner = false): EngineResult {
  if (actorId !== match.hostId && !isOwner) return { ok: false, error: 'Host only.', events: [] };
  if (match.tournamentKind === 'pending') {
    return { ok: false, error: 'Host must choose **Casual Match** or a **Tournament** on the `/create` message first.', events: [] };
  }
  const req = getRequiredPlayerCount(match);
  if (match.status !== 'READY' || !match.toss.firstHalfKickoffTeam) {
    return { ok: false, error: `Need ${req} players and completed \`/toss\` before \`/start\`.`, events: [] };
  }
  pruneNonSlotStats(match);
  match.status = 'IN_PROGRESS';
  match.turn = 1;
  match.startedAt = now;
  match.kickoffTeam = match.toss.firstHalfKickoffTeam;
  match.subPhase = 'KICKOFF';
  const events: string[] = [];
  pushEvent(match, events, `📣 **Kick-Off (1')** • ${match.teams[match.kickoffTeam].name}`);
  return { ok: true, events, gifEvent: 'kickoff', actorUserId: getSlot(match, match.kickoffTeam, 'ATK').userId, phaseChanged: true };
}

export function submitKickoff(match: MatchState, actorId: string, choice: 'PASS_TO_MID' | 'PASS_TO_DEF'): EngineResult {
  if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'KICKOFF' || !match.kickoffTeam) {
    return { ok: false, error: 'Not at Kick-Off.', events: [] };
  }
  const kickoffTeam = match.kickoffTeam;
  const atk = getSlot(match, kickoffTeam, 'ATK');
  if (actorId !== atk.userId) return { ok: false, error: `Only **${atk.displayName}** can kick off.`, events: [] };

  match.lastPasserUserId = null;
  match.lastPasserTeam = null;
  match.kickoffTeam = null;
  match.subPhase = 'DUEL';
  const isMid = choice === 'PASS_TO_MID';
  match.duel = {
    kind: isMid ? 'MID_VS_MID' : 'DEF_VS_ATK',
    possessingTeam: kickoffTeam,
    possessionRole: isMid ? 'MID' : 'DEF',
    facingRole: isMid ? 'MID' : 'ATK',
    keepUpgrade: null,
    possessionChoice: null,
    facingChoice: null,
  };
  const events: string[] = [];
  pushEvent(match, events, `⚽ **${atk.displayName}** → **${isMid ? 'Pass to MID' : 'Pass to DEF'}**`);
  return { ok: true, events, gifEvent: isMid ? 'kickoff_mid' : 'kickoff_def', actorUserId: atk.userId, phaseChanged: true };
}

export function agreeHalftimeResume(match: MatchState, actorId: string): EngineResult {
  if (match.status !== 'HALFTIME') return { ok: false, error: 'Not at Half-Time or Extra Time break.', events: [] };
  const capTeam = getActorCaptainTeam(match, actorId);
  if (!capTeam) return { ok: false, error: 'Only Team Captains can vote Ready here (Host can use Force Resume).', events: [] };
  match.halfTimeReady ??= { 1: getTeamCaptain(match, 1).userId.startsWith('bot_'), 2: getTeamCaptain(match, 2).userId.startsWith('bot_') };
  match.halfTimeReady[capTeam] = true;
  if (match.halfTimeReady[1] && match.halfTimeReady[2]) return resumeSecondHalf(match);
  const label = match.halfTimeKind === 'ET_BREAK' ? 'Extra Time' : match.halfTimeKind === 'ET_HALFTIME' ? 'ET 2nd Half' : '2nd Half';
  const events: string[] = [];
  pushEvent(match, events, `✅ **${match.teams[capTeam].name}** Captain is ready for ${label} (**1/2**)!`);
  return { ok: true, events, phaseChanged: false };
}

export function resumeSecondHalf(match: MatchState): EngineResult {
  if (match.status !== 'HALFTIME') return { ok: false, error: 'Not at Half-Time or Extra Time break.', events: [] };
  const kind = match.halfTimeKind ?? 'HT';
  const is5v5 = is5v5Match(match);
  const firstKo = match.toss.firstHalfKickoffTeam ?? 1;
  const breakMeta = {
    ET_BREAK: { ko: firstKo, turn: (is5v5 ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS) + 1, label: "ET 1st Half (91'–105')" },
    ET_HALFTIME: { ko: oppositeTeam(firstKo), turn: (is5v5 ? FIVE_V_FIVE_ET_HALF_TURN : EXTRA_TIME_HALF_TURN) + 1, label: "ET 2nd Half (106'–120')" },
    HT: { ko: match.toss.secondHalfKickoffTeam ?? oppositeTeam(firstKo), turn: (is5v5 ? FIVE_V_FIVE_HALFTIME_TURN : HALFTIME_TURN) + 1, label: "2nd Half (46')" },
  }[kind];
  match.status = 'IN_PROGRESS';
  match.halfTimeKind = undefined;
  match.turn = breakMeta.turn;
  match.kickoffTeam = breakMeta.ko;
  match.subPhase = 'KICKOFF';
  match.duel = null;
  match.halfTimeReady = undefined;
  match.halfTimeEndsAt = undefined;
  match.teams[1].defReturningTurns = 0;
  match.teams[2].defReturningTurns = 0;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;
  const events: string[] = [];
  pushEvent(match, events, `📣 **${breakMeta.label}** • ${match.teams[breakMeta.ko].name}`);
  return { ok: true, events, gifEvent: 'kickoff', actorUserId: getSlot(match, breakMeta.ko, 'ATK').userId, phaseChanged: true };
}
