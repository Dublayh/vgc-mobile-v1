/** Roster sets → planner inputs (usage, roles, ladder synergy) + paste normalization. */
import type { DexLookup } from '../../data/dex';
import { baseSpeciesOf } from '../../data/formes';
import type { UsageLookup } from '../../data/usage';
import type { ChampionsSet } from '../../engine/types';
import { rolesOf } from '../analysis/completer';
import type { Lock, PlanMon, PlanSide } from './benchPlan';

/** Display name of a set: its mega forme if it is one, else the species. */
export const setName = (set: ChampionsSet, lookup: DexLookup): string =>
  set.megaStone ?? lookup.getSpecies(set.species)?.name ?? set.species;

export const spriteIdOf = (set: ChampionsSet, lookup: DexLookup): string | undefined =>
  lookup.getSpecies(set.megaStone ?? set.species)?.spriteId;

const baseOfName = (name: string) => name.replace(/-Mega(-[XYZ])?$/, '');

/** Ladder co-occurrence of two formes, from EITHER mon's teammate list (0..1). */
export function pairSynergy(a: string, b: string, usage: UsageLookup | null | undefined): number {
  if (!usage) return 0;
  const find = (from: string, to: string) =>
    usage.get(from)?.teammates.find(([n]) => n === to || n === baseOfName(to))?.[1] ?? 0;
  return Math.max(find(a, b), find(b, a), find(baseOfName(a), b), find(baseOfName(b), a));
}

export function toPlanSide(
  sets: ChampionsSet[],
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
  locks: Lock[],
): PlanSide {
  const mons: PlanMon[] = sets.map((set) => {
    const name = setName(set, lookup);
    return { name, set, usage: usage?.get(name)?.usage ?? 0, roles: rolesOf(set) };
  });
  const synergy = mons.map((a) => mons.map((b) => (a === b ? 0 : pairSynergy(a.name, b.name, usage))));
  return { mons, locks, synergy };
}

/** Line that is set detail, not a mon (moves, ability, spread, nature…). */
const DETAIL = /^(-|ability:|level:|evs:|ivs:|sp:|tera|shiny|happiness|gigantamax|\w+ nature$)/i;

/**
 * Draft picks from free text: a plain list ("Garchomp, Rillaboom" or one per
 * line) or a full Showdown paste. Nicknames "Nick (Species)" and gender
 * marks are stripped; a base mon holding its own mega stone becomes that
 * mega forme (drafts list megas separately).
 */
export function parseRosterPicks(
  text: string,
  lookup: DexLookup,
): { picks: string[]; unknown: string[] } {
  const picks: string[] = [];
  const unknown: string[] = [];
  const tokens = text
    .replace(/\r/g, '')
    .split(/\n|,/)
    .map((t) => t.trim())
    .filter((t) => t && !DETAIL.test(t));
  for (const token of tokens) {
    const [head, item] = token.split('@').map((x) => x.trim());
    const bare = head.replace(/\((M|F)\)\s*$/, '').trim();
    const nick = bare.match(/\(([^)]+)\)\s*$/);
    const sp = lookup.getSpecies(nick ? nick[1] : bare);
    if (!sp) {
      unknown.push(bare);
      continue;
    }
    let name = sp.name;
    const stone = item ? lookup.getItem(item) : undefined;
    if (stone && !sp.baseSpecies) {
      const base = baseSpeciesOf(sp, lookup);
      const hit = lookup
        .stoneFormes(stone)
        .find(([ev, f]) => (lookup.megaBaseOf(f) ?? ev) === base);
      const forme = hit && lookup.getSpecies(hit[1]);
      if (forme) name = forme.name;
    }
    if (!picks.includes(name)) picks.push(name);
  }
  return { picks, unknown };
}
