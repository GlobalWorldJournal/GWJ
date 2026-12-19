import {
  articlePublicUrl,
  categoryLabel,
  LANGUAGE_LOCALES,
  localePrefix,
  metaProfilesFor,
  NEWSLETTER_TIME_ZONES,
  readingMinutes,
  telegramChannelFor,
  type Article,
  type Language,
  type NewsletterBriefing,
} from '@gwj/shared-types';
import { escapeHtml } from '../activitypub/documents';
import { NEWSLETTER_COPY, briefingCopy } from './newsletterCopy';
import type { EmailMessage } from './emailSender';

const INK = '#0C0D0F';
const MUTED = '#5b5c60';
const ACCENT = '#b31217';
const RULE = '#d6d6d4';
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
const NAME = 'The Global World Journal';
const KICKER = `font:700 12px/1.4 ${SANS};letter-spacing:1px;text-transform:uppercase;color:${ACCENT};`;

function homepage(domain: string, language: Language): string {
  return `https://${domain}${localePrefix(language)}/`;
}

interface Layout {
  language: Language;
  domain: string;
  title: string;
  preheader: string;
  content: string;
  footer: string;
}

/** Table layout and inline styles are the baseline, even with images and media queries off. */
function shell({ language, domain, title, preheader, content, footer }: Layout): string {
  const site = escapeHtml(homepage(domain, language));
  const brand = escapeHtml(`https://${domain}/brand`);
  return `<!doctype html>
<html lang="${language}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><title>${escapeHtml(title)}</title>
<style>
table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0}
a:hover{text-decoration:underline!important}
@media only screen and (max-width:620px){
  .frame{padding:0!important}
  .page{padding:22px 18px!important}
  .title{font-size:29px!important}
  .lead{font-size:27px!important}
  .brief{font-size:20px!important}
  .thumb{padding-left:12px!important}
  .summary{font-size:17px!important}
}
</style></head>
<body style="margin:0;padding:0;background-color:#f3f3f1;color:${INK};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}</div>
<table ${TABLE} bgcolor="#f3f3f1"><tr><td class="frame" align="center" style="padding:24px 0;">
<!--[if mso]><table role="presentation" width="616" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table ${TABLE} bgcolor="#ffffff" style="max-width:616px;table-layout:fixed;"><tr>
<td class="page" style="padding:30px 32px;text-align:left;overflow-wrap:anywhere;font-family:${SERIF};color:${INK};">
<table ${TABLE}><tr><td align="center" style="padding:0 0 16px;border-bottom:3px double ${INK};">
<a href="${site}" style="color:${INK};font:bold 22px ${SERIF};text-decoration:none;">
<img src="${brand}/masthead.png" alt="The Global World Journal" width="400" style="display:block;width:100%;max-width:400px;height:auto;border:0;margin:0 auto;background-color:#fff;"></a>
</td></tr></table>
${content}
<table ${TABLE}><tr><td align="center" style="border-top:2px solid ${INK};padding-top:22px;font:13px/1.6 ${SANS};color:${MUTED};">
<a href="${site}" style="color:${INK};"><img src="${brand}/avatar.png" alt="GWJ" width="50" height="50" style="display:block;border:0;margin:0 auto 14px;"></a>
${footer}
</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

function button(url: string, label: string): string {
  return `<a href="${escapeHtml(url)}" style="display:inline-block;color:#fff;background-color:${INK};border:14px solid ${INK};border-width:14px 22px;text-decoration:none;font:700 15px/20px ${SANS};">${escapeHtml(label)} &#8594;</a>`;
}

function issueName(name: string): string {
  return `<h1 class="title" style="margin:0;font:700 37px/1.12 ${SERIF};letter-spacing:-1px;color:${INK};">${escapeHtml(name)}</h1>`;
}

/** The double opt-in email only confirms a subscription via a signed link. */
export function renderConfirmationEmail(
  language: Language,
  confirmUrl: string,
  to: string,
  briefing?: NewsletterBriefing,
): EmailMessage {
  const copy = briefingCopy(language, briefing);
  const content = `<div style="text-align:center;padding:32px 0;">
${issueName(copy.digestName)}
<p style="font:18px/1.5 ${SERIF};margin:16px 0 24px;">${escapeHtml(copy.confirmIntro)}</p>
${button(confirmUrl, copy.confirmButton)}
</div>`;
  return {
    to,
    subject: copy.confirmSubject,
    html: shell({
      language,
      domain: new URL(confirmUrl).host,
      title: copy.confirmSubject,
      preheader: copy.confirmIntro,
      content,
      footer: escapeHtml(copy.confirmIgnore),
    }),
    text: `${copy.confirmIntro}\n\n${copy.confirmButton}: ${confirmUrl}\n\n${copy.confirmIgnore}\n`,
  };
}

interface Issue {
  language: Language;
  briefing?: NewsletterBriefing;
  articles: readonly Article[];
  domain: string;
  now?: Date;
}

interface Recipient {
  /** The reader-facing page that confirms an unsubscribe (linked in the body). */
  unsubscribePageUrl: string;
  /** The API endpoint a mail client POSTs to for one-click unsubscribe (RFC 8058). */
  unsubscribeApiUrl: string;
  to: string;
}

/** Use the story's own introductory prose when the optional deck is blank or repeats the title. */
function summary(article: Article): string {
  const first = article.body
    .split(/\r?\n\s*\r?\n/u, 6)
    .map((line) => line.trim())
    .find((line) => line && !/^(?:#|!\[|>|[-*+] |\d+\. |\||```)/u.test(line));
  for (const source of [article.deck, first]) {
    if (!source || source.includes('![')) continue;
    const text = source
      .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
      .replace(/\*\*/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!text || text === article.title.trim() || /https?:\/\/|<[^>]+>/iu.test(text)) continue;
    if (text.length <= 245) return text;
    const excerpt = text.slice(0, 245);
    const sentence = excerpt.match(/^(.{60,}[.!?])\s/u);
    if (sentence?.[1]) return sentence[1];
    const end = excerpt.lastIndexOf(' ');
    if (end > 0) return `${excerpt.slice(0, end).replace(/[,.:;]+$/u, '')}…`;
  }
  return '';
}

function photo(article: Article, link: string, lead: boolean): string {
  const image = article.heroImage;
  if (!image) return '';
  const width = lead ? 552 : 156;
  const variant = image.variants?.find((v) => v.width >= 2 * width);
  const src = variant?.url ?? image.url;
  if (!src.startsWith('https://')) return '';
  const alt = escapeHtml(image.alt?.trim() || article.title);
  const caption =
    lead && image.caption?.trim()
      ? `<p style="margin:6px 0 0;color:${MUTED};font:12px/1.45 ${SANS};">${escapeHtml(image.caption.trim())}</p>`
      : '';
  return `<a href="${link}" style="text-decoration:none;color:${INK};"><img src="${escapeHtml(src)}" alt="${alt}" width="${width}" style="border:0;display:block;width:100%;height:auto;font:13px/1.3 ${SANS};"></a>${caption}`;
}

function story(article: Article, language: Language, url: string, index: number) {
  const copy = NEWSLETTER_COPY[language];
  const lead = index === 0;
  const link = escapeHtml(url);
  const image = photo(article, link, lead);
  const section = categoryLabel(article.category, language);
  const time = copy.minutes(readingMinutes(article.body));
  const intro = summary(article);
  const headline = `<h2 class="${lead ? 'lead' : 'brief'}" style="margin:0;font:700 ${lead ? '32px/1.12' : '23px/1.17'} ${SERIF};letter-spacing:-0.45px;"><a href="${link}" style="color:${INK};text-decoration:none;">${escapeHtml(article.title)}</a></h2>`;
  const metadata = `<p style="margin:0 0 7px;font:13px/1.4 ${SANS};color:${MUTED};"><span style="${KICKER}">${escapeHtml(section)}</span> &nbsp;·&nbsp; ${escapeHtml(time)}</p>`;
  const deck = intro
    ? `<p class="summary" style="margin:10px 0 0;font:${lead ? 19 : 17}px/1.45 ${SERIF};color:#343538;">${escapeHtml(intro)}</p>`
    : '';
  let html: string;
  if (lead) {
    html = `${image ? `<div style="padding-bottom:16px;">${image}</div>` : ''}${metadata}${headline}${deck}
<p style="margin:16px 0 26px;"><a href="${link}" style="color:${ACCENT};font:700 15px/1.5 ${SANS};text-decoration:none;">${escapeHtml(copy.readMore)} &#8594;</a></p>`;
  } else {
    const thumb = image
      ? `<td class="thumb" width="28%" valign="top" style="padding-left:18px;">${image}</td>`
      : '';
    html = `<div style="padding:20px 0;${index > 1 ? `border-top:1px solid ${RULE};` : ''}">${metadata}
<table ${TABLE} style="table-layout:fixed;"><tr><td valign="top">${headline}</td>${thumb}</tr></table>${deck}</div>`;
  }
  return {
    html,
    text: `${section} · ${time}\n${article.title}\n${intro ? `${intro}\n` : ''}${url}\n`,
  };
}

function issueContent(input: Issue, preview: boolean) {
  const { articles, language, domain, now = new Date() } = input;
  const copy = briefingCopy(language, input.briefing);
  const date = new Intl.DateTimeFormat(LANGUAGE_LOCALES[language].replace('_', '-'), {
    timeZone: NEWSLETTER_TIME_ZONES[language],
    dateStyle: 'full',
  }).format(now);
  const label = preview ? `<span style="${KICKER}">${copy.sample}</span> &nbsp;·&nbsp; ` : '';
  const heading = `<div style="text-align:center;padding:20px 0 22px;">
${issueName(copy.digestName)}
<p style="margin:8px 0 0;font:14px/1.45 ${SANS};color:${MUTED};">${label}${escapeHtml(date)}</p>
</div>`;
  const rows = articles.map((a, i) => {
    const url = articlePublicUrl(domain, language, a.slug);
    return story(a, language, preview ? url : `${url}?utm_source=newsletter`, i);
  });
  const lead = rows[0]?.html ?? `<p style="text-align:center;">${copy.empty}</p>`;
  const more =
    rows.length > 1
      ? `<h2 style="margin:0;padding-top:12px;border-top:2px solid ${INK};font:700 24px/1.2 ${SERIF};">${copy.moreNews}</h2>`
      : '';
  const site = homepage(domain, language);
  const stories = rows
    .slice(1)
    .map((row) => row.html)
    .join('\n');
  const closing = `<div style="padding:8px 0 26px;text-align:center;">${button(preview ? site : `${site}?utm_source=newsletter`, copy.homepage)}</div>`;
  const content = heading + lead + more + stories + closing;
  const text = `${NAME}\n${copy.digestName}\n${date}\n\n${rows.map((row) => row.text).join('\n')}\n${copy.homepage} — ${site}\n`;
  return { content, text };
}

/** The sample shares the issue layout. It has no access to the subscriber or signed links. */
export function renderNewsletterPreview(input: Issue, accepting: boolean): string {
  const { language, domain } = input;
  const copy = briefingCopy(language, input.briefing);
  const { content } = issueContent(input, true);
  const manage = `https://${domain}${localePrefix(language)}/newsletters${input.briefing === 'evening' ? '?briefing=evening' : ''}`;
  const footer = accepting ? button(manage, copy.subscribe) : NAME;
  return shell({
    language,
    domain,
    title: `${copy.digestName} · ${copy.sample} · GWJ`,
    preheader: '',
    content,
    footer,
  });
}

export type DigestInput = Issue & Recipient;

export function renderDigestEmail(input: DigestInput): EmailMessage {
  return prepareDigest(input)(input);
}

/** Render the common issue once, then add each reader's own signed unsubscribe URLs. */
export function prepareDigest(input: Issue): (recipient: Recipient) => EmailMessage {
  const { language, articles, domain } = input;
  const copy = briefingCopy(language, input.briefing);
  const lead = articles[0];
  const subject = lead ? `${copy.digestName}: ${lead.title}` : copy.digestName;
  const preheader =
    articles
      .slice(1, 3)
      .map((article) => article.title)
      .join(' · ') ||
    lead?.deck ||
    '';
  const { content, text } = issueContent(input, false);
  const profiles = metaProfilesFor(language);
  const social = [
    ['Instagram', profiles.instagram],
    ['Threads', profiles.threads],
    ['Telegram', telegramChannelFor(language).url],
  ] as const;
  const links = social
    .map(
      ([label, url]) =>
        `<a href="${escapeHtml(url)}" style="color:${INK};font-weight:bold;">${label}</a>`,
    )
    .join(' &nbsp;·&nbsp; ');
  return (recipient) => {
    const footer = `${links}<p style="margin:12px 0 6px;">${escapeHtml(copy.digestFooter)}</p>
<a href="${escapeHtml(recipient.unsubscribePageUrl)}" style="color:${MUTED};text-decoration:underline;">${escapeHtml(copy.unsubscribe)}</a>`;
    return {
      to: recipient.to,
      subject,
      html: shell({ language, domain, title: subject, preheader, content, footer }),
      text: `${text}\n${copy.digestFooter}\n${copy.unsubscribe}: ${recipient.unsubscribePageUrl}\n`,
      headers: {
        'List-Unsubscribe': `<${recipient.unsubscribeApiUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    };
  };
}

/** The reader-facing path for an edition's page, e.g. `/es/newsletter/confirm`. */
export function newsletterPageUrl(domain: string, language: Language, page: string): string {
  return `https://${domain}${localePrefix(language)}/newsletter/${page}`;
}
