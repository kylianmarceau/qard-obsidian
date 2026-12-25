import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ListChecks, Plus } from 'lucide-react';
import {
  preparationProgress,
  type GroupProgress,
  type Preparation,
} from '../../preparation/preparation';
import { savedRound } from '../../review/saved-session';
import type { QardServices } from '../../views/services';
import { LibraryHeader } from '../library/LibraryHeader';
import { GroupLevel } from './GroupLevel';
import { PreparationEditor } from './PreparationEditor';
import { PreparationProjection } from './PreparationProjection';

function remaining(progress: GroupProgress): string {
  if (!progress.total) {
    return 'No current cards match this group.';
  }
  return (
    [
      progress.unrated && `${progress.unrated} not rated yet`,
      progress.repeat && `${progress.repeat} to repeat`,
      progress.waiting && `${progress.waiting} back tomorrow`,
    ]
      .filter(Boolean)
      .join(' · ') || 'Every card is at the target'
  );
}
export function PreparationView({
  services,
  practise,
  ...navigation
}: {
  services: QardServices;
  practise: (preparation: Preparation, groupId: string) => Promise<void>;
  decks: () => void;
  tests?: () => void;
  learn?: () => void;
  plans: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [editing, setEditing] = useState<Preparation | 'new'>();
  const saved = useSyncExternalStore(services.reviews.subscribe, services.reviews.getSnapshot);
  const index = useSyncExternalStore(services.index.subscribe, services.index.getSnapshot);
  const [busy, setBusy] = useState(false),
    [expanded, setExpanded] = useState<string[]>([]),
    [deleting, setDeleting] = useState(''),
    [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (editing) {
    return (
      <PreparationEditor
        services={services}
        preparation={editing === 'new' ? undefined : editing}
        done={() => setEditing(undefined)}
      />
    );
  }
  return (
    <div className="qard-exam-workspace">
      <LibraryHeader
        active="preparation"
        {...navigation}
        preparation={() => setEditing(undefined)}
        title="Preparation"
      >
        <button className="qard-primary" onClick={() => setEditing('new')}>
          <Plus size={16} />
          New preparation
        </button>
      </LibraryHeader>
      {index.loading && (
        <p className="qard-muted" role="status">
          Loading study material…
        </p>
      )}
      {!saved.preparations.length && (
        <div className="qard-plans-empty">
          <ListChecks size={32} />
          <h2>No preparations</h2>
          <p>Split your material into groups and repeat each one until you know it well enough.</p>
        </div>
      )}
      {error && (
        <p className="qard-error" role="alert">
          {error}
        </p>
      )}
      <div className="qard-exam-plan-list">
        {saved.preparations.map((preparation) => {
          const progress = preparationProgress(
            preparation,
            index.cards,
            saved.states,
            saved.history,
            now,
          );
          const open = expanded.includes(preparation.id) || preparation.groups.length === 1;
          const shown = progress.groups.filter((item) => open || item === progress.current);
          const title = (
            <div>
              <h2>{preparation.name}</h2>
              <p className="qard-muted">
                {progress.reached} of {preparation.groups.length} groups at {preparation.target}%
              </p>
            </div>
          );
          return (
            <section
              className="qard-exam-plan qard-preparation"
              key={preparation.id}
              aria-label={preparation.name}
            >
              {!index.loading && progress.groups.some((item) => item.total) ? (
                <PreparationProjection
                  preparation={preparation}
                  cards={index.cards}
                  data={saved}
                  now={now}
                >
                  {title}
                </PreparationProjection>
              ) : (
                <header>{title}</header>
              )}
              {shown.length > 0 && (
                <ol>
                  {shown.map((item) => {
                    const session = savedRound(saved.sessions, preparation.id, item.group.id),
                      current = progress.current === item;
                    return (
                      <li key={item.group.id} aria-current={current ? 'step' : undefined}>
                        <GroupLevel progress={item} target={preparation.target} />
                        <div>
                          <span className="qard-muted">{remaining(item)}</span>
                          <button
                            className={current ? 'qard-primary' : undefined}
                            aria-label={`${session ? 'Resume' : 'Practise'} ${item.group.name}`}
                            disabled={busy || index.loading || (!session && !item.queue.length)}
                            onClick={() => void run(() => practise(preparation, item.group.id))}
                          >
                            {session ? 'Resume' : 'Practise'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              {preparation.groups.length > 1 && (
                <button
                  className="qard-exam-details-toggle"
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((old) =>
                      open ? old.filter((id) => id !== preparation.id) : [...old, preparation.id],
                    )
                  }
                >
                  {open
                    ? 'Show current group only'
                    : `Show all ${preparation.groups.length} groups`}
                  <ChevronDown size={14} />
                </button>
              )}
              {deleting === preparation.id ? (
                <div className="qard-confirm">
                  <p>Delete this preparation? Cards, reviews and saved sessions stay saved.</p>
                  <div className="qard-actions">
                    <button
                      className="qard-danger"
                      disabled={busy}
                      onClick={() =>
                        void run(() => services.reviews.deletePreparation(preparation.id))
                      }
                    >
                      Delete preparation
                    </button>
                    <button onClick={() => setDeleting('')}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="qard-actions">
                  <button disabled={busy} onClick={() => setEditing(preparation)}>
                    Edit
                  </button>
                  <button
                    className="qard-danger"
                    disabled={busy}
                    onClick={() => setDeleting(preparation.id)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
