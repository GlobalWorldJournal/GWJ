# GWJ newsroom and reader release

## Editorial workflow

Open **Editorial formats** in the editor before writing. Choose the edition first. The buttons insert localized section headings only into an empty article. A different kicker leaves the ordinary article layout in place. The deck is the reader’s summary. The five formats use the existing article record and keep readable Markdown for search engines, feeds and non-scripted readers.

| Format | Editorial action | Reader experience |
| --- | --- | --- |
| GWJ Briefing | Write the important developments and what to watch next. | A short edition with direct section links. |
| GWJ Explains | Give the change, its significance and the next decision. Link supporting documents in context. | A navigable explanation. |
| GWJ Live | Verify the event, time and attribution. Insert an update at the top and save. Use End coverage when finished. | Dated updates, reversible chronology and minute polling while active. |
| GWJ Data | Include a table with units and a methodology section. See [data formats](gwj-data.md). | Comparisons, optional geographic points and the original table. |
| GWJ Fact Check | State the claim, link documentary evidence and write the verdict. | The evidence stays with the conclusion. |

The server checks section completeness on publication, including scheduled drafts. A Fact Check needs an HTTPS Markdown link in the evidence section. The assigning editor must verify what the linked document proves. The Live editor records insertion time in UTC. Newest updates come first. Active polling ends six hours after the most recent entry or once the editor closes coverage. The reader displays times in the browser’s zone. Document links belong in the reporting, without a separate source list.

The front page keeps the lead and editorial ranking. Where recent briefs allow, it exchanges one supporting item to improve the mix of topics or explicitly tagged countries. The edition pages and chronological feeds retain their ordering.

## Corrections and distribution

Use the [December review](editorial/README.md) to check the proposed edits. Deployment does not execute that review. An article update can include `expectedUpdatedAt` and `correction: {text}` together. A mismatch returns HTTP 409. A closing paragraph beginning with a bold house-style correction label is moved into the dated register on public copy edits or publication. Use plain text for notices and avoid repeating one in the body. Existing notes remain append-only. The register displays the latest 30 public entries per language. Readers can expand dated changes to the headline, copy or photo from the last 100 revisions. Earlier text, private drafts and internal usernames stay private.

Review affected posts in the delivery panel. [Social publishing](social-publishing.md) covers channel opt-ins, attention windows and manual exports. Newsletter subscribers keep their morning delivery. The [migration order](INFRA.md#newsletter-email-ses) protects separate evening consent. Deploy the API and MCP before Eufesio so a translation cannot overwrite a changed assignment.

## Reader privacy and QA

Bookmarks and followed tags stay in the browser separately by language. Following a country or company uses the exact topic tag. The feed filters the edition’s recent pool locally. Saved titles can be stale after an edit. Opening the link always requests the current article. Audio requires a matching local speech voice. Focus mode leaves the article and its corrections visible.

Use a disposable PostgreSQL 17 server and the repository’s test configuration. Run `bun run typecheck`, `bun run test`, `bun run build`, `bun run e2e` and `bun run lint`. Verify a complete Live update, a held Fact Check, correction handling, and separate newsletter confirmation and unsubscribe behavior. Keep credentials for publishing and mail out of local tests.
