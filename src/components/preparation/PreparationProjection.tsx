import { useMemo, useState, type ReactNode } from 'react';
import type { QardCard } from '../../cards/card-types';
import { dayDistance } from '../../exams/exam-calendar';
import { localDay } from '../../exams/exam-plan';
import type { Preparation } from '../../preparation/preparation';
import {
  addDays,
  PACE_DAYS,
  projectPreparation,
  type Projection,
} from '../../preparation/projection';
import type { PluginData } from '../../review/review-store';

/** Rounded down, so it never shows 100% early; small values keep a decimal to show early progress. */
const percent = (value: number) => {
  const scale = value < 0.1 ? 10 : 1;
  return `${Math.floor(value * 100 * scale + 1e-9) / scale}%`;
};
const rate = (value: number) => `${(value * 100).toFixed(value < 0.095 ? 1 : 0)}%`;
const dayCount = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

function outlook(p: Projection, today: string, date?: string): string {
  const name = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    });
  if (p.value >= 1) {
    return 'Every group is at the target.';
  }
  if (!p.started) {
    return 'Rate some cards to see your projected progress.';
  }
  const finish = p.finish ? `finish around ${name(p.finish)}` : 'need more than a year to finish';
  if (p.pace <= 0) {
    return `No progress in the last ${dayCount(Math.min(PACE_DAYS, p.days.length))}, so there is no projection.`;
  }
  if (!date) {
    return `At your recent pace of ${rate(p.pace)} a day, you ${finish}.`;
  }
  if (p.overdue) {
    return `The target date has passed. At your recent pace, you ${finish}.`;
  }
  if (p.finish && p.finish <= date) {
    const early = dayDistance(p.finish, date);
    return `On track: at your recent pace, you finish around ${name(p.finish)}${early ? `, ${dayCount(early)} early` : ''}.`;
  }
  return `Behind: at your recent pace, you reach ${percent(p.projected!)} by ${name(date)} and ${finish}.${
    p.needed
      ? ` Finishing on time takes ${rate(p.needed)} a day, and you gain ${rate(p.pace)}.`
      : ''
  }`;
}

/** Progress so far and, from the recent pace, where it leads by the target date. */
export function PreparationProjection({
  preparation,
  cards,
  data,
  now,
  children,
}: {
  preparation: Preparation;
  cards: QardCard[];
  data: Pick<PluginData, 'states' | 'history'>;
  now: number;
  /** The preparation's title, shown in the same row as the numbers. */
  children: ReactNode;
}) {
  const p = useMemo(
    () => projectPreparation(preparation, cards, data.states, data.history, now),
    [preparation, cards, data.states, data.history, now],
  );
  const today = localDay(now),
    { date } = preparation;
  const first = p.days[0]!.day,
    last = p.days[p.days.length - 1]!.day;
  // Each day ends one step after it starts, so the first day already has a line.
  const goal = date && date > last ? date : !date && p.pace > 0 ? p.finish : undefined;
  const span = dayDistance(first, goal ?? last) + 1,
    toGoal = span - p.days.length;
  const x = (day: string) => ((dayDistance(first, day) + 1) / span) * 100,
    y = (value: number) => 100 - value * 100;
  const text = outlook(p, today, date);
  const [hovered, setHovered] = useState<number>();
  // The chart may have changed since the pointer last moved.
  // Without a projection there is nothing to read after the last studied day.
  const lastIndex = (p.pace > 0 ? span : p.days.length) - 1;
  const index = hovered === undefined ? undefined : Math.min(hovered, lastIndex);
  const point =
    index === undefined
      ? undefined
      : {
          day: addDays(first, index),
          projected: index >= p.days.length,
          value: p.days[index]?.value ?? p.expected(index - p.days.length + 1),
        };
  const label = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <section className="qard-projection" aria-label="Progress and projection">
      <header>
        {children}
        <div className="qard-projection-stats">
          <div>
            <strong>{percent(p.value)}</strong>
            <span>of the way to the target</span>
          </div>
          {date && !p.overdue && p.pace > 0 && p.value < 1 && (
            <div>
              <strong>{percent(p.projected!)}</strong>
              <span>projected by {label(date)}</span>
            </div>
          )}
          {date && (
            <div>
              <strong>{p.overdue ? 'Passed' : dayCount(dayDistance(today, date))}</strong>
              <span>{p.overdue ? `target date ${label(date)}` : `until ${label(date)}`}</span>
            </div>
          )}
        </div>
      </header>
      {p.started && (
        <div className="qard-projection-chart" role="img" aria-label={text}>
          <span className="qard-projection-top">Target</span>
          <div
            className="qard-projection-plot"
            onMouseMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const step = Math.round(((event.clientX - box.left) / box.width) * span) - 1;
              setHovered(Math.min(span - 1, Math.max(0, step)));
            }}
            onMouseLeave={() => setHovered(undefined)}
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <path className="qard-projection-axis" d="M 0 0 H 100 M 0 100 H 100" />
              <path
                className="qard-projection-line"
                d={`M 0 100 ${p.days.map((d) => `L ${x(d.day)} ${y(d.value)}`).join(' ')}`}
              />
              {goal && p.pace > 0 && (
                <path
                  className="qard-projection-line is-projected"
                  d={
                    p.left < toGoal
                      ? `M ${x(last)} ${y(p.value)} L ${x(last) + (p.left / span) * 100} 0 H ${x(goal)}`
                      : `M ${x(last)} ${y(p.value)} L ${x(goal)} ${y(p.expected(toGoal))}`
                  }
                />
              )}
            </svg>
            <span
              className="qard-projection-point"
              style={{ left: `${x(last)}%`, top: `${y(p.value)}%` }}
            />
            {point && (
              <>
                <span className="qard-projection-cursor" style={{ left: `${x(point.day)}%` }} />
                <span
                  className="qard-projection-point"
                  style={{ left: `${x(point.day)}%`, top: `${y(point.value)}%` }}
                />
                <div
                  className="qard-projection-tip"
                  style={{ left: `${x(point.day)}%`, transform: `translateX(-${x(point.day)}%)` }}
                >
                  <strong>{percent(point.value)}</strong>
                  <span>
                    {label(point.day)}
                    {point.projected && ' · projected'}
                  </span>
                </div>
              </>
            )}
          </div>
          <div className="qard-projection-dates">
            <span>{label(first)}</span>
            {goal && <span>{label(goal)}</span>}
          </div>
        </div>
      )}
      <p>{text}</p>
    </section>
  );
}
