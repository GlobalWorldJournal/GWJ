import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { EngagementSource } from '@gwj/shared-types';
import { reportEngagement } from './api';
import { stripLocale } from './locale';

const ACTIVE_MS = 30_000;
const READING_DEPTH = 0.5;

/** Only a fixed category leaves this page. Never transmit referring URLs or search terms. */
export function incomingSource(search: string, referrer: string): EngagementSource {
  const tag = new URLSearchParams(search).get('utm_source')?.toLowerCase();
  if (tag === 'instagram' || tag === 'threads' || tag === 'telegram' || tag === 'newsletter') {
    return tag;
  }
  if (!referrer) return 'other';
  let parsed: URL;
  try {
    parsed = new URL(referrer);
  } catch {
    return 'other';
  }
  const { origin, hostname, pathname } = parsed;
  if (origin === window.location.origin && stripLocale(pathname) === '/instagram')
    return 'instagram';
  const domain = (host: string) => hostname === host || hostname.endsWith(`.${host}`);
  if (domain('instagram.com')) return 'instagram';
  if (domain('threads.com') || domain('threads.net')) return 'threads';
  if (domain('t.me') || domain('telegram.org')) return 'telegram';
  if (
    /^(?:(?:www|news|search)\.)?google\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(hostname) ||
    domain('bing.com') ||
    domain('duckduckgo.com') ||
    domain('search.yahoo.com') ||
    domain('search.brave.com') ||
    domain('ecosia.org')
  )
    return 'search';
  return 'other';
}

interface Visit {
  id: string;
  source: EngagementSource;
  elapsed: number;
  read: boolean;
  next: boolean;
  signup: boolean;
}

// One set per document. No cookies, persisted session, device ID or article history sent.
const visits = new Map<string, Visit>();
let previous: Visit | undefined;

function openArticle(id: string, source: EngagementSource) {
  const known = visits.get(id);
  if (known) {
    previous = known;
    return known;
  }
  if (previous && !previous.next) {
    previous.next = true;
    reportEngagement(previous.id, { source: previous.source, event: 'next' });
  }
  const visit = { id, source, elapsed: 0, read: false, next: false, signup: false };
  visits.set(id, visit);
  previous = visit;
  reportEngagement(id, { source, event: 'open' });
  return visit;
}

function watchArticle(id: string, source: EngagementSource, body: HTMLElement) {
  let started: number | undefined;
  let timer: number | undefined;
  let visit: Visit | undefined;
  function pause() {
    window.clearTimeout(timer);
    if (visit && started !== undefined) visit.elapsed += performance.now() - started;
    started = undefined;
  }

  function check() {
    pause();
    if (document.visibilityState !== 'visible') return;
    visit ??= openArticle(id, source);
    if (visit.read) {
      stop();
      return;
    }
    if (!document.hasFocus()) return;
    const { top, bottom, height } = body.getBoundingClientRect();
    if (height <= 0 || bottom <= 0 || top >= window.innerHeight) return;
    const remaining = ACTIVE_MS - visit.elapsed;
    if (remaining > 0) {
      started = performance.now();
      timer = window.setTimeout(check, Math.ceil(remaining));
    } else if (top + height * READING_DEPTH <= window.innerHeight) {
      visit.read = true;
      reportEngagement(id, { source: visit.source, event: 'read' });
      stop();
    }
  }

  function stop() {
    pause();
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('blur', pause);
    window.removeEventListener('pagehide', pause);
    for (const name of resumeEvents) window.removeEventListener(name, check);
  }
  const resumeEvents = ['focus', 'pageshow', 'resize', 'scroll'];
  document.addEventListener('visibilitychange', check);
  window.addEventListener('blur', pause);
  window.addEventListener('pagehide', pause);
  for (const name of resumeEvents) window.addEventListener(name, check, { passive: true });
  check();
  return stop;
}

function optedOut() {
  return (
    navigator.doNotTrack === '1' ||
    ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true)
  );
}

export function useArticleEngagement(id: string | undefined) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { search, state } = useLocation();
  const fromInstagram = state?.fromInstagram === true;
  useEffect(() => {
    if (!id || !bodyRef.current || optedOut()) return;
    // document.referrer remains the initial document's referrer during SPA navigation.
    const source = fromInstagram
      ? 'instagram'
      : incomingSource(search, previous ? '' : document.referrer);
    return watchArticle(
      id,
      source === 'other' ? (previous?.source ?? source) : source,
      bodyRef.current,
    );
  }, [id, search, fromInstagram]);

  function onRequested() {
    const visit = id && visits.get(id);
    if (!visit || visit.signup || optedOut()) return;
    visit.signup = true;
    reportEngagement(visit.id, { source: visit.source, event: 'signup' });
  }

  return { bodyRef, onRequested };
}
