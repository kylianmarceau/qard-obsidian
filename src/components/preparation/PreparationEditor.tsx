import { useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_TARGET,
  RATING_POINTS,
  type Preparation,
  type PreparationGroup,
} from '../../preparation/preparation';
import { selectCards, toggleSelection } from '../../review/session';
import type { QardServices } from '../../views/services';
import { localDay, validDay } from '../../exams/exam-plan';
import { MaterialPicker } from '../exams/MaterialPicker';

const newGroup = (): PreparationGroup => ({
  id: crypto.randomUUID(),
  name: '',
  selection: { decks: [], topics: [], cards: [] },
});
export function PreparationEditor({
  services,
  preparation,
  done,
}: {
  services: QardServices;
  preparation?: Preparation;
  done: () => void;
}) {
  const index = useSyncExternalStore(services.index.subscribe, services.index.getSnapshot);
  const saved = useSyncExternalStore(services.reviews.subscribe, services.reviews.getSnapshot);
  const [name, setName] = useState(preparation?.name ?? ''),
    [target, setTarget] = useState(String(preparation?.target ?? DEFAULT_TARGET)),
    [date, setDate] = useState(preparation?.date ?? ''),
    [groups, setGroups] = useState(() => preparation?.groups ?? [newGroup()]),
    [open, setOpen] = useState(() => (preparation ? '' : groups[0]!.id));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const change = (id: string, next: (group: PreparationGroup) => PreparationGroup) => {
    setGroups((old) => old.map((group) => (group.id === id ? next(group) : group)));
    setError('');
  };
  const move = (from: number, to: number) =>
    setGroups((old) => {
      const next = [...old];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  const add = () => {
    const group = newGroup();
    setGroups((old) => [...old, group]);
    setOpen(group.id);
  };
  const cardCount = (group: PreparationGroup) =>
    selectCards(index.cards, saved.states, {
      selection: group.selection,
      mode: 'all',
      order: 'note',
      includePaused: true,
    }).length;
  function problem(): string {
    if (!name.trim()) {
      return 'Enter a preparation name.';
    }
    if (!Number.isInteger(Number(target)) || Number(target) < 1 || Number(target) > 100) {
      return 'Enter a target from 1 to 100.';
    }
    if (date !== (preparation?.date ?? '') && date && (!validDay(date) || date < localDay())) {
      return 'Choose a target date today or later, or leave it empty.';
    }
    for (const [i, group] of groups.entries()) {
      const label = group.name.trim() || `group ${i + 1}`;
      if (!group.name.trim()) {
        setOpen(group.id);
        return `Enter a name for ${label}.`;
      }
      const { decks, topics, cards } = group.selection;
      if (!decks.length && !topics.length && !cards.length) {
        setOpen(group.id);
        return `Choose at least one deck or topic for ${label}.`;
      }
    }
    return '';
  }
  async function submit() {
    const issue = problem();
    setError(issue);
    if (issue) {
      return;
    }
    setBusy(true);
    try {
      await services.reviews.savePreparation({
        id: preparation?.id ?? crypto.randomUUID(),
        name,
        target: Number(target),
        groups,
        ...(date ? { date } : {}),
        createdAt: preparation?.createdAt ?? Date.now(),
      });
      done();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="qard-exam-workspace">
      <div className="qard-heading">
        <h1>{preparation ? 'Edit preparation' : 'New preparation'}</h1>
        <button disabled={busy} onClick={done}>
          Cancel
        </button>
      </div>
      <form
        className="qard-exam-editor qard-preparation-editor"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={busy}>
          <div className="qard-exam-fields">
            <label className="qard-exam-name">
              Name
              <input
                autoFocus
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError('');
                }}
                placeholder="Biology interview"
              />
            </label>
            <label className="qard-exam-name">
              Target level (%)
              <input
                type="number"
                min="1"
                max="100"
                step="1"
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  setError('');
                }}
              />
            </label>
            <label className="qard-exam-name">
              Target date (optional)
              <input
                type="date"
                min={localDay()}
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setError('');
                }}
              />
            </label>
          </div>
          <p className="qard-muted">
            Your latest rating sets what each card adds: Again {RATING_POINTS[1]}%, Hard{' '}
            {RATING_POINTS[2]}%, Good {RATING_POINTS[3]}%, Easy {RATING_POINTS[4]}%. A group’s level
            is the average of its cards.
          </p>
          <div className="qard-label">Groups, in study order</div>
          <ol className="qard-preparation-groups">
            {groups.map((group, i) => {
              const label = group.name.trim() || `Group ${i + 1}`,
                expanded = open === group.id;
              return (
                <li key={group.id}>
                  <div className="qard-preparation-group">
                    <input
                      aria-label={`Name of group ${i + 1}`}
                      value={group.name}
                      placeholder={`Group ${i + 1}`}
                      onChange={(event) => {
                        const value = event.target.value;
                        change(group.id, (old) => ({ ...old, name: value }));
                      }}
                    />
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`Material for ${label}`}
                      onClick={() => setOpen(expanded ? '' : group.id)}
                    >
                      {cardCount(group)} cards
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${label} up`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${label} down`}
                      disabled={i === groups.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${label}`}
                      disabled={groups.length === 1}
                      onClick={() => setGroups((old) => old.filter((item) => item.id !== group.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {expanded && (
                    <div className="qard-exam-materials">
                      {index.loading && (
                        <p className="qard-muted" role="status">
                          Loading decks…
                        </p>
                      )}
                      <MaterialPicker
                        decks={index.decks}
                        selection={group.selection}
                        toggle={(key, value) =>
                          change(group.id, (old) => ({
                            ...old,
                            selection: toggleSelection(old.selection, key, value),
                          }))
                        }
                      />
                      {!index.loading && !index.decks.length && (
                        <p className="qard-muted">Create some cards first.</p>
                      )}
                      {group.selection.cards.length > 0 && (
                        <p className="qard-muted">
                          {group.selection.cards.length} individually selected cards kept in this
                          group.
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <button type="button" onClick={add}>
            <Plus size={15} />
            Add group
          </button>
          {error && (
            <p className="qard-error" role="alert">
              {error}
            </p>
          )}
          <div className="qard-exam-editor-footer">
            <button className="qard-primary" type="submit" disabled={index.loading}>
              {busy ? 'Saving…' : 'Save preparation'}
            </button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
