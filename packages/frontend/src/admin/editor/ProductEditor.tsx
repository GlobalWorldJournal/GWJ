import { useState } from 'react';
import {
  ENDED_LIVE,
  PRODUCTS,
  liveHeading,
  productOf,
  productOutline,
  type Language,
} from '@gwj/shared-types';

interface Props {
  kicker: string;
  language: Language;
  body: string;
  change: (kicker: string, body: string) => void;
}

const button = 'label border border-rule px-3 py-2 text-xs hover:border-accent disabled:opacity-50';

export function ProductEditor({ kicker, language, body, change }: Props) {
  const product = productOf(kicker);
  const [headline, setHeadline] = useState('');
  const [copy, setCopy] = useState('');
  const [checked, setChecked] = useState(false);
  function insert() {
    if (!checked || !headline.trim() || !copy.trim()) return;
    const block = `## ${liveHeading(new Date(), headline)}\n\n${copy.trim()}`;
    change('GWJ Live', [block, body].filter(Boolean).join('\n\n'));
    setChecked(false);
    setCopy('');
    setHeadline('');
  }
  return (
    <details className="border-y border-rule py-2 text-sm" open={Boolean(product)}>
      <summary className="label cursor-pointer text-xs">Editorial formats</summary>
      <div className="my-3 flex flex-wrap gap-2">
        {PRODUCTS.map((name) => (
          <button
            type="button"
            key={name}
            className={button}
            aria-pressed={product === name}
            disabled={Boolean(body.trim()) && product !== name}
            onClick={() =>
              change(
                name,
                body.trim()
                  ? body
                  : productOutline(name, language)
                      .map((title) => `## ${title}\n\n`)
                      .join(''),
              )
            }
          >
            {name}
          </button>
        ))}
      </div>
      {!product ? (
        <p>
          Start with an empty body or set a format in the kicker field. Existing text stays intact.
        </p>
      ) : null}
      {product === 'GWJ Live' ? (
        <div className="flex flex-col items-start gap-2">
          <p>
            Set the deck to the latest summary. Check each update against the original evidence
            before saving. Times use UTC.
          </p>
          {kicker === ENDED_LIVE ? (
            <button type="button" className={button} onClick={() => change('GWJ Live', body)}>
              Resume coverage
            </button>
          ) : (
            <>
              <input
                className="w-full border border-rule p-2"
                aria-label="Update headline"
                placeholder="Update headline"
                value={headline}
                onChange={(e) => {
                  setHeadline(e.target.value);
                  setChecked(false);
                }}
              />
              <textarea
                className="w-full border border-rule p-2"
                rows={3}
                aria-label="Update copy"
                value={copy}
                onChange={(e) => {
                  setCopy(e.target.value);
                  setChecked(false);
                }}
              />
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />{' '}
                I checked the facts, time and attribution.
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!checked || !headline.trim() || !copy.trim()}
                  className={button}
                  onClick={insert}
                >
                  Insert at top
                </button>
                {body ? (
                  <button type="button" className={button} onClick={() => change(ENDED_LIVE, body)}>
                    End coverage
                  </button>
                ) : null}
              </div>
            </>
          )}
          <p>Save the article to apply the changes.</p>
        </div>
      ) : product ? (
        <p>
          Use the deck for the summary. Complete each section in the selected language.
          {product === 'GWJ Fact Check'
            ? ' Link the primary document in the evidence section.'
            : null}
          {product === 'GWJ Data'
            ? ' Add a Markdown table with units in the headings and explain your method.'
            : null}
        </p>
      ) : null}
    </details>
  );
}
