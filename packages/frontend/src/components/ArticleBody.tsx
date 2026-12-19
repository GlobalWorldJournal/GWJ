import { useMemo } from 'react';
import type { Language } from '@gwj/shared-types';
import { exploreTable } from '../lib/dataTables';
import { DataTable } from './DataTable';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface ArticleBodyProps {
  /** Article body as GitHub-flavored Markdown. */
  markdown: string;
  dataStory?: boolean;
  language?: Language;
}

/**
 * Renders an article body from a GitHub-flavored Markdown string, styled to
 * match the WSJ-style serif reading column (PT Serif body, serif subheads,
 * left-ruled blockquotes, accent links, full-width images with captions).
 *
 * Uses react-markdown's default safe rendering — raw HTML is NOT enabled
 * (no rehype-raw), so author-supplied HTML is treated as text.
 */
export function ArticleBody({ markdown, dataStory = false, language = 'en' }: ArticleBodyProps) {
  const components = useMemo<Components>(() => {
    if (!dataStory) return MARKDOWN_COMPONENTS;
    return {
      ...MARKDOWN_COMPONENTS,
      table: ({ node, children }) => {
        const start = node?.position?.start.offset;
        const end = node?.position?.end.offset;
        const data =
          start !== undefined && end !== undefined
            ? exploreTable(markdown.slice(start, end), language)
            : null;
        return (
          <>
            {data ? <DataTable data={data} lang={language} /> : null}
            <ArticleTable label={data?.tableLabel}>{children}</ArticleTable>
          </>
        );
      },
    };
  }, [dataStory, language, markdown]);
  return (
    <div className="prose-article font-body text-[1.125rem] leading-[1.7] text-ink [&>:first-child]:mt-0 [&>:last-child]:mb-0">
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {markdown}
      </Markdown>
    </div>
  );
}

function ArticleTable({ children, label }: { children?: React.ReactNode; label?: string }) {
  return (
    <section
      className="my-5 overflow-x-auto focus-visible:outline-offset-[-2px]"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: horizontal scrolling must be keyboard-accessible (WCAG 2.1.1).
      tabIndex={0}
    >
      <table className="w-full text-left text-base [&_td]:p-2 [&_th]:min-w-24 [&_th]:p-2 [&_tr]:border-b [&_tr]:border-rule [&_tr>:first-child]:sticky [&_tr>:first-child]:left-0 [&_tr>:first-child]:bg-paper">
        {children}
      </table>
    </section>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => <h2 className="headline mt-10 mb-3 text-3xl text-ink">{children}</h2>,
  h2: ({ children }) => <h2 className="headline mt-10 mb-3 text-2xl text-ink">{children}</h2>,
  h3: ({ children }) => <h3 className="headline mt-8 mb-2 text-xl text-ink">{children}</h3>,
  // Build figures at paragraph level. Inline images can stay inside a sentence,
  // while a standalone image (including a linked one) can have a block caption.
  p: ({ children, node }) => {
    const only = node?.children.length === 1 ? node.children[0] : null;
    const media =
      only?.type === 'element' && only.tagName === 'a' && only.children.length === 1
        ? only.children[0]
        : only;
    if (media?.type !== 'element' || media.tagName !== 'img') return <p>{children}</p>;
    const caption = media.properties.title;
    return (
      <figure className="my-6">
        {children}
        {typeof caption === 'string' && caption ? (
          <figcaption className="mt-2 font-label text-xs leading-normal text-ink-soft">
            {caption}
          </figcaption>
        ) : null}
      </figure>
    );
  },
  table: ArticleTable,
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-accent underline decoration-accent/40 underline-offset-2 transition-colors hover:decoration-accent"
      target={href && /^https?:\/\//.test(href) ? '_blank' : undefined}
      rel={href && /^https?:\/\//.test(href) ? 'noopener noreferrer' : undefined}
    >
      {children}
    </a>
  ),
  strong: ({ children }) => <strong className="font-bold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="my-8 border-l-3 border-accent pl-5 text-ink-soft italic">
      {children}
    </blockquote>
  ),
  ul: ({ children }) => <ul className="my-4 ml-5 list-disc space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="my-4 ml-5 list-decimal space-y-1">{children}</ol>,
  li: ({ children }) => <li className="pl-1">{children}</li>,
  hr: () => <hr className="my-10 border-0 border-t border-rule" />,
  code: ({ children }) => (
    <code className="rounded-sm bg-rule-soft px-1 py-0.5 font-mono text-[0.875em] text-ink">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="my-6 overflow-x-auto border border-rule bg-rule-soft p-4 font-mono text-[0.875rem] leading-relaxed text-ink">
      {children}
    </pre>
  ),
  img: ({ src, alt, title }) => (
    <img
      src={typeof src === 'string' ? src : undefined}
      alt={alt ?? ''}
      title={title}
      className="w-full object-cover"
      loading="lazy"
      decoding="async"
    />
  ),
};
