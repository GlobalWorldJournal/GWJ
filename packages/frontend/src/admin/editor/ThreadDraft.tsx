import { useState } from 'react';
import { articlePublicUrl, THREADS_POST_BYTE_LIMIT, type Article } from '@gwj/shared-types';
import { readerSiteUrl } from '../../lib/usePageMeta';
import { firstParagraphText } from '../../worker/markdown';

const notices = { en: 'Correction', es: 'Corrección', fr: 'Rectificatif' };
const MAX_CONTEXT_POSTS = 2;
const encoder = new TextEncoder();

/** Keep the opening in order. Stop before a new section, quote, table, list,
 * or a paragraph that cannot fit intact. Do not guess where a sentence ends. */
function draftPosts(article: Article) {
  const url = articlePublicUrl(new URL(readerSiteUrl()).host, article.language, article.slug);
  const note = article.corrections?.at(-1)?.text;
  const title = article.title.trim();
  const opening = note ? `${notices[article.language]} — ${title}` : title;
  const parts = [`${opening}\n\n${url}?utm_source=threads`];
  if (note) parts.push(note);
  const seen = new Set([title]);
  const deck = article.deck?.trim();
  if (deck && !seen.has(deck)) {
    parts.push(deck);
    seen.add(deck);
  }
  let count = 0;
  for (const block of article.body.trim().split(/\r?\n\s*\r?\n/)) {
    if (/^\s*(?:#|!\[)/u.test(block) && count === 0) continue;
    const text = firstParagraphText(block);
    if (!text || /[<>|`[\]]|https?:\/\//iu.test(text) || !/[.!?…][”’»"')]*$/u.test(text)) break;
    if (seen.has(text)) continue;
    parts.push(text);
    seen.add(text);
    if (++count === MAX_CONTEXT_POSTS) break;
  }
  // Never export a partial correction, headline or paragraph.
  const numbered = parts.map((part, index) => `${index + 1}/${parts.length}  ${part}`);
  if (
    numbered.length < 2 ||
    numbered.some((part) => encoder.encode(part).length > THREADS_POST_BYTE_LIMIT)
  )
    return [];
  return numbered;
}

export function ThreadDraft({ article }: { article: Article }) {
  const [open, setOpen] = useState(false);
  const posts = open ? draftPosts(article) : [];
  return (
    <div className="space-y-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="label border border-ink px-3 py-2 text-[0.6875rem] text-ink hover:border-accent hover:text-accent"
      >
        {open ? 'Hide thread' : 'Preview Threads draft'}
      </button>
      {open &&
        (posts.length ? (
          <section className="space-y-3" aria-label="Threads draft">
            <p className="text-sm text-ink-soft">
              Check each excerpt against the saved story and any posts already sent. The download is
              private.
              {article.status === 'draft' ? ' The link will work once the story is published.' : ''}
            </p>
            <ol lang={article.language} className="divide-y divide-rule border-y border-rule">
              {posts.map((post) => (
                <li className="py-3 font-body text-sm break-words whitespace-pre-wrap" key={post}>
                  {post}
                </li>
              ))}
            </ol>
            <a
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(posts.join('\n\n\n').replace(/\p{Cs}/gu, '�'))}`}
              download={`gwj-${article.slug}-threads.txt`}
              className="label inline-block bg-ink px-3 py-2 text-[0.6875rem] text-paper hover:bg-accent"
            >
              Download thread
            </a>
          </section>
        ) : (
          <p role="status" className="text-sm text-ink-soft">
            Prepare this thread manually. The saved version needs enough context and each post must
            fit without cutting the text.
          </p>
        ))}
    </div>
  );
}
