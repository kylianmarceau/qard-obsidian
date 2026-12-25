import { Check } from 'lucide-react';
import type { GroupProgress } from '../../preparation/preparation';

export function GroupLevel({ progress, target }: { progress: GroupProgress; target: number }) {
  const { group, level, reached, total } = progress;
  return (
    <div className={'qard-group-level' + (reached ? ' is-reached' : '')}>
      <div>
        <strong>{group.name}</strong>
        <span>
          {reached && <Check size={13} aria-hidden="true" />}
          {total ? `${level}% · target ${target}%` : 'No cards'}
        </span>
      </div>
      <div className="qard-group-bar">
        <progress max={100} value={level} aria-label={`${group.name} level`} />
        <span style={{ insetInlineStart: `${target}%` }} aria-hidden="true" />
      </div>
    </div>
  );
}
