/** Types + loader for the static /data bundle (dex.json, regulations/*.json). */
import { registerSpecies } from '../engine/speciesRegistry';
import { registerMoves } from '../engine/moveRegistry';
import type { LegalityContext } from '../engine/legality';
import type { Regulation, StatsTable } from '../engine/types';

export interface DexSpecies {
  id: string;
  name: string;
  num: number;
  types: string[];
  baseStats: StatsTable;
  abilities: string[];
  weightkg: number;
  baseSpecies?: string;
  learnset: string[];
  spriteId: string;
}

export interface DexMove {
  id: string;
  name: string;
  type: string;
  category: 'Physical' | 'Special' | 'Status';
  basePower: number;
  accuracy: number | null;
  priority: number;
  target: string;
  shortDesc: string;
  /** set for "could but wouldn't" moves: recharge / charge turn / self-KO / … */
  drawback?: string;
  /** fixed hit count, or [min, max] */
  multihit?: number | [number, number];
  /** natural crit stage when above 1 (high-crit moves) */
  critRatio?: number;
  /** full flag list, only for moves whose flags Champions changed */
  flags?: string[];
  /** Champions removed the secondary effect (matters for Sheer Force) */
  noSecondary?: boolean;
}

export interface DexItem {
  id: string;
  name: string;
  shortDesc: string;
  megaEvolves?: string;
  megaForme?: string;
  /** stones shared by several formes (Tatsugirinite): base forme → mega forme.
   *  megaEvolves/megaForme hold the first entry. Read via DexLookup.stoneFormes. */
  megaFormesByBase?: Record<string, string>;
}

export interface DexAbility {
  id: string;
  name: string;
  shortDesc: string;
}

export interface RegulationData extends Regulation {
  megaFormes: Record<string, string[]>;
  generatedAt: string;
}

export const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Memoized lookup views over the raw dex bundle. */
export class DexLookup {
  readonly species: DexSpecies[];
  readonly moves: DexMove[];
  readonly items: DexItem[];
  readonly abilities: DexAbility[];
  readonly regulation: RegulationData;
  private bySpecies = new Map<string, DexSpecies>();
  private byMove = new Map<string, DexMove>();
  private byItem = new Map<string, DexItem>();
  /** mega forme name → the ROSTER-LEGAL base (Floette-Mega → Floette-Eternal) */
  private megaBase = new Map<string, string>();

  constructor(
    dex: {
      species: DexSpecies[];
      moves: DexMove[];
      items: DexItem[];
      abilities: DexAbility[];
    },
    regulation: RegulationData,
  ) {
    this.species = dex.species;
    this.moves = dex.moves;
    this.items = dex.items;
    this.abilities = dex.abilities;
    this.regulation = regulation;
    for (const s of dex.species) {
      this.bySpecies.set(s.id, s);
      this.bySpecies.set(toId(s.name), s);
    }
    // The calc engine takes stats, weight and forme abilities from the dex,
    // not from its own (lagging) library data.
    registerSpecies(dex.species);
    // …and Champions-rebalanced move power/type against the dex, not the library.
    registerMoves(dex.moves);
    for (const m of dex.moves) this.byMove.set(m.id, m);
    for (const i of dex.items) this.byItem.set(toId(i.name), i);
    for (const [base, formes] of Object.entries(regulation.megaFormes)) {
      for (const f of formes) this.megaBase.set(toId(f), base);
    }
  }

  /** The roster-legal base species for a mega forme (regulation-authoritative). */
  megaBaseOf(formeNameOrId: string): string | undefined {
    return this.megaBase.get(toId(formeNameOrId));
  }

  /** The stone a mega forme must hold (ladder-verified: megas hold their stone). */
  stoneFor(formeNameOrId: string): DexItem | undefined {
    const id = toId(formeNameOrId);
    return this.items.find((i) => this.stoneFormes(i).some(([, f]) => toId(f) === id));
  }

  /** Every [evolving species, mega forme] pair a stone covers (usually one). */
  stoneFormes(item: DexItem): [string, string][] {
    if (item.megaFormesByBase) return Object.entries(item.megaFormesByBase);
    return item.megaEvolves && item.megaForme ? [[item.megaEvolves, item.megaForme]] : [];
  }

  getSpecies(nameOrId: string): DexSpecies | undefined {
    return this.bySpecies.get(toId(nameOrId));
  }
  getMove(nameOrId: string): DexMove | undefined {
    return this.byMove.get(toId(nameOrId));
  }
  getItem(nameOrId: string): DexItem | undefined {
    return this.byItem.get(toId(nameOrId));
  }

  /** Base (non-mega) roster, the browsable/pickable list. */
  get roster(): DexSpecies[] {
    return this.species.filter((s) => !s.baseSpecies);
  }

  megaFormesOf(speciesName: string): DexSpecies[] {
    return (this.regulation.megaFormes[speciesName] ?? [])
      .map((f) => this.getSpecies(f))
      .filter((s): s is DexSpecies => !!s);
  }

  legalityContext(): LegalityContext {
    return {
      allowedSpecies: new Set(this.regulation.allowedSpecies),
      megaFormes: new Map(Object.entries(this.regulation.megaFormes)),
      bannedItems: new Set(this.regulation.bannedItems),
      legalItems: new Set(this.items.map((i) => i.name)),
      stoneOf: new Map(
        this.items.flatMap((i) => this.stoneFormes(i).map(([, forme]) => [forme, i.name] as const)),
      ),
      clauses: this.regulation.clauses,
      learnsets: new Map(this.species.map((s) => [s.name, new Set(s.learnset)])),
      abilities: new Map(this.species.map((s) => [s.name, s.abilities])),
      moveId: toId,
    };
  }
}
