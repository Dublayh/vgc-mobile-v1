/**
 * Damage calc wrapper around @smogon/calc — Approach A from the plan:
 * we compute final stats ourselves with the Champions formula (stats.ts) and
 * inject them into the calc's Pokemon objects, bypassing its internal EV/nature
 * math entirely. This sidesteps the SP-vs-EV rounding question inside the library.
 */
import {
  calculate,
  Field,
  Generations,
  Move,
  Pokemon,
  type Result,
} from '@smogon/calc';
import type { MoveName, NatureName } from '@smogon/calc/dist/data/interface';
import {
  alwaysCrits,
  applyMegaSol,
  applyMimicry,
  applyMoldBreaker,
  applyParentalBondSwap,
  attackPriority,
  dampBlocks,
  fixedDamage,
  FLING_POWER,
  parentalBondFails,
  patched,
} from './championsRules';
import { registeredMove } from './moveRegistry';
import { registeredSpecies } from './speciesRegistry';
import { computeStats, DEFAULT_SP_MODE, type SPRoundingMode } from './stats';
import {
  CHAMPIONS_LEVEL,
  type ChampionsSet,
  type SPSpread,
  type StatsTable,
} from './types';

/** Champions runs on Gen 9 mechanics (mirroring Showdown's Champions formats). */
export const GEN = Generations.get(9);

export interface FieldOptions {
  gameType?: 'Singles' | 'Doubles';
  weather?: 'Sand' | 'Sun' | 'Rain' | 'Snow' | 'Hail';
  terrain?: 'Electric' | 'Grassy' | 'Psychic' | 'Misty';
  attackerSide?: SideOptions;
  defenderSide?: SideOptions;
}

export interface SideOptions {
  isReflect?: boolean;
  isLightScreen?: boolean;
  isAuroraVeil?: boolean;
  isHelpingHand?: boolean;
  isTailwind?: boolean;
  isFriendGuard?: boolean;
  isProtected?: boolean;
}

export interface CalcPokemonOptions {
  /** Use the mega forme (Omni Ring). Caller passes the resolved forme name. */
  formeName?: string;
  boosts?: Partial<StatsTable>;
  /** Explicit status. When omitted, a held Flame/Toxic Orb applies its status
   *  (see orbStatus); pass '' to force a healthy mon. */
  status?: CalcStatus;
  /** false = the orb hasn't activated yet (turn 1). Default true. */
  orbActive?: boolean;
  curHPPercent?: number; // 0–100
  spMode?: SPRoundingMode;
}

export type CalcStatus = 'slp' | 'psn' | 'brn' | 'frz' | 'par' | 'tox' | '';

/** What toCalcPokemon remembers beyond the library's own fields. Lost on
 *  clone(), so runCalc reads it off the original arguments. */
type ChampionsPokemon = Pokemon & {
  championsSP?: SPSpread;
  /** forme that deals the damage when it isn't the one taking it (Aegislash) */
  attackingForme?: Pokemon;
};

const ORB_STATUS: Record<string, 'brn' | 'tox'> = { 'Flame Orb': 'brn', 'Toxic Orb': 'tox' };
const STATUS_PROOF = new Set(['Comatose', 'Purifying Salt']);
const BURN_PROOF = new Set(['Water Veil', 'Water Bubble', 'Thermal Exchange']);
const POISON_PROOF = new Set(['Immunity', 'Pastel Veil']);

/**
 * The status a held Flame/Toxic Orb leaves its holder in from the end of
 * turn 1 on — the state Guts, Toxic Boost, Flare Boost, Marvel Scale, Quick
 * Feet and Facade sets are built around. '' when there's no orb or the holder
 * is immune (Fire types vs. burn, Poison/Steel vs. poison, blocking abilities).
 */
export function orbStatus(item: string | undefined, types: readonly string[], ability: string): 'brn' | 'tox' | '' {
  const status = item ? ORB_STATUS[item] : undefined;
  if (!status || STATUS_PROOF.has(ability)) return '';
  if (status === 'brn') return types.includes('Fire') || BURN_PROOF.has(ability) ? '' : 'brn';
  return types.includes('Poison') || types.includes('Steel') || POISON_PROOF.has(ability) ? '' : 'tox';
}

const canBeBurned = (p: Pokemon): boolean =>
  !p.types.includes('Fire' as Pokemon['types'][0]) &&
  !STATUS_PROOF.has(p.ability ?? '') &&
  !BURN_PROOF.has(p.ability ?? '');

/**
 * Build a @smogon/calc Pokemon carrying Champions-correct stats. `formeName`
 * (e.g. "Garchomp-Mega") switches to the mega forme; SP/alignment stay the
 * same but base stats come from the forme.
 *
 * Approach A, clone-proof variant: `calculate()` CLONES its inputs and
 * recomputes stats from base/IV/EV/nature — mutating rawStats after
 * construction does NOT survive (caught by an on-screen calc mismatch).
 * Instead we exploit that clone() re-passes `overrides`: at level 50 /
 * IV 31 / EV 0 / neutral nature the library's formula reduces to
 *   nonHP = base + 20,  HP = base + 75
 * so we pass inverted base stats via `overrides.baseStats` and the library
 * computes our exact Champions stats — on the original AND every clone.
 */
export function toCalcPokemon(set: ChampionsSet, opts: CalcPokemonOptions = {}): Pokemon {
  const name = opts.formeName ?? set.species;
  // The library has no plain "Aegislash": it defends as Shield, attacks as Blade.
  const libName = name === 'Aegislash' ? 'Aegislash-Shield' : name;
  const registered = registeredSpecies(name);
  const probe = new Pokemon(GEN, libName);
  const realBase = registered?.baseStats ?? (probe.species.baseStats as StatsTable);
  const stats = computeStats(realBase, set.sp, set.alignment, opts.spMode ?? DEFAULT_SP_MODE);

  // Forme swaps (megas) fix the ability: a stale base-forme ability on the set
  // (Garchomp's Rough Skin on a Garchomp-Mega) must never leak into the damage
  // math. The forme's real ability list comes from the dex registry when the
  // app has loaded one — @smogon/calc's own forme data lags Showdown
  // (Golisopod-Mega listed with Emergency Exit, not Tough Claws) and would
  // otherwise "correct" the right ability away.
  let ability = set.ability;
  if (opts.formeName && opts.formeName !== set.species) {
    const formeAbilities =
      registered?.abilities ?? (Object.values(probe.species.abilities ?? {}) as string[]);
    if (formeAbilities.length && !formeAbilities.includes(set.ability)) {
      ability = formeAbilities[0];
    }
  }

  const invertedBase: StatsTable = {
    hp: realBase.hp === 1 ? 1 : stats.hp - 75, // base HP 1 = Shedinja special case
    atk: stats.atk - 20,
    def: stats.def - 20,
    spa: stats.spa - 20,
    spd: stats.spd - 20,
    spe: stats.spe - 20,
  };

  const pokemon: ChampionsPokemon = new Pokemon(GEN, libName, {
    level: CHAMPIONS_LEVEL,
    ability: ability as Pokemon['ability'],
    // Slow Start halves Atk/Spe for its first five turns — assume it's running.
    abilityOn: ability === 'Slow Start',
    // Genders aren't modeled, so Rivalry stays neutral (the library's default
    // is male vs. male: a free 25%).
    gender: ability === 'Rivalry' ? 'N' : undefined,
    item: set.item as Pokemon['item'],
    nature: 'Serious' as NatureName, // alignment already applied in computeStats
    overrides: {
      baseStats: invertedBase,
      ...(registered?.weightkg ? { weightkg: registered.weightkg } : {}),
    },
    boosts: opts.boosts,
    status:
      opts.status ??
      (opts.orbActive === false
        ? ''
        : orbStatus(set.item, probe.species.types as string[], ability)),
    moves: set.moves.filter((m): m is string => !!m) as MoveName[],
    curHP:
      opts.curHPPercent !== undefined
        ? Math.max(1, Math.floor((stats.hp * opts.curHPPercent) / 100))
        : undefined,
  });

  // Champions SP spread, kept for SP-aware calc descriptions (see runCalc).
  pokemon.championsSP = { ...set.sp };
  if (libName === 'Aegislash-Shield') {
    pokemon.attackingForme = toCalcPokemon({ ...set, species: 'Aegislash-Blade' }, { ...opts, formeName: undefined });
  }
  return pokemon;
}

export function buildField(opts: FieldOptions = {}): Field {
  return new Field({
    gameType: opts.gameType ?? 'Doubles',
    weather: opts.weather,
    terrain: opts.terrain,
    attackerSide: opts.attackerSide,
    defenderSide: opts.defenderSide,
  });
}

export interface DamageResult {
  /** e.g. "50.2 - 59.4%" */
  percentRange: string;
  minPercent: number;
  maxPercent: number;
  /** total damage per roll; multi-hit moves sum every hit at the same roll */
  rolls: number[];
  /** the 16 rolls of each hit (one row unless multi-hit / Parental Bond) */
  hitRolls: number[][];
  /** hits assumed: 3 for 2–5-hit moves (5 with Skill Link), every hit for fixed counts */
  hits: number;
  /** e.g. "guaranteed 2HKO" */
  koChance: string;
  /** Full one-line description from the calc, ready for "copy calc". */
  description: string;
  raw: Result;
}

/** Exact odds of each damage total, hits rolling independently: [damage, probability][]. */
export function damageOdds(result: DamageResult): [number, number][] {
  let odds = new Map<number, number>([[0, 1]]);
  for (const hit of result.hitRolls) {
    const next = new Map<number, number>();
    for (const [sum, p] of odds) {
      for (const d of hit) next.set(sum + d, (next.get(sum + d) ?? 0) + p / hit.length);
    }
    odds = next;
  }
  return [...odds];
}

/** The library's damage shapes — fixed number, 16 rolls, or a row per hit — as rows. */
function toHitRolls(damage: Result['damage']): number[][] {
  if (typeof damage === 'number') return [[damage]];
  const rows = damage as (number | number[])[];
  return rows.some(Array.isArray)
    ? rows.map((r) => (Array.isArray(r) ? r : [r]))
    : [rows as number[]];
}

type MoveOverrides = Partial<{
  name: Move['name'];
  basePower: number;
  type: Move['type'];
  category: Move['category'];
  flags: Move['flags'];
  secondaries: Move['secondaries'];
  priority: number;
}>;

/**
 * A calc Move carrying CHAMPIONS data: the library ships mainline move data,
 * while dex.json carries the champions mod's rebalances (see moveRegistry).
 * Only fields that differ are overridden, so variable-power/-type moves keep
 * the library's own handling. The ONE way the engine builds a Move.
 */
export function championsMove(
  moveName: string,
  opts: { isCrit?: boolean; hits?: number; ability?: string } = {},
  extra: MoveOverrides = {},
): { move: Move; overrides: MoveOverrides } {
  // The ability decides 2–5-hit counts (Skill Link).
  const moveOpts = { ...opts, ability: opts.ability as Pokemon['ability'] };
  const base = new Move(GEN, moveName, moveOpts);
  const champ = registeredMove(moveName);
  const overrides: MoveOverrides = {};
  if (champ) {
    if (champ.basePower !== base.bp) overrides.basePower = champ.basePower;
    if (champ.type !== base.type) overrides.type = champ.type as Move['type'];
    if (champ.category !== base.category) overrides.category = champ.category as Move['category'];
    if (champ.flags) overrides.flags = Object.fromEntries(champ.flags.map((f) => [f, 1])) as Move['flags'];
    if (champ.noSecondary) overrides.secondaries = false as unknown as Move['secondaries'];
  }
  const all = { ...overrides, ...extra };
  if (Object.keys(all).length === 0) return { move: base, overrides };
  return {
    move: new Move(GEN, moveName, { ...moveOpts, overrides: all }),
    overrides,
  };
}

export function runCalc(
  attackerIn: Pokemon,
  defenderIn: Pokemon,
  moveName: string,
  fieldIn: Field = buildField(),
  moveOptions: { isCrit?: boolean; hits?: number } = {},
): DamageResult {
  // `attacker`/`defender` label the result; the calc* copies carry corrections.
  const attacker = (attackerIn as ChampionsPokemon).attackingForme ?? attackerIn;
  const defender = defenderIn;
  const field = applyMegaSol(attacker, fieldIn);
  let calcAttacker = applyMimicry(attacker, field);
  const calcDefender = applyParentalBondSwap(
    attacker,
    applyMoldBreaker(attacker, applyMimicry(defender, field)),
  );
  const isDragonDarts = moveName === 'Dragon Darts';

  // Leaf Guard blocks its own orb's status in sun.
  if (attacker.hasAbility('Leaf Guard') && field.hasWeather('Sun') && attacker.hasItem('Flame Orb', 'Toxic Orb')) {
    calcAttacker = patched(calcAttacker, { status: '' });
  }

  const options = {
    ...moveOptions,
    ability: attacker.ability,
    isCrit: moveOptions.isCrit || alwaysCrits(attacker, registeredMove(moveName)),
  };
  let { move } = championsMove(moveName, options);
  // Raised priority (Grassy Glide, Gale Wings) can be blocked like any other.
  const priority = attackPriority(attacker, move, field);
  const raised: MoveOverrides = priority > 0 && move.priority <= 0 ? { priority } : {};
  const rebuild = (extra: MoveOverrides) => {
    move = championsMove(moveName, options, { ...raised, ...extra }).move;
  };
  if (raised.priority) rebuild({});

  // Champions buffs Toxic Boost to 2× (mainline 1.5×) base power on physical
  // moves while poisoned — Showdown data/mods/champions/abilities.ts. The
  // library hardcodes 1.5×, so hand it a no-op ability and a doubled base
  // power instead: a 2× BP modifier is exact (8192/4096), so this matches
  // Showdown's onBasePower chainModify(2) roll for roll.
  const champToxicBoost =
    attacker.hasAbility('Toxic Boost') &&
    (attacker.status === 'psn' || attacker.status === 'tox') &&
    move.category === 'Physical';
  if (champToxicBoost) {
    calcAttacker = patched(calcAttacker, { ability: 'Pressure' }); // no damage effect
    if (move.bp > 0) {
      rebuild({ basePower: move.bp * 2 });
    } else {
      // Low Kick, Flail, Fling…: let the library work the power out, then double
      // it under another name so its table doesn't overwrite ours.
      const power = FLING_POWER[move.named('Fling') ? (attacker.item ?? '') : ''] ??
        calculate(GEN, calcAttacker, calcDefender, move, field).rawDesc.moveBP;
      if (power) rebuild({ basePower: power * 2, name: `${moveName} (Toxic Boost)` as Move['name'] });
    }
  } else if (attacker.hasAbility('Parental Bond') && parentalBondFails(move.name)) {
    calcAttacker = patched(calcAttacker, { ability: 'Pressure' });
  } else if (
    attacker.hasAbility('Mega Sol') &&
    move.named('Solar Beam', 'Solar Blade') &&
    field.hasWeather('Rain')
  ) {
    // Its moves act as if in sun, so the bad-weather halving never happens.
    rebuild({ basePower: move.bp * 2 });
  } else if (move.named('Acrobatics') && attacker.hasAbility('Klutz') && attacker.item) {
    // Klutz mutes the item but it's still held: no doubling.
    rebuild({ basePower: move.bp / 2 });
  } else if (move.named('Fling') && !attacker.hasAbility('Klutz') && FLING_POWER[attacker.item ?? '']) {
    // Any other name skips the library's (incomplete) Fling power table.
    rebuild({ basePower: FLING_POWER[attacker.item!], name: `Fling (${attacker.item})` as Move['name'] });
  }

  const fixed = fixedDamage(moveName, calcAttacker, calcDefender);
  if (fixed !== null) rebuild({ basePower: 1 }); // only to learn about immunities
  if (dampBlocks(moveName, attacker, defender)) rebuild({ basePower: 0 });

  const result = calculate(GEN, calcAttacker, calcDefender, move, field);
  let hitRolls = toHitRolls(result.damage);

  if (fixed !== null && Math.max(...hitRolls[0]) > 0) hitRolls = [[fixed]];
  // In doubles the two darts split between the foes; in singles both hit.
  if (isDragonDarts && field.gameType === 'Doubles') {
    hitRolls = hitRolls.slice(0, 1);
    result.move.hits = 1;
    result.rawDesc.hits = undefined;
  }
  // Parental Bond's second hit: Assurance doubles (the target was just hurt),
  // and a resist berry is already eaten.
  if (hitRolls.length > 1 && attacker.hasAbility('Parental Bond')) {
    const later = move.named('Assurance') ? championsMove(moveName, options, { basePower: move.bp * 2 }).move : move;
    const eaten = calcDefender.item?.endsWith('Berry') ? patched(calcDefender, { item: '' }) : calcDefender;
    if (later !== move || eaten !== calcDefender) {
      hitRolls = [hitRolls[0], ...toHitRolls(calculate(GEN, calcAttacker, eaten, later, field).damage).slice(1)];
    }
  }
  // Spicy Spray burns the attacker after the first hit of a multi-hit move.
  if (
    hitRolls.length > 1 &&
    move.category === 'Physical' &&
    defender.hasAbility('Spicy Spray') &&
    !calcAttacker.status &&
    canBeBurned(calcAttacker)
  ) {
    const burned = calculate(GEN, patched(calcAttacker, { status: 'brn' }), calcDefender, move, field);
    // A Rawst/Lum Berry cures the first burn, so one more hit lands clean.
    const clean = attacker.hasItem('Rawst Berry', 'Lum Berry') && !attacker.hasAbility('Klutz') ? 2 : 1;
    hitRolls = [...hitRolls.slice(0, clean), ...toHitRolls(burned.damage).slice(clean)];
  }
  result.damage = (hitRolls.length > 1 ? hitRolls : hitRolls[0].length > 1 ? hitRolls[0] : hitRolls[0][0]) as Result['damage'];

  const rollCount = Math.max(...hitRolls.map((h) => h.length));
  const damage = Array.from({ length: rollCount }, (_, i) =>
    hitRolls.reduce((sum, h) => sum + (h[i] ?? h[0]), 0),
  );
  const maxHP = defender.maxHP();
  const min = Math.min(...damage);
  const max = Math.max(...damage);
  const minPercent = Math.round((min / maxHP) * 1000) / 10;
  const maxPercent = Math.round((max / maxHP) * 1000) / 10;

  let koChance = '';
  let description = '';
  try {
    description = spDescription(result.fullDesc('%', false), attacker, defender);
    // The ability was swapped out for the calc — put it back in the text.
    if (champToxicBoost) description = description.replace(`${attacker.name} `, `Toxic Boost ${attacker.name} `);
    koChance = result.kochance().text ?? '';
  } catch {
    // Status moves / zero-damage results have no KO chance.
  }

  return {
    percentRange: `${minPercent} - ${maxPercent}%`,
    minPercent,
    maxPercent,
    rolls: damage,
    hitRolls,
    hits: hitRolls.length,
    koChance,
    description,
    raw: result,
  };
}

/**
 * The library prints spreads in EV terms ("0 Atk … vs. 0 HP / 0 Def …"),
 * which is meaningless under overridden bases — rewrite them as SP values.
 */
function spDescription(desc: string, attacker: Pokemon, defender: Pokemon): string {
  const atkSP = (attacker as ChampionsPokemon).championsSP;
  const defSP = (defender as ChampionsPokemon).championsSP;
  let out = desc;
  if (atkSP) {
    out = out.replace(/^(\d+)([+-]?) (Atk|SpA) /, (_m, _n, _sign, stat: string) => {
      const sp = stat === 'Atk' ? atkSP.atk : atkSP.spa;
      return `${sp} SP ${stat} `;
    });
  }
  if (defSP) {
    out = out.replace(
      /vs\. (\d+) HP \/ (\d+)([+-]?) (Def|SpD)/,
      (_m, _hp, _n, _sign, stat: string) => {
        const sp = stat === 'Def' ? defSP.def : defSP.spd;
        return `vs. ${defSP.hp} SP HP / ${sp} SP ${stat}`;
      },
    );
  }
  return out;
}

/** Convenience: full calc straight from two sets. */
export function calcSets(
  attackerSet: ChampionsSet,
  defenderSet: ChampionsSet,
  moveName: string,
  fieldOpts: FieldOptions = {},
  attackerOpts: CalcPokemonOptions = {},
  defenderOpts: CalcPokemonOptions = {},
): DamageResult {
  return runCalc(
    toCalcPokemon(attackerSet, attackerOpts),
    toCalcPokemon(defenderSet, defenderOpts),
    moveName,
    buildField(fieldOpts),
  );
}
