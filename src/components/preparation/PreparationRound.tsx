import { useState, useSyncExternalStore } from 'react';
import { nextRound, type Preparation } from '../../preparation/preparation';
import { savedRound, type PreparationRef } from '../../review/saved-session';
import type { QardServices } from '../../views/services';
import { GroupLevel } from './GroupLevel';

/** After a round: the group's level and the next step, the same group or the one after it. */
export function PreparationRound({
  services,
  session,
  busy,
  practise,
}: {
  services: QardServices;
  session: PreparationRef;
  busy: boolean;
  practise: (preparation: Preparation, groupId: string) => Promise<void>;
}) {
  const saved = useSyncExternalStore(services.reviews.subscribe, services.reviews.getSnapshot);
  const index = useSyncExternalStore(services.index.subscribe, services.index.getSnapshot);
  const [starting, setStarting] = useState(false),
    [error, setError] = useState('');
  const preparation = saved.preparations.find((item) => item.id === session.id);
  if (!preparation) {
    return null;
  }
  const { finished, next } = nextRound(
    preparation,
    session.group,
    index.cards,
    saved.states,
    saved.history,
  );
  if (!finished) {
    return null;
  }
  const same = next?.group.id === finished.group.id;
  const unfinished = !!next && !!savedRound(saved.sessions, preparation.id, next.group.id);
  async function go() {
    setStarting(true);
    setError('');
    try {
      await practise(preparation!, next!.group.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }
  return (
    <section className="qard-preparation-round" aria-label="Preparation progress">
      <GroupLevel progress={finished} target={preparation.target} />
      <p className="qard-muted" role="status">
        {finished.reached
          ? next
            ? `${finished.group.name} reached its target. ${next.group.name} is next.`
            : `${finished.group.name} reached its target.`
          : next
            ? `${finished.queue.length} ${finished.queue.length === 1 ? 'card' : 'cards'} still below the target.`
            : 'The remaining cards return tomorrow.'}
      </p>
      {next && (
        <button
          className="qard-primary"
          disabled={busy || starting || index.loading}
          onClick={() => void go()}
        >
          {starting
            ? 'Preparing…'
            : unfinished
              ? `Resume ${next.group.name}`
              : same
                ? 'Practise again'
                : `Start ${next.group.name}`}
        </button>
      )}
      {error && (
        <p className="qard-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
