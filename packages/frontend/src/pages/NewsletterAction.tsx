import type { ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { confirmNewsletter, unsubscribeFromNewsletter } from '../lib/api';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { staticMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';

function NewsletterMessage({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  const { t } = useLang();
  return (
    <div className="mx-auto max-w-xl py-5 text-center sm:py-10">
      <img src="/brand/avatar.svg" alt="" width={56} height={56} className="mx-auto" />
      <p className="kicker mt-4">{t('newsletterHeading')}</p>
      <div role="status" aria-live="polite" aria-atomic="true">
        <h1 className="headline mt-2 text-3xl text-balance sm:text-4xl">{title}</h1>
        {detail ? (
          <p className="mt-3 text-lg leading-snug text-balance text-ink-soft">{detail}</p>
        ) : null}
      </div>
      {children}
      <div className="mt-7 border-t-3 border-double border-ink pt-3">
        <LocaleLink
          to="/"
          className="inline-flex min-h-11 items-center font-label text-sm font-semibold underline underline-offset-4 hover:text-accent"
        >
          {t('backToFrontPage')}
        </LocaleLink>
      </div>
    </div>
  );
}

function InvalidLink() {
  const { t } = useLang();
  return (
    <NewsletterMessage title={t('newsletterInvalidTitle')} detail={t('newsletterInvalidDetail')} />
  );
}

/** Landing page of the emailed confirmation link: confirms the subscription. */
export function NewsletterConfirm() {
  const { lang, t } = useLang();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  usePageMeta(staticMeta('/newsletter/confirm', lang));
  const confirmation = useQuery({
    queryKey: ['newsletter', 'confirm', token],
    queryFn: () => confirmNewsletter(token),
    enabled: token.length > 0,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  if (token.length === 0 || confirmation.isError) return <InvalidLink />;
  if (!confirmation.isSuccess) return <NewsletterMessage title={t('newsletterConfirming')} />;
  return (
    <NewsletterMessage
      title={t('newsletterConfirmedTitle')}
      detail={t('newsletterConfirmedDetail')}
    />
  );
}

/**
 * Landing page of an issue's unsubscribe link. Unsubscribing is an explicit click,
 * so a mail scanner that merely opens the link never removes the reader.
 */
export function NewsletterUnsubscribe() {
  const { lang, t } = useLang();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  usePageMeta(staticMeta('/newsletter/unsubscribe', lang));
  const unsubscribe = useMutation({ mutationFn: () => unsubscribeFromNewsletter(token) });

  if (token.length === 0 || unsubscribe.isError) return <InvalidLink />;
  if (unsubscribe.isSuccess) {
    return (
      <NewsletterMessage
        title={t('newsletterUnsubscribedTitle')}
        detail={t('newsletterUnsubscribedDetail')}
      />
    );
  }
  return (
    <NewsletterMessage
      title={t('newsletterUnsubscribeTitle')}
      detail={t('newsletterUnsubscribeDetail')}
    >
      <button
        type="button"
        disabled={unsubscribe.isPending}
        onClick={() => unsubscribe.mutate()}
        className="label mt-6 min-h-11 cursor-pointer border border-ink bg-ink px-5 py-2 text-xs font-semibold text-paper transition-colors hover:border-accent hover:bg-accent disabled:cursor-wait disabled:opacity-60"
      >
        {t('newsletterUnsubscribeButton')}
      </button>
    </NewsletterMessage>
  );
}
