/**
 * Corrections runCalc applies around @smogon/calc, for rules the library's
 * gen-9 engine lacks or gets wrong. Each one is pinned by the Showdown
 * fixture (fixtures/showdown-damage.json); keep them here, not at call sites.
 */
import type { Field, Pokemon } from '@smogon/calc';
import { registeredMove, type RegisteredMove } from './moveRegistry';

/** A copy with some fields changed (clone() alone can't change types/ability). */
export function patched(
  p: Pokemon,
  patch: { ability?: string; status?: Pokemon['status']; item?: string; types?: string[] },
): Pokemon {
  const c = p.clone();
  if (patch.ability !== undefined) c.ability = patch.ability as Pokemon['ability'];
  if (patch.status !== undefined) c.status = patch.status;
  if (patch.item !== undefined) c.item = patch.item as Pokemon['item'];
  if (patch.types) {
    // calculate() clones again and deep-merges species, so a one-type list
    // must overwrite both slots: '???' is the library's typeless filler.
    const types = [patch.types[0], patch.types[1] ?? '???'] as unknown as Pokemon['types'];
    c.types = types;
    c.species = { ...c.species, types };
  }
  return c;
}

/** Touching the ground: what terrain powers up, heals or protects. */
export const isGrounded = (p: Pokemon, field?: Field): boolean =>
  !!field?.isGravity ||
  p.item === 'Iron Ball' ||
  (!p.hasType('Flying') && !p.hasAbility('Levitate', 'Eelevate') && (p.item !== 'Air Balloon' || p.hasAbility('Klutz')));

/**
 * The bracket an ATTACK really moves in. The library knows a move's own
 * priority but not what raises it (Grassy Glide on Grassy Terrain, Gale Wings),
 * so it let those through Armor Tail and Psychic Terrain.
 */
export function attackPriority(attacker: Pokemon, move: { name: string; type: string; priority: number }, field: Field): number {
  let p = registeredMove(move.name)?.priority ?? move.priority;
  if (move.name === 'Grassy Glide' && field.hasTerrain('Grassy') && isGrounded(attacker, field)) p += 1;
  if (attacker.hasAbility('Gale Wings') && move.type === 'Flying' && attacker.curHP() === attacker.maxHP()) p += 1;
  return p;
}

/** Mimicry turns its holder into the active terrain's type. */
const TERRAIN_TYPE: Record<string, string> = {
  Electric: 'Electric',
  Grassy: 'Grass',
  Psychic: 'Psychic',
  Misty: 'Fairy',
};
export const applyMimicry = (p: Pokemon, field: Field): Pokemon =>
  p.hasAbility('Mimicry') && field.terrain ? patched(p, { types: [TERRAIN_TYPE[field.terrain]] }) : p;

/**
 * Mummy strips Parental Bond after hit one, but the second hit keeps its 25%.
 * The library drops that modifier, so hide the ability swap from it.
 */
const ABILITY_SWAPPERS = ['Mummy', 'Wandering Spirit'];
export const applyParentalBondSwap = (attacker: Pokemon, defender: Pokemon): Pokemon =>
  attacker.hasAbility('Parental Bond') && defender.hasAbility(...ABILITY_SWAPPERS)
    ? patched(defender, { ability: 'Pressure' })
    : defender;

/** Mega Sol's moves see sun, so sand/snow never boost the target's SpD/Def. */
export function applyMegaSol(attacker: Pokemon, field: Field): Field {
  if (!attacker.hasAbility('Mega Sol') || !field.hasWeather('Sand', 'Snow', 'Hail')) return field;
  const clear = field.clone();
  clear.weather = undefined;
  return clear;
}

/** Mold Breaker ignores Aura Guard; the library's list of ignorable abilities omits it. */
export const applyMoldBreaker = (attacker: Pokemon, defender: Pokemon): Pokemon =>
  attacker.hasAbility('Mold Breaker') && defender.hasAbility('Aura Guard')
    ? patched(defender, { ability: 'Pressure' })
    : defender;

const EXPLOSIVE = new Set(['Explosion', 'Self-Destruct', 'Misty Explosion', 'Mind Blown']);
/** Damp on either side stops explosive moves (Mold Breaker ignores a foe's). */
export const dampBlocks = (moveName: string, attacker: Pokemon, defender: Pokemon): boolean =>
  EXPLOSIVE.has(moveName) &&
  (attacker.hasAbility('Damp') || (defender.hasAbility('Damp') && !attacker.hasAbility('Mold Breaker')));

/** Crit stage 4+ always crits: Leek + a high-crit move, Super Luck + Scope Lens + one… */
export function alwaysCrits(attacker: Pokemon, move: RegisteredMove | undefined): boolean {
  let stage = move?.critRatio ?? 1;
  if (attacker.hasAbility('Super Luck')) stage += 1;
  if (attacker.hasAbility('Klutz')) return stage >= 4;
  if (attacker.hasItem('Scope Lens', 'Razor Claw')) stage += 1;
  if (attacker.hasItem('Leek') && /^(Farfetch|Sirfetch)/.test(attacker.name)) stage += 2;
  return stage >= 4;
}

/** Parental Bond never doubles two-turn, self-KO or fixed-result moves. */
const NO_PARENTAL_BOND = new Set([
  'Bounce', 'Dig', 'Dive', 'Electro Shot', 'Endeavor', 'Explosion', 'Final Gambit', 'Fling', 'Fly',
  'Meteor Beam', 'Misty Explosion', 'Phantom Force', 'Self-Destruct', 'Sky Attack', 'Solar Beam', 'Solar Blade',
]);
export const parentalBondFails = (moveName: string): boolean => NO_PARENTAL_BOND.has(moveName);

/** Fling powers the library's table is missing (it returns 0). */
export const FLING_POWER: Record<string, number> = {
  'Adrenaline Orb': 30, 'Big Root': 10, 'Binding Band': 30, 'Bright Powder': 10,
  'Fairy Feather': 10, 'Mirror Herb': 30, Metronome: 30, 'Shell Bell': 30,
};

/** Moves that set HP rather than roll damage; the library returns 0 for them. */
export function fixedDamage(moveName: string, attacker: Pokemon, defender: Pokemon): number | null {
  if (moveName === 'Super Fang') return Math.max(1, Math.floor(defender.curHP() / 2));
  if (moveName === 'Endeavor') return Math.max(0, defender.curHP() - attacker.curHP());
  return null;
}
