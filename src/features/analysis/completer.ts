/**
 * Team Completer (plan §4): given locked slots, rank candidates for the next
 * slot. Two pure stages:
 *
 *  1. suggestPartners — statistical ranking: real teammate co-occurrence
 *     (both directions), META-WEIGHTED coverage patching (a type only counts
 *     for as much of the ladder as actually carries it), defensive patching,
 *     role gaps (Fake Out / speed control / redirection / Intimidate),
 *     archetype fit and clause frictions. Fit is multiplied by a usage prior
 *     so a 0.3% mon can't out-rank a staple by stacking tiny bonuses, and
 *     the list is deduped to one row per species.
 *  2. auditSuggestion — calc-backed evidence: audits a candidate against the
 *     team's worst meta matchups and rewards the ones that actually beat
 *     them. Every line can be reproduced in CalcView.
 */
import type { DexLookup } from '../../data/dex';
import type { UsageLookup, UsageMon } from '../../data/usage';
import { computeStats } from '../../engine/stats';
import { auditMatchup, type AuditContext } from '../../engine/threat';
import { effectiveness, TYPES, type TypeName } from '../../engine/typechart';
import type { ChampionsSet } from '../../engine/types';
import { usageMonToSet } from '../meta/threatSet';
import { coverageGaps, teamCoverage, type CoverageGaps } from './coverage';

export type Archetype = 'Trick Room' | 'Rain' | 'Sun' | 'Sand' | 'Snow' | 'Tailwind';

/** Everything a set can have active: a mega may be stored with its base forme's ability. */
const abilitiesOf = (set: ChampionsSet, lookup: DexLookup): string[] => [
  set.ability,
  ...(set.megaStone ? (lookup.getSpecies(set.megaStone)?.abilities ?? []) : []),
];

export function detectArchetypes(sets: ChampionsSet[], lookup: DexLookup): Archetype[] {
  const tags = new Set<Archetype>();
  const abilities = sets.flatMap((s) => abilitiesOf(s, lookup));
  const moves = sets.flatMap((s) => s.moves.filter(Boolean).map((m) => m!.toLowerCase()));
  if (abilities.includes('Drizzle')) tags.add('Rain');
  if (abilities.includes('Drought')) tags.add('Sun');
  if (abilities.includes('Sand Stream')) tags.add('Sand');
  if (abilities.includes('Snow Warning')) tags.add('Snow');
  if (moves.includes('trick room')) tags.add('Trick Room');
  if (moves.includes('tailwind')) tags.add('Tailwind');

  // Speed profile: a majority of genuinely slow mons implies Trick Room intent.
  if (!tags.has('Trick Room') && sets.length >= 2) {
    const speeds = sets.map((s) => {
      const sp = lookup.getSpecies(s.megaStone ?? s.species);
      return sp ? computeStats(sp.baseStats, s.sp, s.alignment).spe : 100;
    });
    if (speeds.filter((v) => v <= 80).length > sets.length / 2) tags.add('Trick Room');
  }
  return [...tags];
}

/* ------------------------------------------------------------------ roles */

export type Role = 'Fake Out' | 'speed control' | 'redirection' | 'Intimidate';

const SPEED_CONTROL = new Set(['tailwind', 'trick room', 'icy wind', 'electroweb']);
const REDIRECTION = new Set(['follow me', 'rage powder']);
const WEATHER: Record<string, string> = {
  Drizzle: 'rain',
  Drought: 'sun',
  'Sand Stream': 'sand',
  'Snow Warning': 'snow',
};
const TERRAIN: Record<string, string> = {
  'Grassy Surge': 'grassy',
  'Electric Surge': 'electric',
  'Psychic Surge': 'psychic',
  'Misty Surge': 'misty',
};

/** Roles a single set fills, from its moves and ability. */
export function rolesOf(set: ChampionsSet): Role[] {
  const moves = set.moves.filter(Boolean).map((m) => m!.toLowerCase());
  const roles: Role[] = [];
  if (moves.includes('fake out')) roles.push('Fake Out');
  if (moves.some((m) => SPEED_CONTROL.has(m))) roles.push('speed control');
  if (moves.some((m) => REDIRECTION.has(m))) roles.push('redirection');
  if (set.ability === 'Intimidate') roles.push('Intimidate');
  return roles;
}

export const teamRoles = (sets: ChampionsSet[]): Set<Role> =>
  new Set(sets.flatMap(rolesOf));

/* ------------------------------------------------------------ meta weights */

export interface MetaWeights {
  /** how much of the ladder (by usage) each DEFENDING type represents, max = 1 */
  defending: Record<TypeName, number>;
  /** how much of the ladder's ATTACKING moves each type represents, max = 1 */
  attacking: Record<TypeName, number>;
}

const zeroTypes = (): Record<TypeName, number> =>
  Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<TypeName, number>;

const normalizeMax = (rec: Record<TypeName, number>) => {
  const max = Math.max(...Object.values(rec), 1e-9);
  for (const t of TYPES) rec[t] /= max;
  return rec;
};

/** Type prevalence across the top of the ladder, usage-weighted. */
export function metaWeights(usage: UsageLookup, lookup: DexLookup, top = 60): MetaWeights {
  const defending = zeroTypes();
  const attacking = zeroTypes();
  for (const mon of usage.top(top)) {
    const sp = lookup.getSpecies(mon.name);
    if (!sp) continue;
    for (const t of sp.types) defending[t as TypeName] += mon.usage;
    for (const [name, share] of mon.moves) {
      const mv = lookup.getMove(name);
      if (mv && mv.category !== 'Status') attacking[mv.type as TypeName] += mon.usage * share;
    }
  }
  return { defending: normalizeMax(defending), attacking: normalizeMax(attacking) };
}

/* -------------------------------------------------------------- suggest */

export interface ThreatRef {
  name: string;
  set: ChampionsSet;
  usage: number;
  /** evidence weight (default 0.5 + usage); user-chosen targets pass a flat 1.5 */
  weight?: number;
}

export type Verdict = 'safe' | 'shaky' | 'loses';

/** Something the candidate and the locked slots can't both have at once. */
export interface Clash {
  kind: 'weather' | 'terrain' | 'mega';
  /** short tag: "Sun vs sand", "2nd mega" */
  label: string;
  /** one sentence saying what it costs */
  note: string;
}

export interface Suggestion {
  name: string; // forme display name
  /** roster-legal base species (one suggestion per base) */
  base: string;
  set: ChampionsSet;
  usage: number;
  /** synergy/fit multiplier before the usage prior (1 = no evidence) */
  fit: number;
  /** fit × usagePrior(usage) — the ranking key */
  score: number;
  evidence: string[];
  /** the short version for a list row: best partner share first */
  why: string[];
  /** ways it works against the locked slots (empty = none) */
  clashes: Clash[];
  /** a mon only tournament teams show: usage is a share of those teams, its SP spread a guess */
  tournament?: UsageMon['tournament'];
  /** calc-backed matchup evidence (set by auditSuggestion) */
  audit?: {
    beats: string[];
    losesTo: string[];
    shaky: string[];
    /** per-threat verdict in the order audited (mirror matchups omitted) */
    verdicts: { name: string; verdict: Verdict }[];
  };
}

export interface CompleterAnalysis {
  suggestions: Suggestion[];
  gaps: CoverageGaps;
  archetypes: Archetype[];
  roles: Set<Role>;
  weights: MetaWeights;
}

/**
 * Usage prior: fit × log(1 + min(usage, 8%)/2%). Its job is to keep fringe
 * picks out (1% → 0.4, 0.5% → 0.2), NOT to rank viable mons by popularity:
 * everything at or above 8% shares the cap (1.6), so among proven picks the
 * synergy evidence decides. Without the cap a 46% staple with no pairing
 * out-ranked a 4% mon that sits on 79% of the core's real teams.
 */
export const usagePrior = (usage: number): number => Math.log1p(Math.min(usage, 0.08) / 0.02);
/** Mons below this ladder share are not "proven picks" and are skipped. */
const MIN_USAGE = 0.005;

const WEIGHTS = {
  partner: 2, // × summed co-occurrence (0..1 per locked slot)
  coverage: 0.5, // × meta-weighted uncovered types patched (cap 1)
  resist: 0.5, // × meta-weighted stacked weaknesses resisted (cap 1)
  role: { 'Fake Out': 0.3, 'speed control': 0.3, redirection: 0.15, Intimidate: 0.2 } as Record<
    Role,
    number
  >,
  archetype: { tr: 0.5, weather: 0.4 },
  itemClash: -0.15,
  secondMega: -0.2,
  setterConflict: -0.3,
  setterDuplicate: -0.15,
};

const archetypeFit = (
  tags: Archetype[],
  types: string[],
  ability: string,
  speed: number,
): { bonus: number; note?: string } => {
  for (const tag of tags) {
    switch (tag) {
      case 'Trick Room':
        if (speed <= 60) return { bonus: WEIGHTS.archetype.tr, note: `fits Trick Room (${speed} Spe)` };
        break;
      case 'Rain':
        if (types.includes('Water') || ability === 'Swift Swim')
          return { bonus: WEIGHTS.archetype.weather, note: 'fits Rain' };
        break;
      case 'Sun':
        if (types.includes('Fire') || ability === 'Chlorophyll' || ability === 'Protosynthesis')
          return { bonus: WEIGHTS.archetype.weather, note: 'fits Sun' };
        break;
      case 'Sand':
        if (['Rock', 'Ground', 'Steel'].some((t) => types.includes(t)) || ability === 'Sand Rush')
          return { bonus: WEIGHTS.archetype.weather, note: 'fits Sand' };
        break;
      case 'Snow':
        if (types.includes('Ice') || ability === 'Slush Rush')
          return { bonus: WEIGHTS.archetype.weather, note: 'fits Snow' };
        break;
      case 'Tailwind':
        break; // tailwind teams like fast frail attackers; usage already favors them
    }
  }
  return { bonus: 0 };
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** A partner share worth telling the user about. */
const WHY_MIN_SHARE = 0.2;

const pctOf = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Co-occurrence between a locked forme and a candidate, from EITHER mon's
 * teammate list. `own` = the share is of the CANDIDATE's teams, not the locked mon's.
 */
function coOccurrence(
  locked: UsageMon | undefined,
  candidate: UsageMon,
  lockedName: string,
): { share: number; own: boolean } {
  const forward = locked?.teammates.find(([n]) => n === candidate.name)?.[1] ?? 0;
  const lockedBase = lockedName.replace(/-Mega(-[XYZ])?$/, '');
  const backward =
    candidate.teammates.find(([n]) => n === lockedName || n === lockedBase)?.[1] ?? 0;
  return { share: Math.max(forward, backward), own: backward > forward };
}

export function suggestPartners(
  locked: ChampionsSet[],
  usage: UsageLookup,
  lookup: DexLookup,
  opts: { limit?: number } = {},
): CompleterAnalysis {
  const getTyping = (set: ChampionsSet) => lookup.getSpecies(set.megaStone ?? set.species);
  const cov = teamCoverage(locked, (n) => lookup.getMove(n), getTyping);
  const gaps = coverageGaps(cov);
  const archetypes = detectArchetypes(locked, lookup);
  const roles = teamRoles(locked);
  const weights = metaWeights(usage, lookup);

  const lockedBases = new Set(
    locked.map((s) => lookup.getSpecies(s.species)?.name ?? s.species),
  );
  const lockedItems = new Set(locked.flatMap((s) => (s.item ? [s.item] : [])));
  const lockedFormeNames = locked.map((s) => s.megaStone ?? s.species);
  const teamMegas = locked.filter((s) => s.megaStone).length;
  const teamAbilities = locked.flatMap((s) => abilitiesOf(s, lookup));
  const teamWeather = teamAbilities.map((a) => WEATHER[a]).filter(Boolean);
  const teamTerrain = teamAbilities.map((a) => TERRAIN[a]).filter(Boolean);

  const byBase = new Map<string, Suggestion>();
  for (const mon of usage.mons) {
    if (mon.usage < MIN_USAGE) continue;
    const species = lookup.getSpecies(mon.name);
    if (!species) continue;
    const set = usageMonToSet(mon, lookup);
    if (!set) continue;
    const base = set.species;
    if (lockedBases.has(base)) continue; // species clause

    const evidence: string[] = [];
    const clashes: Clash[] = [];
    const why: string[] = [];
    let fit = 1;

    // Teammate co-occurrence with every locked slot (the statistical core).
    let bestShare = 0;
    for (const lockedName of lockedFormeNames) {
      const { share, own } = coOccurrence(usage.get(lockedName), mon, lockedName);
      if (share >= 0.05) {
        fit += share * WEIGHTS.partner;
        const text = own
          ? `${pctOf(share)} of its teams run ${lockedName}`
          : `on ${pctOf(share)} of ${lockedName} teams`;
        evidence.push(text);
        if (share >= WHY_MIN_SHARE && share > bestShare) {
          bestShare = share;
          why[0] = text;
        }
      }
    }

    // Coverage patching, weighted by how much of the meta each type is.
    const moveTypes = new Set(
      set.moves
        .filter((m): m is string => !!m)
        .map((m) => lookup.getMove(m))
        .filter((m) => m && m.category !== 'Status')
        .map((m) => m!.type),
    );
    const covers = gaps.uncovered
      .filter((t) => [...moveTypes].some((mt) => effectiveness(mt, [t]) >= 2))
      .map((t) => [t, weights.defending[t]] as const)
      .filter(([, w]) => w >= 0.1)
      .sort((a, b) => b[1] - a[1]);
    if (covers.length) {
      fit += Math.min(1, covers.reduce((s, [, w]) => s + w, 0)) * WEIGHTS.coverage;
      evidence.push(`covers ${covers.slice(0, 3).map(([t]) => t).join(', ')}`);
      why.push(`hits ${covers.slice(0, 2).map(([t]) => t).join(' and ')}`);
    }

    // Defensive patching: resists the types the team is stacked weak to,
    // weighted by how common those attacks are on the ladder.
    const resists = gaps.weakTo
      .filter((t) => effectiveness(t, species.types) < 1)
      .map((t) => [t, weights.attacking[t]] as const)
      .filter(([, w]) => w >= 0.1)
      .sort((a, b) => b[1] - a[1]);
    if (resists.length) {
      fit += Math.min(1, resists.reduce((s, [, w]) => s + w, 0)) * WEIGHTS.resist;
      evidence.push(`resists ${resists.map(([t]) => t).join(', ')} (team weak)`);
      why.push(`resists ${resists.slice(0, 2).map(([t]) => t).join(' and ')}`);
    }

    // Role gaps.
    const added = rolesOf(set).filter((role) => !roles.has(role));
    for (const role of added) {
      fit += WEIGHTS.role[role];
      evidence.push(`adds ${role}`);
    }
    if (added.length) why.push(`adds ${added.join(' and ')}`);
    const weather = WEATHER[set.ability];
    if (weather && teamWeather.length) {
      const same = teamWeather.includes(weather);
      fit += same ? WEIGHTS.setterDuplicate : WEIGHTS.setterConflict;
      evidence.push(same ? `second ${weather} setter` : `${weather} conflicts with ${teamWeather[0]}`);
      if (!same)
        clashes.push({
          kind: 'weather',
          label: `${cap(weather)} vs ${teamWeather[0]}`,
          note: `Its ${weather} replaces your ${teamWeather[0]}.`,
        });
    }
    const terrain = TERRAIN[set.ability];
    if (terrain && teamTerrain.length) {
      const same = teamTerrain.includes(terrain);
      fit += same ? WEIGHTS.setterDuplicate : WEIGHTS.setterConflict;
      evidence.push(
        same ? `second ${terrain} terrain setter` : `${terrain} terrain conflicts with ${teamTerrain[0]}`,
      );
      if (!same)
        clashes.push({
          kind: 'terrain',
          label: `${cap(terrain)} vs ${teamTerrain[0]}`,
          note: `Its ${cap(terrain)} Terrain replaces your ${cap(teamTerrain[0])} Terrain.`,
        });
    }

    // Archetype fit.
    const speed = computeStats(species.baseStats, set.sp, set.alignment).spe;
    const af = archetypeFit(archetypes, species.types, set.ability, speed);
    fit += af.bonus;
    if (af.note) {
      evidence.push(af.note);
      why.push(af.note);
    }

    // Clause frictions (soft): flag rather than exclude.
    if (set.item && lockedItems.has(set.item)) {
      fit += WEIGHTS.itemClash;
      evidence.push(`item clash: ${set.item}`);
      why.push(`${set.item} already used`);
    }
    // Two megas is normal (two of three tournament teams bring a pair and pick
    // one per battle); nobody brings three.
    if (set.megaStone && teamMegas > 0) {
      fit += WEIGHTS.secondMega;
      evidence.push(teamMegas > 1 ? 'third mega' : 'second mega');
      if (teamMegas > 1)
        clashes.push({
          kind: 'mega',
          label: '3rd mega',
          note: 'You already have two megas, and only one can Mega Evolve per battle.',
        });
    }

    const candidate: Suggestion = {
      name: mon.name,
      base,
      set,
      usage: mon.usage,
      fit,
      score: fit * usagePrior(mon.usage),
      evidence,
      why,
      clashes,
      tournament: mon.tournament,
    };
    const prev = byBase.get(base);
    if (!prev || candidate.score > prev.score) byBase.set(base, candidate);
  }

  const suggestions = [...byBase.values()].sort((a, b) => b.score - a.score);
  return { suggestions: suggestions.slice(0, opts.limit ?? 8), gaps, archetypes, roles, weights };
}

/**
 * Picks that work with the team, and strong ones that work against it (they
 * would have made the first `shown` rows on score alone).
 */
export function splitClashes(
  suggestions: Suggestion[],
  shown: number,
): { fits: Suggestion[]; clashing: Suggestion[] } {
  const fits = suggestions.filter((s) => s.clashes.length === 0);
  return { fits, clashing: suggestions.slice(0, shown).filter((s) => s.clashes.length > 0) };
}

/* ---------------------------------------------------------------- audit */

export interface AuditWeights {
  /** fit delta per clean win, × threat weight */
  safe: number;
  /** fit delta per outright loss, × threat weight */
  loses: number;
  /** total delta clamp */
  min: number;
  max: number;
}

/** Default: the team's worst matchups (weighted 0.5..1.5 by usage), clamped to [-1, +1.5]. */
export const WORST_AUDIT: AuditWeights = { safe: 0.25, loses: -0.15, min: -1, max: 1.5 };
/** User-chosen "cover these" targets: covering the picks is the whole point. */
export const TARGET_AUDIT: AuditWeights = { safe: 0.5, loses: -0.3, min: -3, max: 6 };

/**
 * Calc-backed re-score: audit the candidate's set against a threat list
 * (the team's worst meta matchups, or the user's chosen targets). A clean
 * win ("safe") earns fit, losing outright costs it. Pure and synchronous —
 * callers chunk over candidates to keep the UI responsive.
 */
export function auditSuggestion(
  s: Suggestion,
  threats: ThreatRef[],
  ctx: AuditContext = {},
  weights: AuditWeights = WORST_AUDIT,
): Suggestion {
  const beats: string[] = [];
  const losesTo: string[] = [];
  const shaky: string[] = [];
  const verdicts: { name: string; verdict: Verdict }[] = [];
  let delta = 0;
  for (const t of threats) {
    if (t.set.species === s.set.species) continue; // mirror — not evidence
    try {
      const a = auditMatchup(s.set, t.set, ctx);
      const w = t.weight ?? 0.5 + t.usage; // 0.5..1.5
      verdicts.push({ name: t.name, verdict: a.verdict });
      if (a.verdict === 'safe') {
        beats.push(t.name);
        delta += weights.safe * w;
      } else if (a.verdict === 'loses') {
        losesTo.push(t.name);
        delta += weights.loses * w;
      } else {
        shaky.push(t.name);
      }
    } catch {
      /* species/moves outside calc data — no evidence either way */
    }
  }
  const evidence = s.evidence.filter((e) => !e.startsWith('beats ') && !e.startsWith('loses to '));
  const list = (names: string[]) =>
    names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
  if (beats.length) evidence.push(`beats ${list(beats)}`);
  if (losesTo.length) evidence.push(`loses to ${list(losesTo)}`);
  const fit = s.fit + Math.max(weights.min, Math.min(weights.max, delta));
  return {
    ...s,
    fit,
    score: fit * usagePrior(s.usage),
    evidence,
    audit: { beats, losesTo, shaky, verdicts },
  };
}

export type { CoverageGaps, TypeName };
