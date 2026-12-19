import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PublicArticle } from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { useReaderLibrary, validTopics } from '../lib/readerLibrary';
import { useNarration } from '../lib/narration';
import { BookmarkIcon } from './BookmarkIcon';

const CONTROL =
  'flex min-h-12 min-w-11 cursor-pointer flex-col items-center justify-center gap-x-2 text-[0.6875rem] font-semibold hover:text-accent aria-pressed:text-accent aria-expanded:text-accent sm:min-h-11 sm:flex-row sm:text-[0.8125rem]';
const ICON = {
  listen: 'M3 17v-5a9 9 0 1 1 18 0v5M3 13h4v7H5a2 2 0 0 1-2-2zM21 13h-4v7h2a2 2 0 0 0 2-2z',
  pause: 'M7 5v14M17 5v14',
  stop: 'M5 5h14v14H5z',
  focus: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M8 10h8m-8 4h8',
  topics: 'M3 3h10l9 9-10 10-9-9zM8 8h.1',
};

function Icon({ name }: { name: keyof typeof ICON }) {
  return (
    <svg
      className="size-[1.125rem]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICON[name]} />
    </svg>
  );
}

interface Props {
  article: PublicArticle;
  bodyRef: RefObject<HTMLDivElement | null>;
  focused: boolean;
  onFocusChange: (focus: boolean) => void;
}

export function ReadingTools({ article, bodyRef, focused, onFocusChange }: Props) {
  const { lang, t } = useLang();
  const { saved, topics, toggleSaved, toggleTopic, unavailable } = useReaderLibrary(lang);
  const bookmarked = saved.some((item) => item.id === article.id);
  const [expanded, setExpanded] = useState(false);
  const topicsButton = useRef<HTMLButtonElement>(null);
  const tags = validTopics(article.tags);
  const { state, toggle, stop } = useNarration(lang, () => {
    const paragraphs =
      bodyRef.current?.querySelectorAll(
        '.prose-article > :not(figure), :scope > section > h2, :scope > section > time',
      ) ?? [];
    const notes = article.corrections?.map((note) => note.text) ?? [];
    return [
      article.title,
      article.deck,
      ...Array.from(paragraphs, (element) => {
        const rows = element.querySelectorAll('tr');
        return rows.length
          ? Array.from(rows, (row) =>
              Array.from(row.cells, (cell) => cell.textContent).join(', '),
            ).join('\n')
          : element.textContent;
      }),
      ...(notes.length ? [t('corrections'), ...notes] : []),
    ]
      .filter(Boolean)
      .join('\n');
  });
  const speaking = state === 'playing' || state === 'paused' || state === 'waiting';
  const listen =
    state === 'paused'
      ? 'resumeAudio'
      : state === 'playing'
        ? 'pauseAudio'
        : state === 'waiting'
          ? 'loadingMore'
          : 'listen';

  useEffect(() => {
    if (!focused && !expanded) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (expanded) {
        setExpanded(false);
        if (document.getElementById('article-topics')?.contains(document.activeElement))
          topicsButton.current?.focus();
      } else onFocusChange(false);
    }
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [focused, expanded, onFocusChange]);

  return (
    <div
      className={`mt-3 border-y border-rule bg-paper font-label ${focused || speaking ? 'z-10 top-[3.125rem] [@media(min-height:32rem)]:sticky' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 sm:justify-start sm:gap-x-7">
        {typeof window.speechSynthesis !== 'undefined' &&
        typeof SpeechSynthesisUtterance !== 'undefined' ? (
          <button type="button" className={CONTROL} onClick={toggle} disabled={state === 'waiting'}>
            <Icon name={state === 'playing' ? 'pause' : 'listen'} />
            {t(listen)}
          </button>
        ) : null}
        {speaking ? (
          <button type="button" className={CONTROL} onClick={stop}>
            <Icon name="stop" />
            {t('stopAudio')}
          </button>
        ) : null}
        <button
          type="button"
          className={CONTROL}
          aria-pressed={bookmarked}
          onClick={() => toggleSaved(article)}
        >
          <BookmarkIcon filled={bookmarked} />
          {t(bookmarked ? 'saved' : 'save')}
        </button>
        <button
          type="button"
          className={CONTROL}
          aria-pressed={focused}
          onClick={() => onFocusChange(!focused)}
        >
          <Icon name="focus" />
          {t(focused ? 'leaveFocus' : 'focusMode')}
        </button>
        {tags.length ? (
          <button
            type="button"
            className={CONTROL}
            ref={topicsButton}
            aria-controls="article-topics"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name="topics" />
            {t('follow')}
          </button>
        ) : null}
      </div>
      {state === 'failed' ? (
        <p role="status" className="pb-2 text-sm">
          {t('audioUnavailable')}
        </p>
      ) : null}
      {unavailable ? (
        <p role="alert" className="pb-2 text-sm text-accent">
          {t('storageUnavailable')}
        </p>
      ) : null}
      <div
        id="article-topics"
        hidden={!expanded}
        className="max-h-[45dvh] overflow-y-auto border-t border-rule py-3"
      >
        <p className="text-sm font-semibold">{t('followTopics')}</p>
        <ul className="my-2 flex flex-wrap gap-2">
          {tags.map((tag) => {
            const following = topics.includes(tag);
            return (
              <li key={tag} className="max-w-full">
                <button
                  type="button"
                  aria-pressed={following}
                  className="min-h-10 max-w-full cursor-pointer border border-rule px-3 text-sm hover:border-ink aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper"
                  onClick={() => toggleTopic(tag)}
                >
                  <span aria-hidden="true">{following ? '✓' : '+'}</span> {tag}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-ink-soft">
          {t('libraryPrivacy')}{' '}
          <LocaleLink to="/library" className="font-semibold text-accent underline">
            {t('library')}
          </LocaleLink>
        </p>
      </div>
    </div>
  );
}
