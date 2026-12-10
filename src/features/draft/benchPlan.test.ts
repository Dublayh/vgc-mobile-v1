import { describe, expect, it } from 'vitest';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import type { Verdict } from '../analysis/completer';
import {
  coverageScore,
  explainBring,
  planBring,
  subsets,
  type MatchupMatrix,
  type PlanMon,
  type PlanSide,
} from './benchPlan';

const set = (species: string, megaStone?: string): ChampionsSet => ({
  species,
  ...(megaStone ? { megaStone } : {}),
  ability: '',
  alignment: 'Serious',
  sp: { ...EMPTY_SP },
  moves: [],
});
const mon = (name: string, extra: Partial<PlanMon> = {}): PlanMon => ({
  name,
  set: set(name),
  usage: 0.1,
  roles: [],
  ...extra,
});
const side = (n: number, prefix: string, extra: (i: number) => Partial<PlanMon> = () => ({})): PlanSide => ({
  mons: [...Array(n).keys()].map((i) => mon(`${prefix}${i}`, extra(i))),
});
/** Matrix where everything is shaky unless overridden. */
function matrix(nMine: number, nTheirs: number): MatchupMatrix {
  return {
    mine: [...Array(nMine)].map(() => Array<Verdict | null>(nTheirs).fill('shaky')),
    theirs: [...Array(nTheirs)].map(() => Array<Verdict | null>(nMine).fill('shaky')),
    audits: [...Array(nMine)].map(() => Array(nTheirs).fill(null)),
  };
}
/** Mark "a beats b" in a consistent pair of verdicts. */
const beats = (m: MatchupMatrix, mine: number, theirs: number) => {
  m.mine[mine][theirs] = 'safe';
  m.theirs[theirs][mine] = 'loses';
};
const loses = (m: MatchupMatrix, mine: number, theirs: number) => {
  m.mine[mine][theirs] = 'loses';
  m.theirs[theirs][mine] = 'safe';
};

describe('subsets', () => {
  it('enumerates C(10,6) = 210 sheets', () => {
    expect(subsets(10, 6)).toHaveLength(210);
  });
  it('honors in/out locks', () => {
    const locks = ['in', 'out', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'] as const;
    const all = subsets(10, 6, [...locks]);
    expect(all).toHaveLength(56); // C(8,5)
    expect(all.every((s) => s.includes(0) && !s.includes(1))).toBe(true);
  });
  it('falls back to everything when the roster is short', () => {
    expect(subsets(4, 6)).toEqual([[0, 1, 2, 3]]);
  });
});

describe('coverageScore', () => {
  it('rewards answers and penalizes being beaten', () => {
    const m = matrix(2, 1);
    beats(m, 0, 0);
    loses(m, 1, 0);
    expect(coverageScore([0], m.mine, m.theirs, [1])).toBeGreaterThan(
      coverageScore([1], m.mine, m.theirs, [1]),
    );
  });
  it('ignores foes with zero weight', () => {
    const m = matrix(1, 2);
    loses(m, 0, 1);
    expect(coverageScore([0], m.mine, m.theirs, [1, 0])).toBe(0);
  });
});

describe('planBring', () => {
  it('predicts the opponent brings what beats my roster', () => {
    const me = side(10, 'm');
    const them = side(10, 't');
    const m = matrix(10, 10);
    // Their 0..5 each beat half my roster; 6..9 lose to everything.
    for (let j = 0; j < 6; j++) for (let i = 0; i < 5; i++) loses(m, (i + j) % 10, j);
    for (let j = 6; j < 10; j++) for (let i = 0; i < 10; i++) beats(m, i, j);
    const plan = planBring(me, them, m);
    expect(plan.theirOptions[0].bring).toEqual([0, 1, 2, 3, 4, 5]);
    for (let j = 0; j < 6; j++) expect(plan.theirBringProb[j]).toBeGreaterThan(0.5);
    for (let j = 6; j < 10; j++) expect(plan.theirBringProb[j]).toBeLessThan(0.5);
    const total = plan.theirOptions.reduce((s, o) => s + o.prob!, 0);
    expect(total).toBeCloseTo(1, 6);
  });

  it('picks my mons that answer their LIKELY bring, not their benchwarmers', () => {
    const me = side(10, 'm');
    const them = side(10, 't', (j) => ({ usage: j < 6 ? 0.2 : 0.001 }));
    const m = matrix(10, 10);
    // their 6..9 are dead weight (lose to everything) so 0..5 get brought
    for (let j = 6; j < 10; j++) for (let i = 0; i < 10; i++) beats(m, i, j);
    // my 0..5 beat their 0..5 (the likely bring)
    for (let i = 0; i < 6; i++) beats(m, i, i);
    const plan = planBring(me, them, m);
    expect(plan.myOptions[0].bring).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('discourages a second mega', () => {
    const me = side(7, 'm', (i) => (i < 2 ? { set: set(`m${i}`, `m${i}-Mega`) } : {}));
    const them = side(6, 't');
    const plan = planBring(me, them, matrix(7, 6));
    const megas = plan.myOptions[0].bring.filter((i) => i < 2);
    expect(megas).toHaveLength(1);
  });

  it('respects my locks', () => {
    const me = side(10, 'm');
    me.locks = ['out', 'out', 'out', 'out', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'];
    const plan = planBring(me, side(10, 't'), matrix(10, 10));
    expect(plan.myOptions).toHaveLength(1);
    expect(plan.myOptions[0].bring).toEqual([4, 5, 6, 7, 8, 9]);
  });
});

describe('explainBring', () => {
  it('lists likely foes nothing in the bring beats', () => {
    const m = matrix(2, 3);
    beats(m, 0, 0);
    loses(m, 1, 1);
    const { members, uncovered } = explainBring([0, 1], m, [0.9, 0.8, 0.1]);
    expect(members[0].beats).toEqual([0]);
    expect(members[1].losesTo).toEqual([1]);
    expect(uncovered).toEqual([1]); // index 2 is below the likelihood floor
  });
});
