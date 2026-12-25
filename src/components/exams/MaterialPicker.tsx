import { ChevronDown } from 'lucide-react';
import type { Deck } from '../../cards/card-types';
import { topicKey } from '../../decks/deck-index';
import type { Selection } from '../../review/session';
import { DeckBadge } from '../DeckBadge';

/** Whole decks, or individual topics inside them. */
export function MaterialPicker({
  decks,
  selection,
  toggle,
}: {
  decks: Deck[];
  selection: Selection;
  toggle: (key: 'decks' | 'topics', value: string) => void;
}) {
  return (
    <>
      {decks.map((deck) => (
        <div key={deck.name} className="qard-exam-material">
          <label className="qard-exam-material-main">
            <input
              type="checkbox"
              aria-label={`Include ${deck.name}`}
              checked={selection.decks.includes(deck.name)}
              onChange={() => toggle('decks', deck.name)}
            />
            <DeckBadge name={deck.name} />
            <span>
              <strong>{deck.name}</strong>
              <small>
                {deck.cards.length} cards · {deck.topics.length}{' '}
                {deck.topics.length === 1 ? 'topic' : 'topics'}
              </small>
            </span>
          </label>
          <details className="qard-exam-topic-picker">
            <summary>
              Choose individual topics
              <ChevronDown size={14} />
            </summary>
            <div className="qard-exam-topics">
              {deck.topics.map((topic) => (
                <label key={topic.name}>
                  <input
                    type="checkbox"
                    checked={
                      selection.decks.includes(deck.name) ||
                      selection.topics.includes(topicKey(deck.name, topic.name))
                    }
                    disabled={selection.decks.includes(deck.name)}
                    onChange={() => toggle('topics', topicKey(deck.name, topic.name))}
                  />
                  <span>{topic.name}</span>
                </label>
              ))}
            </div>
          </details>
        </div>
      ))}
    </>
  );
}
