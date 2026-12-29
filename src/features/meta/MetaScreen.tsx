import { useSettings } from '../../app/settings';
import { useUI, type MetaSegment } from '../../app/store';
import { useMemo } from 'react';
import { Segmented } from '../../app/ui/Chip';
import { EmptyState } from '../../app/ui/EmptyState';
import { Icon } from '../../app/ui/Icon';
import type { DexLookup } from '../../data/dex';
import { useTournaments } from '../../data/useTournaments';
import { isSinglesData, useUsage } from '../../data/useUsage';
import { SpeedTiers } from './SpeedTiers';
import { ThreatAudit } from './ThreatAudit';
import { TournamentTeams } from './TournamentTeams';
import { withTournamentMons } from './tournamentUsage';
import { UsageBrowser } from './UsageBrowser';

export function MetaScreen({ lookup }: { lookup: DexLookup }) {
  const usage = useUsage();
  const { metaSegment: segment, setMetaSegment } = useUI();
  const { gameMode } = useSettings();
  const tournaments = useTournaments();
  // Speed and Threats also see new-regulation mons the old ladder can't know
  // (doubles only, like the events they come from).
  const pool = useMemo(
    () =>
      usage && gameMode === 'Doubles' ? withTournamentMons(usage, tournaments, lookup) : usage,
    [usage, tournaments, lookup, gameMode],
  );

  if (usage === undefined || pool === undefined || tournaments === undefined) {
    return <p className="mt-16 text-center text-sm text-ink-500">Loading usage data…</p>;
  }
  if (usage === null || pool === null) {
    return (
      <EmptyState
        icon="meta"
        title="No usage data"
        hint="No ladder stats bundle found for this regulation. Run `npm run data:usage` once Smogon publishes Champions stats."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {gameMode === 'Singles' && (
        <p className="flex items-center gap-2 border border-info/40 bg-info/10 px-2.5 py-1.5 text-xs text-info">
          <Icon name="alert" size={14} className="shrink-0" />
          {isSinglesData(usage)
            ? 'Singles mode: usage below is the SINGLES ranked ladder. Tournament teams remain doubles events.'
            : 'Singles mode: no singles ladder bundle for this regulation — showing doubles usage.'}
        </p>
      )}
      {usage.staleRegulation && (
        <p className="flex items-center gap-2 border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs text-warn">
          <Icon name="alert" size={14} className="shrink-0" />
          New regulation — no ladder stats published for it yet. Showing Reg{' '}
          {usage.staleRegulation.toUpperCase()} usage ({usage.data.month}) until Smogon posts the
          first month.
          {pool !== usage &&
            ` Speed and Threats also include ${pool.mons.length - usage.mons.length} new mons from tournament teams.`}
        </p>
      )}
      {usage.data.synthetic && (
        <p className="flex items-center gap-2 border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs text-warn">
          <Icon name="alert" size={14} className="shrink-0" />
          Sample data — real Smogon ladder stats haven't been wired up yet. Numbers are
          illustrative only.
        </p>
      )}

      <div className="flex items-center gap-1.5">
        <Segmented<MetaSegment>
          size="md"
          value={segment}
          options={[
            { value: 'usage', label: 'Usage' },
            { value: 'speed', label: 'Speed' },
            { value: 'threats', label: 'Threats' },
            { value: 'tourney', label: 'Tourney' },
          ]}
          onChange={setMetaSegment}
        />
        {segment !== 'tourney' && (
          <span className="label-caps ml-auto self-center whitespace-nowrap">
            {usage.data.month}
            {usage.data.totalBattles > 0 && (
              <span className="hidden lg:inline">
                {` · ${usage.data.totalBattles.toLocaleString()} battles`}
              </span>
            )}
          </span>
        )}
      </div>

      {segment === 'usage' && <UsageBrowser usage={usage} lookup={lookup} />}
      {segment === 'speed' && <SpeedTiers usage={pool} lookup={lookup} />}
      {segment === 'threats' && <ThreatAudit usage={pool} ladder={usage} lookup={lookup} />}
      {segment === 'tourney' && <TournamentTeams lookup={lookup} usage={usage} />}
    </div>
  );
}
