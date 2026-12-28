import { createMatch, joinMatch, type UserIdentity } from '../src/engine/stateMachine.js';

export function makeUser(id: string): UserIdentity {
  return { id, username: `user_${id}`, displayName: `Player_${id}` };
}

export function createFullMatch(hostId = 'u1') {
  const match = createMatch({
    id: 'm1',
    guildId: 'g1',
    channelId: 'c1',
    hostId,
  });
  for (let i = 1; i <= 6; i++) {
    joinMatch(match, makeUser(`u${i}`));
  }
  return match;
}
