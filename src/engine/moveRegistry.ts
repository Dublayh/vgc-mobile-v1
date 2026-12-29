/**
 * Dex-authoritative move data, registered once when the dex bundle loads.
 * dex.json carries Champions' rebalances (Showdown champions mod moves.ts:
 * Psyshield Bash 90 BP, Trop Kick 85, Mountain Gale 120, Snap Trap
 * Steel-type…), while @smogon/calc ships mainline gen-9 values — so runCalc
 * takes power/type/category/flags from here, and the dex, the calc and every
 * analysis read the SAME numbers. Kept engine-pure (no calc import), like
 * speciesRegistry, so the data layer can fill it from the main chunk.
 */
const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface RegisteredMove {
  basePower: number;
  type: string;
  category: string;
  /** natural bracket (the library drops negative ones) */
  priority?: number;
  /** crit stage when above 1 */
  critRatio?: number;
  /** full flag list, when Champions changed it */
  flags?: string[];
  /** Champions removed the secondary effect */
  noSecondary?: boolean;
}

const registry = new Map<string, RegisteredMove>();

export function registerMoves(entries: Iterable<RegisteredMove & { id: string }>): void {
  for (const { id, basePower, type, category, priority, critRatio, flags, noSecondary } of entries) {
    registry.set(id, { basePower, type, category, priority, critRatio, flags, noSecondary });
  }
}

/** The registered (Champions) data for a move name/id, if the dex is loaded. */
export function registeredMove(nameOrId: string): RegisteredMove | undefined {
  return registry.get(toId(nameOrId));
}
