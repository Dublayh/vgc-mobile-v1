/**
 * How two of my mons, side by side, deal with ONE target: the part a 1v1
 * audit can't see. A short deterministic fight (three turns): each of mine
 * picks an opening action (attack, Fake Out, Follow Me, Tailwind, Trick Room,
 * Icy Wind, Helping Hand), then both attack. The target answers the opening
 * with whatever hurts us most, so a play only scores well if it holds up.
 *
 * That makes support worth what it does HERE: Fake Out is worth nothing into
 * a Ghost, redirection nothing against spread moves, Tailwind nothing when
 * we were already faster.
 *
 * Pure: damage comes from audits already made. My hits count at their average
 * roll, the target's at their maximum. The target's partner is unknown, so it
 * stands in as steady damage on whoever is worst off (PARTNER), and every
 * action spent on the target costs a little: the ideal answer takes one mon
 * and leaves the other free. Not modeled: Protect, switching, and secondary
 * effects.
 */
import type { DexLookup, DexMove } from '../../data/dex';
import type { Weather } from '../../engine/autoField';
import type { Hit, MatchupAudit } from '../../engine/threat';
import { accuracyIn } from '../draft/moveTuning';
import { isSpreadAttack, lands, passiveAnswer, priorityOf, type Actor } from '../draft/support';

export type ActKind = 'attack' | 'fakeOut' | 'redirect' | 'tailwind' | 'trickRoom' | 'slow' | 'helpingHand';

export interface Act {
  kind: ActKind;
  move: string;
  priority: number;
  /** average-roll damage to the target, % (0 for status moves) */
  dmg: number;
  acc: number;
  /** the user faints (Final Gambit, Explosion) */
  faints?: boolean;
}

/** One of my mons against one target, on one field. */
export interface Fighter {
  audit: MatchupAudit;
  /** openings worth trying */
  opening: Act[];
  /** what it attacks with after that */
  attacks: Act[];
  /** survives one KO from full HP */
  sash: boolean;
  /** multiplier on the target's physical damage (Intimidate) */
  intimidate: number;
  /** Rage Powder does nothing to this target */
  redirectFails: boolean;
}

export interface Foe {
  actor: Actor;
  sash: boolean;
  /** moves it can use, by name */
  moves: Map<string, DexMove>;
}

export interface PlayStep {
  turn: number;
  who: 0 | 1;
  move: string;
  kind: ActKind;
}

export interface PairPlay {
  /** 1 = clean KO before it acts … negative = it beats both */
  value: number;
  steps: PlayStep[];
  /** turn the target goes down (null = not within three turns) */
  koTurn: number | null;
  /** how many of the two it takes down first */
  lost: number;
}

const AVG_ROLL = 0.925;
const TURNS = 3;
const NO_KO = -0.4;
const KO_VALUE = [1, 0.75, 0.45];
const LOSS = 0.3;
const CHIP = 0.1;
/** % its unknown partner deals at the end of each turn, to our weaker mon */
const PARTNER = 40;
/** each action on the target after the first: the partner is left alone */
const EFFORT = 0.12;

const REDIRECT = new Set(['followme', 'ragepowder']);
const SLOW = new Set(['icywind', 'electroweb']);
const FAINTS = new Set(['finalgambit', 'explosion', 'selfdestruct', 'mistyexplosion', 'memento', 'healingwish']);

const holdsOn = (a: Actor) =>
  a.item === 'Focus Sash' || a.ability === 'Sturdy' || a.ability === 'Disguise';

export function toFoe(actor: Actor): Foe {
  return { actor, sash: holdsOn(actor), moves: new Map(actor.moves.map((m) => [m.name, m])) };
}

/** Charge moves that skip the charge in this weather. */
const chargesFree = (id: string, weather?: Weather) =>
  id === 'electroshot' ? weather === 'Rain' : id === 'solarbeam' || id === 'solarblade' ? weather === 'Sun' : false;

/** Multiplier on `target`'s physical damage from `by`'s Intimidate. */
function intimidated(target: Actor, by: Actor, lookup: DexLookup): number {
  if (by.ability !== 'Intimidate') return 1;
  const src = { move: null, via: 'Intimidate', carry: 1, onSet: true };
  const shrug = passiveAnswer('intimidate', target, by, src, { mySpeed: 0, theirSpeed: 0, outgoing: null }, lookup);
  if (!shrug) return 2 / 3;
  // Defiant and Contrary come out ahead; Competitive raises Sp. Atk, the rest ignore it.
  return target.ability === 'Defiant' || target.ability === 'Contrary' ? 1.5 : 1;
}

export function toFighter(me: Actor, foe: Foe, audit: MatchupAudit, lookup: DexLookup, weather?: Weather): Fighter {
  const t = foe.actor;
  const hitOf = new Map<string, Hit>((audit.outgoingHits ?? []).map((h) => [lookup.getMove(h.move)?.id ?? h.move, h]));
  const opening: Act[] = [];
  const attacks: Act[] = [];
  const cut = intimidated(me, t, lookup);
  for (const m of me.moves) {
    const hit = hitOf.get(m.id);
    const act = (kind: ActKind): Act => ({
      kind,
      move: m.name,
      // Sucker Punch only works if it attacks: don't build a plan on the priority.
      priority: hit?.guess ? 0 : (hit?.priority ?? priorityOf(me, m)),
      // A turn spent charging or recharging is half the damage.
      dmg:
        (hit?.maxPercent ?? 0) *
        AVG_ROLL *
        (m.category === 'Physical' ? cut : 1) *
        (m.drawback && !FAINTS.has(m.id) && !chargesFree(m.id, weather) ? 0.5 : 1),
      acc: accuracyIn(m, weather),
      ...(FAINTS.has(m.id) ? { faints: true } : {}),
    });
    if (m.id === 'fakeout') {
      // No damage recorded = the target is immune or priority is blocked.
      if (hit && lands(me, m, t)) opening.push(act('fakeOut'));
      continue;
    }
    if (hit) (hit.once ? opening : attacks).push(act('attack'));
    if (hit && SLOW.has(m.id) && lands(me, m, t)) opening.push(act('slow'));
    if (REDIRECT.has(m.id)) opening.push(act('redirect'));
    if (m.id === 'tailwind') opening.push(act('tailwind'));
    if (m.id === 'trickroom') opening.push(act('trickRoom'));
    if (m.id === 'helpinghand') opening.push(act('helpingHand'));
  }
  return {
    audit,
    opening: [...opening, ...attacks],
    attacks,
    sash: holdsOn(me),
    intimidate: intimidated(t, me, lookup),
    redirectFails:
      me.moves.some((m) => m.id === 'ragepowder') && (t.types.includes('Grass') || t.ability === 'Overcoat'),
  };
}

/** The target's move for a turn: `at` null = a spread move, hits both. */
interface FoeAct {
  move: string;
  priority: number;
  at: 0 | 1 | null;
  dmg: [number, number];
  flinch: boolean;
}

function foeActs(pair: [Fighter, Fighter], foe: Foe, intimidate: number): FoeAct[] {
  const table = new Map<string, [Hit | undefined, Hit | undefined]>();
  pair.forEach((f, k) => {
    for (const h of f.audit.incomingHits ?? []) {
      const row = table.get(h.move) ?? [undefined, undefined];
      row[k] = h;
      table.set(h.move, row);
    }
  });
  const out: FoeAct[] = [];
  for (const [move, row] of table) {
    const m = foe.moves.get(move);
    const factor = m?.category === 'Physical' ? intimidate : 1;
    const dmg = row.map((h) => (h?.maxPercent ?? 0) * factor) as [number, number];
    const priority = Math.max(row[0]?.priority ?? -9, row[1]?.priority ?? -9);
    const flinch = m?.id === 'fakeout';
    if (m && isSpreadAttack(m)) out.push({ move, priority, at: null, dmg, flinch });
    else for (const at of [0, 1] as const) if (row[at]) out.push({ move, priority, at, dmg, flinch });
  }
  return out;
}

/** What it does once the opening is over: a KO if it has one, else the most damage. */
function greedy(acts: FoeAct[], hp: number[]): FoeAct | null {
  let best: FoeAct | null = null;
  let top = 0;
  for (const a of acts) {
    if (a.flinch) continue;
    let score = 0;
    for (const k of [0, 1] as const) {
      if (hp[k] <= 0 || (a.at !== null && a.at !== k)) continue;
      score += Math.min(a.dmg[k], hp[k]) + (a.dmg[k] >= hp[k] ? 100 : 0);
    }
    if (score > top) [best, top] = [a, score];
  }
  return best;
}

function strike(attacks: Act[], hp: number): Act | null {
  let best: Act | null = null;
  const rank = (a: Act) => (a.dmg >= hp ? 1000 + a.priority * 10 : a.dmg) * a.acc;
  for (const a of attacks) if (!best || rank(a) > rank(best)) best = a;
  return best;
}

function fight(
  pair: [Fighter, Fighter],
  foe: Foe,
  open: [Act | null, Act | null],
  reply: FoeAct | null,
  acts: FoeAct[],
): PairPlay {
  const hp = [100, 100];
  let foeHp = 100;
  let foeActed = false;
  let tailwind = false;
  let trickRoom = false;
  let slowed = 1;
  let sure = 1;
  let koTurn: number | null = null;
  let spent = 0;
  const steps: PlayStep[] = [];

  for (let turn = 1; turn <= TURNS && koTurn === null && hp[0] + hp[1] > 0; turn++) {
    const mine = turn === 1 ? open : ([strike(pair[0].attacks, foeHp), strike(pair[1].attacks, foeHp)] as const);
    const theirs = turn === 1 ? reply : greedy(acts, hp);
    const flinched = [false, false];
    let foeFlinched = false;
    let redirector: 0 | 1 | null = null;
    let helped = 1;
    const done = [false, false, false];
    const roomUp = trickRoom; // Trick Room starts mattering next turn

    // Speed can change mid-turn (Tailwind, Icy Wind), so pick the next one each time.
    for (let n = 0; n < 3 && koTurn === null; n++) {
      let next = -1;
      const speed = (k: number, other: 0 | 1 = 0) => {
        const v =
          k === 2 ? pair[other].audit.theirSpeed * slowed : pair[k].audit.mySpeed * (tailwind ? 2 : 1);
        return roomUp ? -v : v;
      };
      const prio = (k: number) => (k === 2 ? theirs?.priority : mine[k]?.priority) ?? -99;
      for (let k = 0; k < 3; k++) {
        if (done[k] || (k < 2 && hp[k] <= 0)) continue;
        if (next < 0) {
          next = k;
          continue;
        }
        const d = prio(k) - prio(next);
        // Speed ties go to the target.
        if (d > 0 || (d === 0 && (k === 2 ? speed(2, next as 0 | 1) >= speed(next) : speed(k) > speed(next)))) next = k;
      }
      if (next < 0) break;
      done[next] = true;

      if (next === 2) {
        if (!theirs || foeFlinched) continue;
        foeActed = true;
        const targets = theirs.at === null ? [0, 1] : [redirector !== null && hp[redirector] > 0 ? redirector : theirs.at];
        for (const k of targets) {
          if (hp[k] <= 0) continue;
          const d = theirs.dmg[k];
          hp[k] = hp[k] === 100 && d >= 100 && pair[k].sash ? 1 : Math.max(0, hp[k] - d);
          if (theirs.flinch && d > 0) flinched[k] = true;
        }
        continue;
      }
      const act = mine[next];
      if (!act || flinched[next]) continue;
      steps.push({ turn, who: next as 0 | 1, move: act.move, kind: act.kind });
      switch (act.kind) {
        case 'fakeOut':
          foeFlinched = true;
          break;
        case 'redirect':
          if (!pair[next].redirectFails) redirector = next as 0 | 1;
          break;
        case 'tailwind':
          tailwind = true;
          break;
        case 'trickRoom':
          trickRoom = true;
          break;
        case 'slow':
          slowed = 2 / 3;
          break;
        case 'helpingHand':
          helped = 1.5;
          break;
      }
      if (act.dmg > 0) {
        spent++;
        const d = act.dmg * helped;
        sure *= act.acc;
        foeHp = foeHp === 100 && d >= 100 && foe.sash ? 1 : foeHp - d;
        if (foeHp <= 0) koTurn = turn;
      }
      if (act.faints) hp[next] = 0;
    }
    if (koTurn === null) {
      // Redirection draws the partner's attack as well.
      const k =
        redirector !== null && hp[redirector] > 0
          ? redirector
          : hp[1] <= 0 || (hp[0] > 0 && hp[0] <= hp[1])
            ? 0
            : 1;
      hp[k] = Math.max(0, hp[k] - PARTNER);
    }
  }
  const lost = hp.filter((h) => h <= 0).length;
  const chip = hp.reduce((s, h) => s + (h > 0 ? (100 - h) / 100 : 0), 0);
  let value = koTurn ? KO_VALUE[koTurn - 1] : NO_KO;
  if (koTurn === 1 && foeActed) value -= 0.05;
  value -= LOSS * lost + CHIP * chip + EFFORT * Math.max(0, spent - 1);
  // A plan that leans on inaccurate moves is worth less.
  value -= 0.5 * (1 - sure);
  return { value, steps, koTurn, lost };
}

/** The best opening for this pair, judged by the target's best reply to it. */
export function pairPlay(a: Fighter, b: Fighter, foe: Foe): PairPlay {
  const pair: [Fighter, Fighter] = [a, b];
  const acts = foeActs(pair, foe, Math.min(a.intimidate, b.intimidate) < 1
    ? a.intimidate * b.intimidate
    : Math.max(a.intimidate, b.intimidate));
  let best: PairPlay | null = null;
  for (const x of a.opening.length ? a.opening : [null]) {
    for (const y of b.opening.length ? b.opening : [null]) {
      let worst: PairPlay | null = null;
      for (const reply of acts.length ? acts : [null]) {
        const r = fight(pair, foe, [x, y], reply, acts);
        if (!worst || r.value < worst.value) worst = r;
        if (best && worst.value <= best.value) break; // already worse than what we have
      }
      if (worst && (!best || worst.value > best.value)) best = worst;
    }
  }
  return best!;
}
