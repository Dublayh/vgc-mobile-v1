import { useLiveQuery } from 'dexie-react-hooks';
import { useUI } from '../../app/store';
import { useDesktop } from '../../app/ui/useDesktop';
import type { DexLookup } from '../../data/dex';
import { db } from '../../storage/db';
import { SetEditor } from './SetEditor';
import { SharePreview } from './SharePreview';
import { TeamEditor } from './TeamEditor';
import { TeamList } from './TeamList';

export function TeamsScreen({ lookup }: { lookup: DexLookup }) {
  const { teamId, slot, shareBlob } = useUI();
  const desktop = useDesktop();
  const team = useLiveQuery(() => (teamId ? db.teams.get(teamId) : undefined), [teamId]);

  if (shareBlob) {
    return (
      <div className="mx-auto max-w-xl">
        <SharePreview blob={shareBlob} lookup={lookup} />
      </div>
    );
  }
  if (!teamId) {
    return (
      <div className="mx-auto max-w-xl">
        <TeamList lookup={lookup} />
      </div>
    );
  }
  if (!team) return null; // loading, or deleted from under us
  // Desktop keeps the team in view and opens the slot beside it.
  if (desktop) return <TeamEditor team={team} lookup={lookup} slot={slot} />;
  if (slot !== null) return <SetEditor team={team} slot={slot} lookup={lookup} />;
  return <TeamEditor team={team} lookup={lookup} />;
}
