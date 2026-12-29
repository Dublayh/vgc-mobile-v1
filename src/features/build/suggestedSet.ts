/**
 * A sensible set for ANY legal mon. Ladder data when there is some; otherwise
 * one worked out from its stats and learnset: Protect, its support moves, and
 * attacks from its better attacking stat (STAB first, then whatever hits most
 * of the meta). Nobody has played these: always label them as suggestions.
 *
 * Moves are ranked by power × accuracy × STAB × effectiveness, not real calcs,
 * so the whole roster takes milliseconds.
 */
import type { DexLookup, DexMove, DexSpecies } from '../../data/dex';
import { formeSet } from '../../data/formes';
import { nominalPower } from '../../data/movePower';
import type { UsageLookup } from '../../data/usage';
import { effectiveness } from '../../engine/typechart';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import { accuracyIn, typeOf } from '../draft/moveTuning';
import { supportFor } from '../draft/setOptimizer';
import { usageMonToSet } from '../meta/threatSet';

const META = 40;

/** Need a condition we can't promise, hit late, or cost too much of the user. */
const UNRELIABLE = new Set([
  'dreameater', 'futuresight', 'doomdesire', 'fling', 'snore', 'steelroller', 'synchronoise', 'burnup',
  'steelbeam', 'mindblown', 'chloroblast', 'firstimpression', 'upperhand', 'fakeout', 'nightshade',
  'seismictoss', 'superfang', 'spitup', 'beatup', 'doubleshock', 'naturalgift', 'flail', 'reversal',
]);
/** Locked in for several turns. */
const RAMPAGE = new Set(['uproar', 'outrage', 'thrash', 'petaldance', 'ragingfury']);
const ATE = new Set(['Pixilate', 'Aerilate', 'Refrigerate', 'Galvanize', 'Dragonize']);
/** Worth picking for more than the user's own damage. */
const ABILITY_BONUS: Record<string, number> = {
  Intimidate: 0.3, Drizzle: 0.3, Drought: 0.3, 'Sand Stream': 0.3, 'Snow Warning': 0.3,
  'Grassy Surge': 0.3, 'Electric Surge': 0.3, 'Psychic Surge': 0.3, 'Misty Surge': 0.3,
  Prankster: 0.2, Regenerator: 0.15, 'Armor Tail': 0.2, Levitate: 0.1, 'Magic Bounce': 0.15, 'Magic Guard': 0.1,
  'Slow Start': -0.4, Truant: -0.4, Defeatist: -0.3, Klutz: -0.1, 'Run Away': -0.05,
};

type Off = 'atk' | 'spa';
export interface TypedFoe {
  types: string[];
  weight: number;
}

/** What the generated attacks should hit: the common meta. */
export function metaFoes(usage: UsageLookup, lookup: DexLookup): TypedFoe[] {
  return usage.top(META).flatMap((m) => {
    const sp = lookup.getSpecies(m.name);
    return sp ? [{ types: sp.types, weight: m.usage }] : [];
  });
}

function movePower(m: DexMove, sp: DexSpecies, ability: string): number {
  let p = nominalPower(m);
  if (p <= 0 || m.drawback || m.priority < 0 || UNRELIABLE.has(m.id)) return 0;
  const type = typeOf(m, ability);
  if (sp.types.includes(type)) p *= ability === 'Adaptability' ? 2 : 1.5;
  if (ATE.has(ability) && m.type === 'Normal') p *= 1.2;
  if (ability === 'Technician' && m.basePower <= 60) p *= 1.5;
  if (m.priority > 0) p *= 1.3;
  if (/^allAdjacent/.test(m.target)) p *= m.target === 'allAdjacent' ? 0.85 : 1.1;
  if (RAMPAGE.has(m.id)) p *= 0.7;
  return p * accuracyIn(m) ** 1.5;
}

/** The best `count` attacks from one stat, and how hard they hit the foes overall. */
function pickAttacks(sp: DexSpecies, pool: DexMove[], ability: string, off: Off, count: number, foes: TypedFoe[]) {
  const stat = (sp.baseStats[off] + 52) * (off === 'atk' && /^(Huge|Pure) Power$/.test(ability) ? 2 : 1);
  const rows = pool
    .filter((m) => m.category === (off === 'atk' ? 'Physical' : 'Special'))
    .map((m) => {
      const power = movePower(m, sp, ability);
      const type = typeOf(m, ability);
      return { m, power, stab: sp.types.includes(type), hits: foes.map((f) => power * effectiveness(type, f.types)) };
    })
    .filter((r) => r.power > 0);
  const covered = foes.map(() => 0);
  const picked: typeof rows = [];
  while (picked.length < count) {
    let best: (typeof rows)[number] | null = null;
    let top = 0;
    // The first attack is STAB whenever there is one.
    const needStab = !picked.length && rows.some((r) => r.stab);
    for (const r of rows) {
      if (picked.includes(r) || (needStab && !r.stab)) continue;
      const gain =
        r.hits.reduce((s, h, i) => s + foes[i].weight * Math.max(0, h - covered[i]), 0) + r.power * 0.001;
      if (gain > top) [best, top] = [r, gain];
    }
    if (!best) break;
    picked.push(best);
    best.hits.forEach((h, i) => (covered[i] = Math.max(covered[i], h)));
  }
  return { moves: picked.map((r) => r.m.name), value: stat * covered.reduce((s, c, i) => s + c * foes[i].weight, 0) };
}

function generate(sp: DexSpecies, lookup: DexLookup, foes: TypedFoe[]): ChampionsSet | null {
  const base = lookup.getSpecies(lookup.megaBaseOf(sp.name) ?? sp.baseSpecies ?? sp.name);
  const learnset = new Set([...sp.learnset, ...(base?.learnset ?? [])]);
  const pool = [...learnset].flatMap((id) => lookup.getMove(id) ?? []);
  const protect = learnset.has('protect') ? ['Protect'] : [];
  const support = supportFor(sp, (id) => learnset.has(id), 'Doubles');
  const count = 4 - protect.length - support.length;

  let best: { ability: string; off: Off; moves: string[]; value: number } | null = null;
  for (const ability of sp.abilities.length ? sp.abilities : [''])
    for (const off of ['atk', 'spa'] as const) {
      const p = pickAttacks(sp, pool, ability, off, count, foes);
      const value = p.value * (1 + (ABILITY_BONUS[ability] ?? 0));
      if (p.moves.length && (!best || value > best.value)) best = { ability, off, moves: p.moves, value };
    }
  if (!best) return null; // Ditto
  const { ability, off, moves } = best;
  const { hp, def, spd, spe } = sp.baseStats;
  const slow = spe < 65 || support.includes('Trick Room');
  const room = support.includes('Trick Room');
  const plus = (a: 'Adamant' | 'Jolly' | 'Brave', b: 'Modest' | 'Timid' | 'Quiet') => (off === 'atk' ? a : b);
  return formeSet(sp, lookup, {
    ability,
    item: sp.baseSpecies
      ? lookup.stoneFor(sp.name)?.name
      : support.length > 1 || slow
        ? 'Sitrus Berry'
        : hp + def + spd < 230
          ? 'Focus Sash'
          : 'Life Orb',
    alignment: room ? plus('Brave', 'Quiet') : !slow && spe >= 80 ? plus('Jolly', 'Timid') : plus('Adamant', 'Modest'),
    sp: slow ? { ...EMPTY_SP, hp: 32, [off]: 32, def: 2 } : { ...EMPTY_SP, hp: 2, [off]: 32, spe: 32 },
    moves: [...moves, ...support, ...protect].slice(0, 4) as ChampionsSet['moves'],
  });
}

export interface ResolvedSet {
  set: ChampionsSet;
  /** worked out here, not taken from the ladder */
  generated: boolean;
}

export function resolveSet(
  name: string,
  lookup: DexLookup,
  usage: UsageLookup,
  foes: TypedFoe[] = metaFoes(usage, lookup),
): ResolvedSet | null {
  const mon = usage.get(name);
  const ladder = mon && usageMonToSet(mon, lookup);
  if (ladder && ladder.moves.filter(Boolean).length >= 2) return { set: ladder, generated: false };
  const sp = lookup.getSpecies(name);
  const set = sp && generate(sp, lookup, foes);
  return set ? { set, generated: true } : null;
}

/** Every forme this regulation allows, megas included, except Ditto (no attacks to plan with). */
export function legalFormes(lookup: DexLookup): DexSpecies[] {
  const allowed = new Set(lookup.regulation.allowedSpecies.filter((n) => n !== 'Ditto'));
  return lookup.roster.filter((s) => allowed.has(s.name)).flatMap((s) => [s, ...lookup.megaFormesOf(s.name)]);
}
