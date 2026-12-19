import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { metaProfilesFor, SOCIAL_DELIVERY_LIMIT, type SocialDelivery } from '@gwj/shared-types';
import { getSocialDeliveries } from '../lib/api';
import { TelegramDigest } from './TelegramDigest';

const FORMATS: Record<SocialDelivery['channel'], string> = {
  instagram: 'Instagram feed',
  'instagram-story': 'Instagram Stories',
  threads: 'Threads',
};

const STATES: Record<SocialDelivery['status'], string> = {
  confirmed: 'Confirmed',
  pending: 'Pending',
  retrying: 'Retrying',
  review: 'Needs review',
  skipped: 'Skipped',
  withdrawn: 'Withdrawn',
};

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const DAY_MS = 24 * 60 * 60 * 1000;
const selectClass = 'max-w-full border border-rule bg-paper px-2 py-1.5 text-xs text-ink';

function Delivery({ row, asOf }: { row: SocialDelivery; asOf: number }) {
  const { title, path, channel, language, status, confirmedAt, nextAttemptAt, createdAt } = row;
  const confirmed = status === 'confirmed' && confirmedAt;
  const retry = status === 'retrying' && nextAttemptAt;
  const scheduled = status === 'pending' && nextAttemptAt;
  const time = confirmed || retry || scheduled || createdAt;
  const pastDay =
    confirmed && channel === 'instagram-story' && asOf - Date.parse(confirmed) >= DAY_MS;
  const profile = metaProfilesFor(language);
  const showStories = confirmed && channel === 'instagram-story' && !pastDay;
  return (
    <li className="grid grid-cols-2 items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)_13rem]">
      <div className="text-xs">
        <p className="font-semibold text-ink">{FORMATS[channel]}</p>
        {showStories ? (
          <a
            href={new URL(`/stories/${profile.username}/`, profile.instagram).href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block py-1 underline underline-offset-4 hover:text-accent"
          >
            View @{profile.username} Stories
          </a>
        ) : (
          <p>@{profile.username}</p>
        )}
      </div>
      <div className="col-span-2 row-start-2 text-pretty font-body text-sm break-words sm:col-span-1 sm:col-start-2 sm:row-start-1">
        {path && title ? (
          <a
            href={path}
            className="text-ink hover:text-accent hover:underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            {title}
          </a>
        ) : (
          title || 'Article unavailable'
        )}
      </div>
      <div className="text-right text-xs tabular-nums">
        <p
          className={
            status === 'review' || status === 'retrying'
              ? 'font-bold text-accent'
              : 'font-semibold text-ink'
          }
        >
          {STATES[status]}
          {pastDay ? ' · Over 24h ago' : null}
        </p>
        <p>
          {confirmed ? 'Sent' : retry ? 'Retry due' : scheduled ? 'Due' : 'Queued'}{' '}
          <time dateTime={time}>{dateFormat.format(new Date(time))}</time>
        </p>
      </div>
    </li>
  );
}

/** Only mounted when opened by a newsroom admin. Filters use the same snapshot. */
export function DeliveryHistory({ token }: { token: string }) {
  const [format, setFormat] = useState('');
  const [edition, setEdition] = useState('');
  const [period, setPeriod] = useState('recent');
  const history = useQuery({
    queryKey: ['admin', 'social-deliveries'],
    queryFn: ({ signal }) => getSocialDeliveries(token, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const matches = (row: Pick<SocialDelivery, 'channel' | 'language'>) =>
    (!format || row.channel === format) && (!edition || row.language === edition);
  const matching = history.data?.data.filter(matches) ?? [];
  const corrections = history.data?.corrections?.filter(matches) ?? [];
  const recent = matching.filter(
    (row) => history.dataUpdatedAt - Date.parse(row.confirmedAt ?? row.createdAt) < DAY_MS,
  );
  const rows = period === 'recent' ? recent : matching;
  const confirmed = rows.filter((r) => r.status === 'confirmed').length;
  const pending = rows.filter((r) => r.status === 'pending' || r.status === 'retrying').length;
  const review = rows.filter((r) => r.status === 'review').length;
  return (
    <section aria-label="Recent social deliveries" className="pt-2 font-label text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Delivery period"
          className={selectClass}
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          <option value="recent">Last 24 hours</option>
          <option value="all">Include older deliveries</option>
        </select>
        <select
          aria-label="Delivery format"
          className={selectClass}
          value={format}
          onChange={(e) => setFormat(e.target.value)}
        >
          <option value="">All formats</option>
          {Object.entries(FORMATS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Delivery edition"
          className={selectClass}
          value={edition}
          onChange={(e) => setEdition(e.target.value)}
        >
          <option value="">Both editions</option>
          <option value="en">English</option>
          <option value="es">Español</option>
        </select>
        <button
          type="button"
          disabled={history.isFetching}
          onClick={() => void history.refetch()}
          className="ml-auto py-2 font-semibold underline underline-offset-4 hover:text-accent disabled:opacity-50"
        >
          Refresh deliveries
        </button>
      </div>
      {!history.isError && corrections.length > 0 ? (
        <section className="my-3 border-t-2 border-accent pt-2" aria-label="Corrections to review">
          <h3 className="font-semibold text-accent">
            Check {corrections.length} social {corrections.length === 1 ? 'post' : 'posts'} after
            corrections
          </h3>
          <p className="mt-1 text-ink-soft">
            Up to {SOCIAL_DELIVERY_LIMIT} posts across all dates. Compare the latest note with the
            original post. Instagram and Threads require manual review.
          </p>
          <ul className="max-h-60 divide-y divide-rule overflow-y-auto pr-1">
            {corrections.map(({ channel, language, path, title, correction }) => {
              const profile = metaProfilesFor(language);
              return (
                <li key={`${channel}:${language}:${path}`} className="py-2">
                  <a
                    href={channel === 'threads' ? profile.threads : profile.instagram}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline underline-offset-2 hover:text-accent"
                  >
                    {FORMATS[channel]} · @{profile.username}
                  </a>
                  {' · '}
                  <time dateTime={correction.at}>
                    {dateFormat.format(new Date(correction.at))} UTC
                  </time>
                  <a
                    href={path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block font-body text-sm font-bold break-words hover:text-accent hover:underline"
                  >
                    {title}
                  </a>
                  <p className="font-body text-sm break-words">{correction.text}</p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {period === 'recent' && !history.isError && matching.length > recent.length ? (
        <button
          type="button"
          className="py-1 text-ink-soft underline underline-offset-4 hover:text-accent"
          onClick={() => setPeriod('all')}
        >
          Show {matching.length - recent.length} older deliveries
        </button>
      ) : null}
      {history.isError ? (
        <p className="py-2 text-accent" role="alert">
          Unable to load deliveries. Refresh to try again.
        </p>
      ) : history.isPending ? (
        <p className="py-2" role="status">
          Loading deliveries…
        </p>
      ) : rows.length === 0 ? (
        <p className="py-2" role="status">
          No recent deliveries match this selection.
        </p>
      ) : (
        <>
          <p className="py-2" role="status">
            {rows.length} shown · {confirmed} confirmed · {pending} pending · {review} for review
          </p>
          <ul className="max-h-80 divide-y divide-rule overflow-y-auto border-y border-rule pr-1">
            {rows.map((row, index) => (
              <Delivery
                key={`${row.channel}:${row.language}:${row.createdAt}:${row.path ?? index}`}
                row={row}
                asOf={history.dataUpdatedAt}
              />
            ))}
          </ul>
          <p className="mt-2 text-muted">
            Up to {SOCIAL_DELIVERY_LIMIT} recent deliveries across both editions. Times in UTC.
            Stories normally expire 24 hours after publication.
          </p>
        </>
      )}
      <TelegramDigest />
    </section>
  );
}
