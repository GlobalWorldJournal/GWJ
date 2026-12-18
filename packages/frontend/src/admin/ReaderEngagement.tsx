import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ENGAGEMENT_EVENTS,
  ENGAGEMENT_SOURCES,
  SUPPORTED_LANGUAGES,
  LANGUAGE_NAMES,
  type EngagementEvent,
  type EngagementRow,
  type EngagementSource,
} from '@gwj/shared-types';
import { getEngagementReport } from '../lib/api';

const SOURCES: Record<EngagementSource, string> = {
  instagram: 'Instagram',
  threads: 'Threads',
  telegram: 'Telegram',
  newsletter: 'Newsletter',
  search: 'Search',
  other: 'Direct / other',
};
const EVENTS: Record<EngagementEvent, string> = {
  open: 'Opens',
  read: 'Active reads',
  next: 'Next stories',
  signup: 'Signup requests',
};
const PERIODS = [1, 7, 28];
const DEFAULT_DAYS = 7;
const countFormat = new Intl.NumberFormat('en');
const selectClass =
  'border border-rule bg-paper px-2 py-1.5 text-xs text-ink focus-visible:outline-2 focus-visible:outline-accent';

type Counts = Record<EngagementEvent, number>;
function counts(): Counts {
  return { open: 0, read: 0, next: 0, signup: 0 };
}

function summarize(data: EngagementRow[], edition: string, breakdown: string) {
  const totals = counts();
  const groups = new Map<string, Counts>();
  for (const { event, source, count, language, date } of data) {
    if (edition && language !== edition) continue;
    if (breakdown !== 'sources' && breakdown !== 'days' && source !== breakdown) continue;
    const group = breakdown === 'sources' ? SOURCES[source] : date;
    totals[event] += count;
    const entry = groups.get(group) ?? counts();
    entry[event] += count;
    groups.set(group, entry);
  }
  const ranked = Array.from(groups).sort(([a, x], [b, y]) =>
    breakdown === 'sources'
      ? y.read - x.read || y.open - x.open || a.localeCompare(b)
      : b.localeCompare(a),
  );
  return { totals, ranked };
}

function Breakdown({
  rows,
  edition,
  breakdown,
}: {
  rows: EngagementRow[];
  edition: string;
  breakdown: string;
}) {
  const { totals, ranked } = summarize(rows, edition, breakdown);
  const daily = breakdown !== 'sources';
  if (!ranked.length) {
    return (
      <p className="py-3 text-sm text-ink-soft" role="status">
        No activity recorded for this selection yet.
      </p>
    );
  }

  return (
    <>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-right text-sm tabular-nums text-ink">
          <caption className="sr-only">
            {daily
              ? 'Daily article activity, most recent first'
              : 'Article activity by source, ranked by active reads'}
          </caption>
          <thead className="sticky top-0 bg-paper text-xs text-ink-soft">
            <tr className="border-b border-ink">
              <th scope="col" className="py-2 pr-2 text-left">
                {daily ? 'Day (UTC)' : 'Source'}
              </th>
              {ENGAGEMENT_EVENTS.map((event) => (
                <th key={event} scope="col" className="py-2 pl-3">
                  {EVENTS[event]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {ranked.map(([label, values]) => (
              <tr key={label}>
                <th scope="row" className="w-1/4 py-2 pr-2 text-left font-medium whitespace-nowrap">
                  {daily ? <time dateTime={label}>{label}</time> : label}
                </th>
                {ENGAGEMENT_EVENTS.map((event) => (
                  <td key={event} className="py-2 pl-3">
                    {event === 'read' ? (
                      <div className="flex items-center justify-end gap-2 font-semibold">
                        <span
                          className="hidden h-1.5 w-20 bg-rule-soft sm:block"
                          aria-hidden="true"
                        >
                          <span
                            className="block h-full bg-accent"
                            style={{ width: `${(values.read / Math.max(totals.read, 1)) * 100}%` }}
                          />
                        </span>
                        <span className="min-w-12">{countFormat.format(values.read)}</span>
                      </div>
                    ) : (
                      countFormat.format(values[event])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 border-t border-ink bg-paper font-bold">
            <tr>
              <th scope="row" className="py-2 pr-2 text-left">
                Total
              </th>
              {ENGAGEMENT_EVENTS.map((event) => (
                <td key={event} className="py-2 pl-3">
                  {countFormat.format(totals[event])}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-1 max-w-prose text-xs leading-relaxed text-ink-soft">
        Counts reflect activity in this period, including today in UTC. An active read requires 30
        seconds with the text in focus and reaching halfway. Bars show the share of active reads.
        {daily ? ' Only days with recorded activity are shown. Today is incomplete.' : ''} Next
        stories count onward reading in the same tab. Signup requests still require email
        confirmation.
      </p>
    </>
  );
}

function AudienceReport({ token }: { token: string }) {
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [edition, setEdition] = useState('');
  const [breakdown, setBreakdown] = useState('sources');
  const report = useQuery({
    queryKey: ['admin', 'engagement', days],
    queryFn: ({ signal }) => getEngagementReport(token, days, signal),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

  return (
    <div className="pb-4 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Reporting period"
          className={selectClass}
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        >
          {PERIODS.map((n) => (
            <option key={n} value={n}>
              {n === 1 ? 'Today (UTC)' : `Last ${n} days`}
            </option>
          ))}
        </select>
        <select
          aria-label="Report edition"
          className={selectClass}
          value={edition}
          onChange={(event) => setEdition(event.target.value)}
        >
          <option value="">All editions</option>
          {SUPPORTED_LANGUAGES.map((language) => (
            <option key={language} value={language}>
              {LANGUAGE_NAMES[language]}
            </option>
          ))}
        </select>
        <select
          aria-label="Activity breakdown"
          className={selectClass}
          value={breakdown}
          onChange={(event) => setBreakdown(event.target.value)}
        >
          <option value="sources">By source</option>
          <option value="days">Daily · All sources</option>
          {ENGAGEMENT_SOURCES.map((source) => (
            <option key={source} value={source}>
              Daily · {SOURCES[source]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ml-auto py-2 text-xs font-semibold text-ink underline underline-offset-4 hover:text-accent disabled:opacity-50"
          onClick={() => void report.refetch()}
          disabled={report.isFetching}
        >
          Refresh report
        </button>
      </div>
      {report.isError ? (
        <p className="py-3 text-sm text-accent" role="alert">
          Could not load reader activity. Refresh the report to try again.
        </p>
      ) : report.isPending ? (
        <p className="py-3 text-sm text-ink-soft" role="status">
          Loading activity…
        </p>
      ) : (
        <Breakdown rows={report.data.data} edition={edition} breakdown={breakdown} />
      )}
    </div>
  );
}

/** Keep dashboard visits cheap. Fetch only when an administrator opens the report. */
export function ReaderEngagement({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="mb-3 border-b border-rule font-label" aria-label="Reader activity">
      <h2>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm font-semibold text-ink hover:text-accent"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          Reader engagement
          <span aria-hidden="true" className="text-lg leading-none">
            {open ? '−' : '+'}
          </span>
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open ? <AudienceReport token={token} /> : null}
      </div>
    </section>
  );
}
