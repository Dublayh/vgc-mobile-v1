import { create } from 'zustand';
import type { DexSort } from '../features/dex/dexSort';

export type Tab = 'teams' | 'calc' | 'dex' | 'meta' | 'draft';
export type MetaSegment = 'usage' | 'speed' | 'threats' | 'tourney';
export type CalcScreen = 'matchup' | 'sweep';
export type ThreatView = 'worst' | 'browse';
export type SpeedView = 'team' | 'ladder';
export type DraftTab = 'bring' | 'lines' | 'speed' | 'matchups';

/**
 * Navigation state, mirrored to the URL hash with REAL history entries —
 * the browser/phone back button pops one nested level at a time:
 *   #teams · #teams/build · #teams/<teamId> · #teams/<teamId>/<slot> · #teams/<teamId>/preview
 *   #calc · #calc/sweep
 *   #dex · #dex/<speciesId> · #dex/<speciesId>/<forme>
 *   #meta/<segment> · #meta/usage/<mon> · #meta/threats/<mon> · #meta/threats/browse
 *   #meta/speed · #meta/speed/ladder
 *   #draft · #draft/<rosterId> · #draft/<opponentRosterId>/plan
 *   #draft/<opponentRosterId>/plan/<lines|speed|matchups> (phone tabs; bring = none)
 *   #share/<blob>
 * Forward navigation pushes; popstate re-parses without pushing.
 * ANY nested screen must live here, not in component state, or back won't see it.
 */
interface NavState {
  tab: Tab;
  teamId: string | null;
  slot: number | null;
  /** team preview helper for teamId */
  teamPreview: boolean;
  /** Build to beat: teams designed for a list of targets */
  teamBuild: boolean;
  calcScreen: CalcScreen;
  dexSpecies: string | null;
  /** forme name shown on the dex detail (null = base) */
  dexForme: string | null;
  shareBlob: string | null;
  metaSegment: MetaSegment;
  /** usage-detail mon name (Meta › Usage) */
  metaMon: string | null;
  /** selected threat name (Meta › Threats) */
  threatName: string | null;
  threatView: ThreatView;
  /** Meta › Speed: my team's matchups, or the full ladder */
  speedView: SpeedView;
  /** draft roster being edited / planned against */
  draftRosterId: string | null;
  /** bring planner (my roster vs. draftRosterId) */
  draftPlan: boolean;
  /** phone: which part of the bring planner is showing (desktop shows them all) */
  draftTab: DraftTab;
}

interface UIState extends NavState {
  /** team the Meta tab's team-aware views (Speed, Threats) are looking at */
  metaTeamId: string | null;
  /** Team Completer "cover these" picks (usage mon names) — session-scoped */
  completerTargets: string[];
  setCompleterTargets: (names: string[]) => void;
  /** Dex list order — session-scoped, survives opening a species */
  dexSort: DexSort;
  setDexSort: (sort: DexSort) => void;
  setTab: (tab: Tab) => void;
  openTeam: (id: string | null) => void;
  openSlot: (slot: number | null) => void;
  /** open or close the team preview helper (optionally on another team) */
  openPreview: (open: boolean, teamId?: string) => void;
  /** the opponent's team there, as forme names — session-scoped */
  previewFoes: string[];
  setPreviewFoes: (names: string[]) => void;
  openBuild: (open: boolean) => void;
  /** mons to beat / to use / to leave out there (usage names) — session-scoped */
  buildTargets: string[];
  buildKeep: string[];
  buildAvoid: string[];
  setBuildTargets: (names: string[]) => void;
  setBuildKeep: (names: string[]) => void;
  setBuildAvoid: (names: string[]) => void;
  openCalc: (screen: CalcScreen) => void;
  openDexSpecies: (id: string | null) => void;
  openDexForme: (name: string | null) => void;
  clearShare: () => void;
  setMetaSegment: (segment: MetaSegment) => void;
  openMetaMon: (name: string | null) => void;
  openThreat: (name: string | null) => void;
  setThreatView: (view: ThreatView) => void;
  setSpeedView: (view: SpeedView) => void;
  setMetaTeamId: (id: string | null) => void;
  openDraftRoster: (id: string | null) => void;
  openDraftPlan: (opponentId: string) => void;
  setDraftTab: (tab: DraftTab) => void;
}

const DEFAULT_NAV: NavState = {
  tab: 'teams',
  teamId: null,
  slot: null,
  teamPreview: false,
  teamBuild: false,
  calcScreen: 'matchup',
  dexSpecies: null,
  dexForme: null,
  shareBlob: null,
  metaSegment: 'usage',
  metaMon: null,
  threatName: null,
  threatView: 'worst',
  speedView: 'team',
  draftRosterId: null,
  draftPlan: false,
  draftTab: 'bring',
};

const TABS: readonly Tab[] = ['teams', 'calc', 'dex', 'meta', 'draft'];
const DRAFT_TABS: readonly DraftTab[] = ['bring', 'lines', 'speed', 'matchups'];
const SEGMENTS: readonly MetaSegment[] = ['usage', 'speed', 'threats', 'tourney'];

function parseHash(): NavState {
  const nav = { ...DEFAULT_NAV };
  const parts = location.hash
    .replace(/^#/, '')
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });

  if (parts[0] === 'share' && parts[1]) {
    nav.shareBlob = parts[1];
    return nav;
  }
  const tab = TABS.find((t) => t === parts[0]);
  if (!tab) return nav;
  nav.tab = tab;
  if (tab === 'teams' && parts[1] === 'build') {
    nav.teamBuild = true;
  } else if (tab === 'teams') {
    nav.teamId = parts[1] ?? null;
    nav.teamPreview = !!parts[1] && parts[2] === 'preview';
    nav.slot = parts[2] !== undefined && !nav.teamPreview ? Number(parts[2]) : null;
  } else if (tab === 'calc') {
    nav.calcScreen = parts[1] === 'sweep' ? 'sweep' : 'matchup';
  } else if (tab === 'dex') {
    nav.dexSpecies = parts[1] ?? null;
    nav.dexForme = parts[2] ?? null;
  } else if (tab === 'meta') {
    nav.metaSegment = SEGMENTS.find((s) => s === parts[1]) ?? 'usage';
    if (nav.metaSegment === 'usage') nav.metaMon = parts[2] ?? null;
    if (nav.metaSegment === 'speed' && parts[2] === 'ladder') nav.speedView = 'ladder';
    if (nav.metaSegment === 'threats') {
      if (parts[2] === 'browse') nav.threatView = 'browse';
      else nav.threatName = parts[2] ?? null;
    }
  } else if (tab === 'draft') {
    nav.draftRosterId = parts[1] ?? null;
    nav.draftPlan = !!parts[1] && parts[2] === 'plan';
    if (nav.draftPlan) nav.draftTab = DRAFT_TABS.find((t) => t === parts[3]) ?? 'bring';
  }
  return nav;
}

function toHash(s: NavState): string {
  if (s.shareBlob) return `#share/${s.shareBlob}`;
  let hash = `#${s.tab}`;
  if (s.tab === 'teams' && s.teamBuild) {
    hash += '/build';
  } else if (s.tab === 'teams' && s.teamId) {
    hash += `/${s.teamId}`;
    if (s.teamPreview) hash += '/preview';
    else if (s.slot !== null) hash += `/${s.slot}`;
  } else if (s.tab === 'calc') {
    if (s.calcScreen === 'sweep') hash += '/sweep';
  } else if (s.tab === 'dex' && s.dexSpecies) {
    hash += `/${encodeURIComponent(s.dexSpecies)}`;
    if (s.dexForme) hash += `/${encodeURIComponent(s.dexForme)}`;
  } else if (s.tab === 'meta') {
    hash += `/${s.metaSegment}`;
    const leaf =
      s.metaSegment === 'usage'
        ? s.metaMon
        : s.metaSegment === 'threats'
          ? (s.threatName ?? (s.threatView === 'browse' ? 'browse' : null))
          : s.metaSegment === 'speed' && s.speedView === 'ladder'
            ? 'ladder'
            : null;
    if (leaf) hash += `/${encodeURIComponent(leaf)}`;
  } else if (s.tab === 'draft' && s.draftRosterId) {
    hash += `/${encodeURIComponent(s.draftRosterId)}`;
    if (s.draftPlan) hash += s.draftTab === 'bring' ? '/plan' : `/plan/${s.draftTab}`;
  }
  return hash;
}

export const useUI = create<UIState>((set, get) => {
  const apply = (patch: Partial<NavState>) => {
    set(patch);
    const hash = toHash(get());
    if (location.hash !== hash) history.pushState(null, '', hash);
  };
  return {
    ...parseHash(),
    metaTeamId: null,
    completerTargets: [],
    setCompleterTargets: (completerTargets) => set({ completerTargets }),
    dexSort: 'usage',
    setDexSort: (dexSort) => set({ dexSort }),
    setTab: (tab) => apply({ tab, shareBlob: null }),
    openTeam: (teamId) => apply({ tab: 'teams', teamId, slot: null, teamPreview: false, teamBuild: false, shareBlob: null }),
    openPreview: (teamPreview, teamId) => apply({ teamPreview, slot: null, ...(teamId ? { teamId } : {}) }),
    openBuild: (teamBuild) => apply({ tab: 'teams', teamBuild, teamId: null, slot: null, teamPreview: false }),
    buildTargets: [],
    buildKeep: [],
    buildAvoid: [],
    setBuildTargets: (buildTargets) => set({ buildTargets }),
    setBuildKeep: (buildKeep) => set({ buildKeep }),
    setBuildAvoid: (buildAvoid) => set({ buildAvoid }),
    previewFoes: [],
    setPreviewFoes: (previewFoes) => set({ previewFoes }),
    openSlot: (slot) => apply({ slot }),
    openCalc: (calcScreen) => apply({ tab: 'calc', calcScreen, shareBlob: null }),
    openDexSpecies: (dexSpecies) => apply({ dexSpecies, dexForme: null }),
    openDexForme: (dexForme) => apply({ dexForme }),
    clearShare: () => apply({ shareBlob: null }),
    setMetaSegment: (metaSegment) => apply({ metaSegment, metaMon: null, threatName: null }),
    openMetaMon: (metaMon) => apply({ metaMon }),
    openThreat: (threatName) => apply({ threatName }),
    setThreatView: (threatView) => apply({ threatView, threatName: null }),
    setSpeedView: (speedView) => apply({ speedView }),
    setMetaTeamId: (metaTeamId) => set({ metaTeamId }),
    openDraftRoster: (draftRosterId) =>
      apply({ tab: 'draft', draftRosterId, draftPlan: false, draftTab: 'bring', shareBlob: null }),
    openDraftPlan: (draftRosterId) =>
      apply({ tab: 'draft', draftRosterId, draftPlan: true, draftTab: 'bring', shareBlob: null }),
    setDraftTab: (draftTab) => apply({ draftTab }),
  };
});

// Back/forward (and manual hash edits) re-parse WITHOUT pushing new entries.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    useUI.setState(parseHash());
  });
}
