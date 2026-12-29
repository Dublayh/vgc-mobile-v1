/**
 * Support moves and what stops them: the part of a doubles game plan a 1v1
 * damage audit can't see. Rules, not opinions: every answer respects
 * priority brackets (Prankster / Gale Wings included), Speed order from the
 * matchup audit, and the immunities that make the "obvious" answer fail
 * (Prankster Taunt into Dark types, Fake Out into Ghosts, powder into Grass…).
 *
 * All pure. `Actor` is a set resolved against the dex; `Duel` is the audit of
 * one pair from the ANSWERING mon's side, on a neutral field.
 */
import type { DexLookup, DexMove } from '../../data/dex';
import { nominalPower } from '../../data/movePower';
import type { UsageLookup } from '../../data/usage';
import type { FieldState } from '../../engine/autoField';
import type { Hit, MatchupAudit } from '../../engine/threat';
import type { ChampionsSet } from '../../engine/types';

export type SupportKind =
  | 'tailwind'
  | 'trickRoom'
  | 'fakeOut'
  | 'redirection'
  | 'setup'
  | 'sleep'
  | 'speedDrop'
  | 'status'
  | 'screens'
  | 'disruption'
  | 'weather'
  | 'terrain'
  | 'intimidate'
  | 'spread'
  | 'priority';

export interface Actor {
  name: string;
  set: ChampionsSet;
  types: string[];
  ability: string;
  item: string;
  moves: DexMove[];
  learnset: Set<string>;
  /** move id → share of ladder sets (null = no ladder data) */
  shares: Map<string, number> | null;
}

export type Duel = Pick<MatchupAudit, 'mySpeed' | 'theirSpeed' | 'outgoing' | 'outgoingHits'>;

export function toActor(
  name: string,
  set: ChampionsSet,
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
): Actor {
  const sp = lookup.getSpecies(set.megaStone ?? set.species);
  const learnset = sp?.learnset.length ? sp.learnset : (lookup.getSpecies(set.species)?.learnset ?? []);
  const ladder = usage?.get(name)?.moves;
  return {
    name,
    set,
    types: sp?.types ?? [],
    ability: set.ability,
    item: set.item ?? '',
    moves: set.moves.map((m) => m && lookup.getMove(m)).filter((m): m is DexMove => !!m),
    learnset: new Set(learnset),
    shares: ladder
      ? new Map(ladder.map(([m, share]) => [lookup.getMove(m)?.id ?? m, Math.min(1, share)]))
      : null,
  };
}

/* --------------------------------------------------------------- sources */

const MOVES: Partial<Record<SupportKind, Set<string>>> = {
  tailwind: new Set(['tailwind']),
  trickRoom: new Set(['trickroom']),
  fakeOut: new Set(['fakeout']),
  redirection: new Set(['followme', 'ragepowder']),
  setup: new Set([
    'swordsdance', 'nastyplot', 'calmmind', 'dragondance', 'quiverdance', 'shellsmash', 'bellydrum',
    'bulkup', 'coil', 'shiftgear', 'clangoroussoul', 'noretreat', 'tidyup', 'growth', 'agility',
    'rockpolish', 'irondefense', 'cosmicpower', 'cottonguard', 'coaching', 'decorate', 'howl', 'curse',
  ]),
  sleep: new Set(['sleeppowder', 'hypnosis', 'yawn', 'sing']),
  speedDrop: new Set(['icywind', 'electroweb', 'bulldoze', 'rocktomb', 'scaryface', 'stringshot', 'cottonspore']),
  status: new Set(['thunderwave', 'willowisp', 'glare', 'nuzzle', 'stunspore', 'toxic']),
  screens: new Set(['auroraveil', 'reflect', 'lightscreen']),
  disruption: new Set(['taunt', 'encore', 'disable', 'imprison']),
  weather: new Set(['raindance', 'sunnyday', 'sandstorm', 'snowscape', 'chillyreception']),
  terrain: new Set(['electricterrain', 'grassyterrain', 'psychicterrain', 'mistyterrain']),
};
const ABILITIES: Partial<Record<SupportKind, Set<string>>> = {
  weather: new Set(['Drizzle', 'Drought', 'Sand Stream', 'Snow Warning']),
  terrain: new Set(['Electric Surge', 'Grassy Surge', 'Psychic Surge', 'Misty Surge']),
  intimidate: new Set(['Intimidate']),
};

export const isSpreadAttack = (m: DexMove) =>
  nominalPower(m) > 0 && (m.target === 'allAdjacentFoes' || m.target === 'allAdjacent');

/** One way a mon provides a kind of support. */
export interface Source {
  /** the move, or null when it is the ability */
  move: DexMove | null;
  via: string;
  /** odds the mon really carries it, given it is brought (0..1) */
  carry: number;
  /** on the set we predict, rather than just on some ladder sets */
  onSet: boolean;
}

/** Ladder share at which an off-set move is worth preparing for. */
const POSSIBLE = 0.1;

/**
 * How `a` provides `kind`. With `possible`, also moves its predicted set
 * lacks but a real share of the ladder runs (for opponents: we guess their
 * sets; your own are known).
 */
export function sourcesOf(a: Actor, kind: SupportKind, lookup: DexLookup, possible = false): Source[] {
  const out: Source[] = [];
  if (ABILITIES[kind]?.has(a.ability)) out.push({ move: null, via: a.ability, carry: 1, onSet: true });
  const matches = (m: DexMove) =>
    kind === 'spread' ? isSpreadAttack(m) : kind === 'priority' ? isPriorityAttack(a, m) : !!MOVES[kind]?.has(m.id);
  for (const m of a.moves) {
    if (!matches(m)) continue;
    const share = possible ? a.shares?.get(m.id) : 1;
    // A move tuned in for this matchup has no ladder share to go by.
    out.push({ move: m, via: m.name, carry: possible ? Math.max(share ?? 0, 0.5) : 1, onSet: true });
  }
  if (possible && kind !== 'spread' && a.shares) {
    for (const [id, share] of a.shares) {
      const m = lookup.getMove(id);
      if (m && share >= POSSIBLE && matches(m) && !a.moves.some((x) => x.id === id))
        out.push({ move: m, via: m.name, carry: share, onSet: false });
    }
  }
  return out.sort((x, y) => y.carry - x.carry);
}

/* ----------------------------------------------------------------- rules */

const PRIORITY_GUARD = new Set(['Armor Tail', 'Queenly Majesty', 'Dazzling']);
const NO_FLINCH = new Set(['Inner Focus', 'Shield Dust']);
const POWDER = new Set(['sleeppowder', 'stunspore', 'poisonpowder', 'ragepowder', 'cottonspore']);
const NO_SLEEP = new Set(['Insomnia', 'Vital Spirit', 'Sweet Veil', 'Purifying Salt', 'Comatose']);
const NO_SPEED_DROP = new Set(['Clear Body', 'White Smoke', 'Full Metal Body', 'Mirror Armor']);
const PUNISH_DROP = new Set(['Defiant', 'Competitive', 'Contrary']);
const NO_INTIMIDATE = new Set([
  ...NO_SPEED_DROP, 'Hyper Cutter', 'Inner Focus', 'Own Tempo', 'Oblivious', 'Scrappy', 'Guard Dog',
]);
const NO_TAUNT = new Set(['Oblivious', 'Aroma Veil']);
const MOLD_BREAKER = new Set(['Mold Breaker', 'Teravolt', 'Turboblaze']);

/** Priority bracket, with the abilities that shift it. */
export function priorityOf(a: Actor, m: DexMove): number {
  if (a.ability === 'Prankster' && m.category === 'Status') return m.priority + 1;
  if (a.ability === 'Gale Wings' && m.type === 'Flying') return m.priority + 1;
  if (m.id === 'grassyglide' && a.ability === 'Grassy Surge') return m.priority + 1;
  return m.priority;
}

/** Attacks that jump the Speed order (Fake Out is its own kind). Grassy Glide counts: a teammate can set the terrain. */
const isPriorityAttack = (a: Actor, m: DexMove) =>
  nominalPower(m) > 0 && m.id !== 'fakeout' && (priorityOf(a, m) > 0 || m.id === 'grassyglide');

/** Does `me` get `mine` off before `foe` uses `theirs` in the same turn? */
export function movesBefore(me: Actor, mine: DexMove, foe: Actor, theirs: DexMove, duel: Duel): boolean {
  const p = priorityOf(me, mine);
  const q = priorityOf(foe, theirs);
  return p !== q ? p > q : duel.mySpeed > duel.theirSpeed;
}

/** Does a move aimed at `target` do anything at all (accuracy aside)? */
export function lands(user: Actor, m: DexMove, target: Actor): boolean {
  const ability = MOLD_BREAKER.has(user.ability) ? '' : target.ability;
  const targeted = m.target === 'normal' || m.target === 'allAdjacentFoes' || m.target === 'adjacentFoe';
  if (!targeted) return true;
  if (priorityOf(user, m) > 0) {
    if (PRIORITY_GUARD.has(ability)) return false;
    if (target.ability === 'Psychic Surge' && !target.types.includes('Flying')) return false;
  }
  if (m.category === 'Status') {
    if (user.ability === 'Prankster' && target.types.includes('Dark')) return false;
    if (ability === 'Good as Gold' || ability === 'Magic Bounce') return false;
  }
  if (POWDER.has(m.id) && (target.types.includes('Grass') || ability === 'Overcoat')) return false;
  const has = (t: string) => target.types.includes(t);
  switch (m.id) {
    case 'fakeout':
      return !NO_FLINCH.has(ability) && (!has('Ghost') || user.ability === 'Scrappy');
    case 'circlethrow':
      return !has('Ghost');
    case 'dragontail':
      return !has('Fairy');
    case 'clearsmog':
      return !has('Steel');
    case 'taunt':
      return !NO_TAUNT.has(ability);
    case 'encore':
    case 'disable':
      return ability !== 'Aroma Veil';
    case 'roar':
      return ability !== 'Soundproof' && ability !== 'Suction Cups' && ability !== 'Guard Dog';
    case 'whirlwind':
      return ability !== 'Suction Cups' && ability !== 'Guard Dog';
    case 'sleeppowder':
    case 'hypnosis':
    case 'sing':
    case 'yawn':
      return !NO_SLEEP.has(ability) && !(m.id === 'sing' && ability === 'Soundproof');
    case 'thunderwave':
      return !has('Electric') && !has('Ground') && ability !== 'Limber';
    case 'nuzzle':
    case 'electroweb':
      if (has('Ground')) return false;
      if (m.id === 'nuzzle') return !has('Electric') && ability !== 'Limber';
      return !NO_SPEED_DROP.has(ability) && !PUNISH_DROP.has(ability);
    case 'glare':
    case 'stunspore':
      return !has('Electric') && ability !== 'Limber';
    case 'willowisp':
      return !has('Fire') && !['Water Veil', 'Water Bubble', 'Thermal Exchange', 'Flash Fire'].includes(ability);
    case 'toxic':
      return (!has('Steel') && !has('Poison')) || user.ability === 'Corrosion';
    case 'icywind':
    case 'scaryface':
    case 'rocktomb':
    case 'stringshot':
    case 'cottonspore':
      return !NO_SPEED_DROP.has(ability) && !PUNISH_DROP.has(ability);
    default:
      return true;
  }
}

export interface Answer {
  /** move / ability / type that does it */
  via: string;
  detail: string;
  /** 1 = shuts it down reliably … 0.3 = softens it */
  strength: number;
}

/** Moves worth checking (on a set, or to tech in) against each kind. */
export const COUNTERS: Record<SupportKind, string[]> = {
  trickRoom: [
    'taunt', 'fakeout', 'trickroom', 'imprison', 'roar', 'whirlwind', 'dragontail', 'circlethrow',
    'sleeppowder', 'hypnosis', 'encore',
  ],
  tailwind: [
    'taunt', 'fakeout', 'tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave', 'nuzzle',
    'sleeppowder', 'encore',
  ],
  fakeOut: ['quickguard', 'psychicterrain'],
  redirection: ['fakeout', 'taunt'],
  setup: ['taunt', 'haze', 'clearsmog', 'roar', 'whirlwind', 'dragontail', 'circlethrow', 'encore', 'topsyturvy'],
  sleep: ['taunt', 'safeguard', 'electricterrain', 'mistyterrain'],
  speedDrop: ['tailwind', 'trickroom', 'wideguard'],
  status: ['taunt', 'safeguard', 'mistyterrain'],
  screens: ['taunt', 'brickbreak', 'psychicfangs', 'ragingbull', 'defog', 'courtchange'],
  disruption: ['fakeout'],
  weather: ['raindance', 'sunnyday', 'sandstorm', 'snowscape'],
  terrain: ['electricterrain', 'grassyterrain', 'psychicterrain', 'mistyterrain', 'icespinner', 'steelroller', 'defog'],
  intimidate: [],
  spread: ['wideguard'],
  priority: ['quickguard', 'psychicterrain'],
};

const WEATHER_OF: Record<string, string> = {
  Drizzle: 'rain', raindance: 'rain', Drought: 'sun', sunnyday: 'sun',
  'Sand Stream': 'sand', sandstorm: 'sand', 'Snow Warning': 'snow', snowscape: 'snow', chillyreception: 'snow',
};

const TERRAIN_OF: Record<string, string> = {
  'Electric Surge': 'electric', electricterrain: 'electric', 'Grassy Surge': 'grassy', grassyterrain: 'grassy',
  'Psychic Surge': 'psychic', psychicterrain: 'psychic', 'Misty Surge': 'misty', mistyterrain: 'misty',
};
const STATE: Record<string, FieldState> = {
  rain: 'Rain', sun: 'Sun', sand: 'Sand', snow: 'Snow',
  electric: 'Electric', grassy: 'Grassy', psychic: 'Psychic', misty: 'Misty',
};
/** Which weather or terrain such a source puts up. */
export const stateOf = (s: Source): FieldState | undefined => {
  const key = s.move?.id ?? s.via;
  return STATE[WEATHER_OF[key] ?? TERRAIN_OF[key] ?? ''];
};

/** What `me` using `m` does against `foe`'s support `src` (null = nothing). */
export function moveAnswer(
  kind: SupportKind,
  me: Actor,
  m: DexMove,
  foe: Actor,
  src: Source,
  duel: Duel,
): Answer | null {
  if (!COUNTERS[kind].includes(m.id) || !lands(me, m, foe)) return null;
  const theirs = src.move;
  const first = !theirs || movesBefore(me, m, foe, theirs, duel);
  const ans = (strength: number, detail: string): Answer => ({
    via: m.name,
    detail,
    strength: strength * ((m.accuracy ?? 100) / 100),
  });

  switch (m.id) {
    case 'taunt':
      if (!theirs || theirs.category !== 'Status') return null;
      if (foe.item === 'Mental Herb') return ans(0.4, 'only burns its Mental Herb the first time');
      if (kind === 'redirection') return ans(0.5, 'the turn before; redirection moves first');
      if (first) return ans(1, 'goes first and blocks it');
      // Against repeated support a late Taunt still helps; a field is already up.
      return kind === 'tailwind' || kind === 'screens' ? null : ans(0.4, `${foe.name} moves first; stops repeats only`);
    case 'fakeout':
      return first ? ans(0.8, 'flinches it for a turn (first turn out only)') : null;
    case 'trickroom':
      if (kind === 'trickRoom')
        return ans(0.8, 'using it again ends it, same turn or later');
      return ans(0.6, kind === 'speedDrop' ? 'being slowed becomes an advantage' : 'turns their Speed against them');
    case 'tailwind':
      return kind === 'tailwind' ? ans(0.8, 'matches it') : ans(0.5, 'outruns the drop');
    case 'imprison':
      // Only works while the user knows Trick Room itself.
      return me.moves.some((x) => x.id === 'trickroom') && first ? ans(1, 'seals Trick Room') : null;
    case 'roar':
    case 'whirlwind':
    case 'dragontail':
    case 'circlethrow':
      if (kind === 'setup') return ans(0.8, 'forces it out and wipes the boosts');
      return first ? ans(0.9, 'forces it out before Trick Room goes up') : null;
    case 'sleeppowder':
    case 'hypnosis':
      return first ? ans(0.9, 'puts it to sleep first') : null;
    case 'encore':
      if (kind === 'trickRoom') return ans(0.4, 'makes it click again, which ends Trick Room');
      if (kind === 'tailwind') return ans(0.4, 'after it goes up, locks the setter into a wasted turn');
      return ans(0.6, 'locks it into setup');
    case 'icywind':
    case 'electroweb':
      return ans(0.3, 'claws back Speed on both foes');
    case 'thunderwave':
    case 'nuzzle':
      return ans(0.3, 'cancels the boost on one foe');
    case 'quickguard':
      return first ? ans(0.8, 'blocks it for both') : null;
    case 'psychicterrain':
      if (kind === 'fakeOut' || kind === 'priority') return ans(0.6, 'grounded allies ignore priority');
      break;
    case 'haze':
    case 'clearsmog':
    case 'topsyturvy':
      return ans(0.9, m.id === 'topsyturvy' ? 'inverts the boosts' : 'wipes the boosts');
    case 'safeguard':
      return ans(0.7, 'covers both allies for 5 turns');
    case 'wideguard':
      if (kind === 'speedDrop' && !theirs?.target.startsWith('allAdjacent')) return null;
      return ans(0.9, `blocks ${src.via} for both`);
    case 'brickbreak':
    case 'psychicfangs':
    case 'ragingbull':
      // The type has to connect for the screens to break.
      if (m.id === 'brickbreak' && foe.types.includes('Ghost')) return ans(0.5, 'breaks them if aimed at a non-Ghost');
      if (m.id === 'psychicfangs' && foe.types.includes('Dark')) return ans(0.5, 'breaks them if aimed at a non-Dark');
      return ans(0.9, 'breaks them and hits through');
    case 'defog':
      return ans(0.8, 'clears it');
    case 'courtchange':
      return ans(1, 'steals them');
    case 'icespinner':
    case 'steelroller':
      return ans(0.8, 'removes the terrain');
  }
  if (kind === 'weather') {
    return WEATHER_OF[m.id] !== WEATHER_OF[theirs?.id ?? src.via] ? ans(0.6, 'replaces their weather') : null;
  }
  if (kind === 'terrain') {
    return TERRAIN_OF[m.id] !== TERRAIN_OF[theirs?.id ?? src.via] ? ans(0.6, 'replaces their terrain') : null;
  }
  if (kind === 'sleep') return ans(0.6, 'grounded allies stay awake');
  if (kind === 'status') return ans(0.6, 'protects grounded allies');
  return null;
}

/** What `me` does to `foe`'s support just by being there: ability, typing, a KO. */
export function passiveAnswer(
  kind: SupportKind,
  me: Actor,
  foe: Actor,
  src: Source,
  duel: Duel,
  lookup: DexLookup,
): Answer | null {
  const theirs = src.move;
  const a = me.ability;
  const has = (t: string) => me.types.includes(t);
  const by = (via: string, strength: number, detail: string): Answer => ({ via, strength, detail });

  // Removing the setter before it acts beats any support move.
  if (kind === 'trickRoom' || kind === 'tailwind') {
    const sturdy =
      foe.item === 'Focus Sash' || foe.ability === 'Disguise' || (foe.ability === 'Sturdy' && !MOLD_BREAKER.has(a));
    if (!theirs || sturdy) return null;
    const best = duel.outgoing && lookup.getMove(duel.outgoing.move);
    const hits: Hit[] =
      duel.outgoingHits ?? (best ? [{ ...duel.outgoing!, move: best.name, priority: priorityOf(me, best) }] : []);
    const q = priorityOf(foe, theirs);
    // Sucker Punch fails against a status move.
    const ko = hits.find(
      (h) => h.maxPercent >= 100 && !h.guess && (h.priority !== q ? h.priority > q : duel.mySpeed > duel.theirSpeed),
    );
    return ko ? by(ko.move, 0.7, 'can KO it before it goes up') : null;
  }
  switch (kind) {
    case 'fakeOut':
      if (PRIORITY_GUARD.has(a)) return by(a, 1, 'blocks it for both allies');
      if (a === 'Psychic Surge') return by(a, 0.9, 'grounded allies ignore priority');
      if (has('Ghost') && foe.ability !== 'Scrappy') return by('Ghost type', 0.7, 'immune');
      if (NO_FLINCH.has(a)) return by(a, 0.7, "doesn't flinch");
      return null;
    case 'priority':
      if (PRIORITY_GUARD.has(a) && !MOLD_BREAKER.has(foe.ability)) return by(a, 1, 'blocks it for both allies');
      return a === 'Psychic Surge' ? by(a, 0.9, 'grounded allies ignore priority') : null;
    case 'redirection': {
      if (theirs?.id === 'ragepowder' && (has('Grass') || a === 'Overcoat'))
        return by(has('Grass') ? 'Grass type' : a, 0.9, 'ignores Rage Powder');
      const spread = me.moves.find(isSpreadAttack);
      return spread ? by(spread.name, 0.6, 'spread moves hit both anyway') : null;
    }
    case 'setup':
      return a === 'Unaware' ? by(a, 0.8, 'ignores the boosts') : null;
    case 'sleep':
      if (a === 'Electric Surge' || a === 'Misty Surge') return by(a, 0.7, 'grounded allies stay awake');
      if (a === 'Sweet Veil') return by(a, 1, 'covers both allies');
      if (me.item === 'Lum Berry' || me.item === 'Chesto Berry') return by(me.item, 0.5, 'wakes up once');
      return theirs && !lands(foe, theirs, me) ? by(immunitySource(me, theirs), 0.6, 'immune') : null;
    case 'status':
      if (a === 'Misty Surge') return by(a, 0.7, 'protects grounded allies');
      return theirs && !lands(foe, theirs, me) ? by(immunitySource(me, theirs), 0.6, 'immune') : null;
    case 'speedDrop':
      if (PUNISH_DROP.has(a)) return by(a, 0.9, 'gains from the drop');
      return theirs && !lands(foe, theirs, me) ? by(immunitySource(me, theirs), 0.6, 'immune') : null;
    case 'disruption':
      if (a === 'Aroma Veil' && theirs?.id !== 'imprison') return by(a, 1, 'covers both allies');
      if (me.item === 'Mental Herb' && theirs?.id !== 'imprison') return by(me.item, 0.7, 'shrugs it off once');
      return theirs && !lands(foe, theirs, me) ? by(immunitySource(me, theirs, foe), 0.6, 'immune') : null;
    case 'screens':
      return a === 'Infiltrator' ? by(a, 0.8, 'hits through them') : null;
    case 'intimidate':
      if (a === 'Defiant' || a === 'Competitive' || a === 'Contrary') return by(a, 1, 'gains from the drop');
      return NO_INTIMIDATE.has(a) ? by(a, 0.7, 'unaffected') : null;
    case 'weather':
      if (a === 'Cloud Nine' || a === 'Air Lock') return by(a, 1, 'switches it off');
      return WEATHER_OF[a] && WEATHER_OF[a] !== WEATHER_OF[theirs?.id ?? src.via]
        ? by(a, 0.8, duel.mySpeed < duel.theirSpeed ? 'slower, so it wins if both enter together' : 'bring it in after theirs')
        : null;
    case 'terrain':
      return TERRAIN_OF[a] && TERRAIN_OF[a] !== TERRAIN_OF[theirs?.id ?? src.via]
        ? by(a, 0.8, duel.mySpeed < duel.theirSpeed ? 'slower, so it wins if both enter together' : 'bring it in after theirs')
        : null;
    default:
      return null;
  }
}

/** Name what makes `me` immune, for the label. */
function immunitySource(me: Actor, m: DexMove, foe?: Actor): string {
  if (foe?.ability === 'Prankster' && me.types.includes('Dark')) return 'Dark type';
  if (POWDER.has(m.id) && me.types.includes('Grass')) return 'Grass type';
  const typed: Record<string, string[]> = {
    thunderwave: ['Electric', 'Ground'], nuzzle: ['Electric', 'Ground'], electroweb: ['Ground'],
    glare: ['Electric'], stunspore: ['Electric'], willowisp: ['Fire'], toxic: ['Steel', 'Poison'],
  };
  const t = typed[m.id]?.find((x) => me.types.includes(x));
  return t ? `${t} type` : me.ability;
}

/** Every answer `me` has on its set to `foe`'s support, best first. */
export function answersOf(
  kind: SupportKind,
  me: Actor,
  foe: Actor,
  src: Source,
  duel: Duel,
  lookup: DexLookup,
): Answer[] {
  const out = me.moves.map((m) => moveAnswer(kind, me, m, foe, src, duel));
  out.push(passiveAnswer(kind, me, foe, src, duel, lookup));
  return out.filter((x): x is Answer => !!x).sort((x, y) => y.strength - x.strength);
}

/** Things on the source's side that make answers to it fail. */
export function protectorsOf(kind: SupportKind, team: Actor[]): string[] {
  if (kind !== 'trickRoom' && kind !== 'tailwind' && kind !== 'setup' && kind !== 'screens') return [];
  const out: string[] = [];
  for (const a of team) {
    if (PRIORITY_GUARD.has(a.ability)) out.push(`${a.name}'s ${a.ability} blocks Fake Out and Prankster moves`);
    if (a.ability === 'Psychic Surge') out.push(`${a.name}'s Psychic Terrain blocks priority on grounded foes`);
    if (a.ability === 'Aroma Veil') out.push(`${a.name}'s Aroma Veil blocks Taunt`);
    const redirect = a.moves.find((m) => MOVES.redirection!.has(m.id));
    if (redirect) out.push(`${a.name}'s ${redirect.name} can absorb single-target answers (not Fake Out, it is faster)`);
  }
  return out;
}
