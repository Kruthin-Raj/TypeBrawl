import type { GameMode, Player } from './types.js';

// Best player first. Hot Potato hands out words at random, so it ranks by survival only:
// most lives left, then whoever was knocked out latest. Every other mode ranks by score.
export function rankPlayers(players: Player[], mode: GameMode): Player[] {
  return [...players].sort((a, b) =>
    mode === 'bomb-pass'
      ? b.lives - a.lives || (b.eliminatedRound ?? 0) - (a.eliminatedRound ?? 0)
      : b.score - a.score
  );
}
