/**
 * 1v1 threat audit between two sets (plan §4 threat-advisor/TeamAudit).
 * Uses max damage rolls both ways plus speed order in a crude turn simulation.
 * A heuristic — verdicts are advisory, and every number is a real calc that
 * can be reproduced in CalcView.
 */
import { autoField, autoFieldOptions, hitsBothFoes, speedOnField, type Terrain, type Weather } from './autoField';
import { championsMove, runCalc, toCalcPokemon } from './calc';
import { attackPriority } from './championsRules';
import type { ChampionsSet } from './types';

export interface BestMove {
  move: string;
  maxPercent: number;
}

/** One damaging move in a matchup, with the bracket it moves in on that field. */
export interface Hit extends BestMove {
  priority: number;
  /** turn 1 only: Fake Out, First Impression, Gale Wings (needs full HP) */
  once?: boolean;
  /** fails unless the foe attacks (Sucker Punch) or uses priority (Upper Hand) */
  guess?: boolean;
}

/** Field state that changes acting order (team archetypes live here). */
export interface AuditContext {
  gameType?: 'Doubles' | 'Singles';
  trickRoom?: boolean;
  myTailwind?: boolean;
  theirTailwind?: boolean;
  /** weather a teammate set (default: whatever the two mons bring themselves) */
  weather?: Weather;
  /** same for terrain */
  terrain?: Terrain;
}

export interface MatchupAudit {
  /** threat's best damaging move vs. mine (null = no damaging move known) */
  incoming: BestMove | null;
  /** my best damaging move vs. the threat */
  outgoing: BestMove | null;
  /** relative EFFECTIVE speed (tailwind, items, abilities, their weather) */
  speed: 'faster' | 'slower' | 'tie';
  mySpeed: number; // effective
  theirSpeed: number; // effective
  /** whether my set acts first under the given field (TR inverts; ties = false) */
  actsFirst: boolean;
  verdict: 'safe' | 'shaky' | 'loses';
  /** best move hitting both foes, each way (doubles; null = none) */
  outgoingSpread?: BestMove | null;
  incomingSpread?: BestMove | null;
  /** every damaging move each way; what priority blocks or raises is in here */
  outgoingHits?: Hit[];
  incomingHits?: Hit[];
}

const TURN_ONE = new Set<string>(['Fake Out', 'First Impression']);
const GUESS = new Set<string>(['Sucker Punch', 'Upper Hand']);

function bestMove(
  attacker: ReturnType<typeof toCalcPokemon>,
  attackerMoves: (string | undefined)[],
  defender: ReturnType<typeof toCalcPokemon>,
  gameType: 'Doubles' | 'Singles',
  ctx: AuditContext,
): { best: BestMove | null; spread: BestMove | null; hits: Hit[] } {
  const field = autoField(attacker, defender, gameType, ctx.weather, ctx.terrain);
  const hits: Hit[] = [];
  let best: BestMove | null = null;
  let spread: BestMove | null = null;
  for (const move of attackerMoves) {
    if (!move) continue;
    try {
      const r = runCalc(attacker, defender, move, field);
      const { move: m } = championsMove(move);
      if (r.maxPercent > 0) {
        const priority = attackPriority(attacker, m, field);
        hits.push({
          move,
          maxPercent: r.maxPercent,
          priority,
          ...(TURN_ONE.has(m.name) || (priority > 0 && attacker.hasAbility('Gale Wings') && m.priority <= 0) ? { once: true } : {}),
          ...(GUESS.has(m.name) ? { guess: true } : {}),
        });
      }
      if (r.maxPercent > 0 && (!best || r.maxPercent > best.maxPercent)) {
        best = { move, maxPercent: r.maxPercent };
      }
      if (gameType === 'Doubles' && r.maxPercent > (spread?.maxPercent ?? 0)) {
        if (hitsBothFoes(m, attacker, field.terrain)) spread = { move, maxPercent: r.maxPercent };
      }
    } catch {
      // unknown move in calc data — skip
    }
  }
  return { best, spread, hits };
}

const hitsToKO = (best: BestMove | null): number =>
  best && best.maxPercent > 0 ? Math.ceil(100 / best.maxPercent) : Infinity;

export function auditMatchup(
  mine: ChampionsSet,
  threat: ChampionsSet,
  ctx: AuditContext = {},
): MatchupAudit {
  const gameType = ctx.gameType ?? 'Doubles';
  const me = toCalcPokemon(mine, { formeName: mine.megaStone });
  const them = toCalcPokemon(threat, { formeName: threat.megaStone });

  const field = autoFieldOptions(me, them, ctx.weather, ctx.terrain);
  const mySpeed = speedOnField(me, field, ctx.myTailwind);
  const theirSpeed = speedOnField(them, field, ctx.theirTailwind);
  const speed = mySpeed > theirSpeed ? 'faster' : mySpeed < theirSpeed ? 'slower' : 'tie';

  // Trick Room inverts acting order; speed ties are treated as acting second.
  const actsFirst = ctx.trickRoom ? mySpeed < theirSpeed : mySpeed > theirSpeed;

  const { best: incoming, spread: incomingSpread, hits: incomingHits } = bestMove(them, threat.moves, me, gameType, ctx);
  const { best: outgoing, spread: outgoingSpread, hits: outgoingHits } = bestMove(me, mine.moves, them, gameType, ctx);

  const toKOMe = hitsToKO(incoming);
  const toKOThem = hitsToKO(outgoing);

  // Turn simulation: acting first means I win ties in hits-to-KO.
  const win =
    toKOThem !== Infinity && (actsFirst ? toKOThem <= toKOMe : toKOThem < toKOMe);

  let verdict: MatchupAudit['verdict'];
  if (win) {
    // Comfortable if I have a full hit of slack or they can't 2HKO me.
    verdict = toKOMe - toKOThem >= 1 || toKOMe >= 3 ? 'safe' : 'shaky';
  } else if (toKOThem !== Infinity && toKOThem - toKOMe <= 1) {
    verdict = 'shaky';
  } else {
    verdict = 'loses';
  }

  return {
    incoming, outgoing, speed, mySpeed, theirSpeed, actsFirst, verdict,
    outgoingSpread, incomingSpread, outgoingHits, incomingHits,
  };
}
