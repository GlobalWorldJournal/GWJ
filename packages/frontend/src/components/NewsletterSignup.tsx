import { useId, useState, type FormEvent } from 'react';
import { localePrefix, type NewsletterBriefing } from '@gwj/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useLang } from '../lib/i18n';
import { subscribeToNewsletter } from '../lib/api';
import { useNewsletterAccepting } from '../lib/useNewsletterAccepting';
import { EmailIcon } from './SocialIcons';

interface NewsletterSignupProps {
  className?: string;
  /** The newsletter page already supplies a headline and introduction. */
  formOnly?: boolean;
  briefing?: NewsletterBriefing;
  /** A successful request still needs the reader's email confirmation. */
  onRequested?: () => void;
}

export function NewsletterSignup({
  className,
  formOnly,
  onRequested,
  briefing = 'morning',
}: NewsletterSignupProps) {
  const { lang, t } = useLang();
  const headingId = useId();
  const accepting = useNewsletterAccepting();
  if (!accepting) return null;

  const form = (
    <SignupForm key={`${lang}-${briefing}`} onRequested={onRequested} briefing={briefing} />
  );
  if (formOnly) return <div className={className}>{form}</div>;

  return (
    <section className={`@container ${className ?? ''}`} aria-labelledby={headingId}>
      <div className="grid gap-3 @[48rem]:grid-cols-2 @[48rem]:items-center @[48rem]:gap-8">
        <div className="flex items-start gap-3">
          <img
            src="/brand/avatar.svg"
            alt=""
            width={48}
            height={48}
            className="mt-1 size-12 shrink-0"
          />
          <div>
            <h2 id={headingId} className="headline text-2xl text-ink">
              {t('newsletterHeading')}
            </h2>
            <p className="mt-1 text-[0.95rem] leading-snug text-ink-soft">
              {t('newsletterPrompt')}
            </p>
            <a
              className="mt-2 inline-block font-label text-xs font-semibold underline underline-offset-4 hover:text-accent"
              href={`${localePrefix(lang)}/newsletters?briefing=evening`}
            >
              {t('newsletterSeeEvening')}
            </a>
          </div>
        </div>
        {form}
      </div>
    </section>
  );
}

/** Double opt-in. The website field is a honeypot, hidden from readers. */
function SignupForm({
  onRequested,
  briefing,
}: Pick<NewsletterSignupProps, 'onRequested' | 'briefing'>) {
  const { lang, t } = useLang();
  const inputId = useId();
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const signup = useMutation({
    mutationFn: () => subscribeToNewsletter(email, lang, website, briefing),
    onSuccess: () => {
      if (!website) onRequested?.();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signup.isPending) signup.mutate();
  }

  return (
    <div className="@container">
      {signup.isSuccess ? (
        <p
          role="status"
          className="flex items-start gap-3 border-l-2 border-accent pl-3 text-base font-bold leading-snug"
        >
          <EmailIcon className="mt-0.5 size-5 shrink-0" />
          {t('newsletterCheckInbox')}
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-2 @[21rem]:flex-row">
          <label htmlFor={inputId} className="sr-only">
            {t('newsletterEmailLabel')}
          </label>
          <input
            id={inputId}
            type="email"
            required
            autoComplete="email"
            aria-describedby={`${inputId}-privacy`}
            readOnly={signup.isPending}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (signup.isError) signup.reset();
            }}
            placeholder={t('newsletterEmailLabel')}
            className="min-h-11 min-w-0 border border-ink bg-paper px-3 py-2 font-body text-base text-ink placeholder:text-muted @[21rem]:flex-1"
          />
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
            className="absolute -left-[9999px] h-0 w-0 opacity-0"
          />
          <button
            type="submit"
            disabled={signup.isPending}
            className="label min-h-11 cursor-pointer border border-ink bg-ink px-5 py-2 text-xs font-semibold text-paper transition-colors hover:border-accent hover:bg-accent disabled:cursor-wait disabled:opacity-60"
          >
            {signup.isPending ? t('newsletterSending') : t('newsletterButton')}
          </button>
        </form>
      )}
      {signup.isError ? (
        <p role="alert" className="mt-2 text-sm text-accent">
          {t('newsletterError')}
        </p>
      ) : null}
      <p id={`${inputId}-privacy`} className="mt-2 font-label text-xs leading-snug text-muted">
        {t('newsletterPrivacy')}
      </p>
    </div>
  );
}
