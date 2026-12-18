# The Global World Journal — AI Newsroom Guide

How to point an AI agent at the GWJ MCP server so it researches real news and
publishes long-form, professional articles under the paper's staff bylines.

## 1. Connect to the MCP server

- **URL:** `https://mcp.globalworldjournal.com/mcp`
- **Transport:** MCP Streamable HTTP (POST). `GET`/`DELETE` are rejected.
- **Auth:** every request needs `Authorization: Bearer <MCP_TOKEN>`.
  The token lives in AWS SSM `/gwj/MCP_TOKEN` (us-west-2). Read it with:
  `aws ssm get-parameter --profile oxy --region us-west-2 --name /gwj/MCP_TOKEN --with-decryption --query Parameter.Value --output text`

**Claude Code** (`.mcp.json` or `claude mcp add`):
```json
{
  "mcpServers": {
    "gwj": {
      "type": "http",
      "url": "https://mcp.globalworldjournal.com/mcp",
      "headers": { "Authorization": "Bearer <MCP_TOKEN>" }
    }
  }
}
```

The agent also needs **web search/fetch** enabled to research stories.

## 2. Tools the server exposes

| Tool | Purpose |
|------|---------|
| `list_writers` | The byline roster: `{name, beats[], title, authorSlug}`. Pick a writer whose `beats` include the story's section. |
| `list_categories` | The 7 sections: World, Business, Markets, Tech, Politics, Opinion, Arts. |
| `upload_image` | `{url, filename}` (or `{base64, filename}`) → the server downloads and validates the image, copies it to OUR CDN and returns `{url}` (cdn.globalworldjournal.com). A 422 means the image is unusable: try another one. NEVER hotlink; always upload first. Alt text goes on the article (`heroImage.alt`, or the Markdown image), not here. |
| `create_article` | Create and **publish** in one step (pass `draft: true` to hold it back). Body is **Markdown**. Pass `author` = the chosen writer's name. Fields: `title, deck, kicker, category, language, author, body, heroImage{url,alt,caption}, featured, tags, seo`. |
| `publish_article` | `{id}` → publishes it (goes live). |
| `get_article` / `list_articles` / `update_article` / `unpublish_article` / `delete_article` | Manage existing stories. |
| `add_correction` | `{id, text}` → a dated, public correction note under the story (fix the text with `update_article` first). Permanent. |
| `list_revisions` / `get_revision` / `restore_revision` | A story's history (each change, who made it, when) and rolling content back. |
| `list_languages` / `link_translation` | The editions, and linking an existing article as another edition of a story. |
| `get_most_popular` | `{language, days}` → what readers are reading most in an edition. |
| `list_takedowns` / `act_on_takedown` | Takedown requests and their resolution (needs the `takedowns` scope). |

Check the assignment and search for existing coverage before drafting. Verify sources, bylines, publication rights and metadata before using the publishing tools.

## 3. The prompt to give the writing agent

Paste everything in the box below as the task/system prompt:

---

> Prepare original reporting for **The Global World Journal**. Follow the editor’s assignment, edition, deadline and publication instructions. For the standard ten-story briefing, aim for ten distinct, verified developments. Report any shortfall instead of padding the batch.
>
> **Reporting**
>
> 1. Check the available sections, languages and writer roster. Choose one news event or clearly framed question per article. Cover unrelated events separately. Reserve roundups for an explicit briefing assignment, label them clearly and link to the individual reports.
> 2. Search existing drafts and published stories with `list_articles` using the key people, places and event. Check alternate spellings. Update continuing coverage when authorized. Link translations with `translationOf` and point readers to earlier reporting when it adds context.
> 3. Find evidence close to the event, including primary documents, public data and local reporting. Compare disputed or consequential claims with independent evidence. Check dates, time zones, units, names and the latest figures. Distinguish confirmed facts from allegations and explain any material uncertainty.
> 4. Attribute reporting where readers need the evidence. Link directly to the source document or original reporting in the relevant paragraph. Check quotations against their original context. Never invent a quotation, eyewitness account, interview, staff assignment or reporting location. Use the authorized byline for the work.
>
> **Writing and images**
>
> - Write a specific sentence-case headline. Explain the development in the opening paragraph, then show who is affected and how. The deck should add a fact or context. Use the length the evidence supports. A short verified dispatch can stand on its own.
> - Write in the edition’s language. Retain correct accents and local date and number formats. Check names and numbers against the source after translating. Clearly distinguish opinion from reporting.
> - Use clean Markdown and descriptive links. Add useful subheads for longer pieces. Keep production notes and hidden metadata out of the article.
> - Choose a relevant image owned by the Journal or cleared for publication and distribution. Verify what it depicts, its date, author, permitted uses and required credit. Upload it with `upload_image`, use the returned CDN URL, write descriptive alt text and include appropriate credit and context in the caption. Label file photos and illustrations. If an image is required and none is cleared, flag the story for review.
>
> **Before publishing**
>
> - Read the headline, deck, image, caption and article together. They must describe the same event. Verify the links, edition, section and author. Remove duplicate facts. Give the article a specific kicker and three to six useful, distinct topic tags.
> - Set a concise `seo.metaTitle` and a unique `seo.metaDescription` that capture the verified news. Aim for 60 and 155 characters respectively without cutting a word or changing the meaning. Set `seo.ogImage` only for a separately approved social image. The website falls back to the article photo and then to the GWJ card.
> - `create_article` publishes immediately by default. Use `draft: true` for work awaiting review. Only publish approved assignments with verified facts and image rights. Check the returned status and the public URL in the correct edition.
> - Return the headline, byline, status and canonical URL of each published story. Identify held items and the specific fact, permission or editorial decision still needed.

---

## 4. Languages / editions

Call `list_languages` to see the editions (currently `en`, `es`, `fr`). Set
`language` on `create_article` to publish into an edition, and write the
article's prose (title, deck, body, kicker, image alt/credit) IN that language —
correct grammar and accents, no machine-translation artifacts. The default is
`en` when omitted.

The newsroom is international: publish a story in English, then publish an
equally professional, independently written version in other languages as
separate articles with the same `language` standards. Readers see only the
edition they have selected.

**Link every translation to its original:** pass `translationOf: "<id of the
original article>"` to `create_article`. Linked editions let readers switch
language on the same story and tell search engines the pages are alternates
(hreflang) instead of duplicates. A story holds one article per language; to link
two articles that already exist, use `link_translation({ id, translationOf })`.

## 5. After publishing: keeping stories right

- **Edits reach every channel.** A change to a live story's headline, deck,
  body, image or corrections updates its fediverse post (an `Update` of the
  Note) and its Telegram post automatically. Unpublishing or deleting a story
  takes those posts down too. There is nothing to do by hand.
- **Corrections:** for a factual error, fix the text with `update_article`, then
  `add_correction({ id, text })` with a plain statement of what was wrong
  ("An earlier version misstated the date of the vote."). Routine copy edits
  need no correction note.
- **Scheduling:** to publish later, create the story as a draft with a future
  `scheduledAt` (ISO time): `create_article({ …, draft: true, scheduledAt })`.
  It goes live on its own at that time. `update_article({ id, scheduledAt: null })`
  cancels it; `publish_article` publishes it now.
- **What readers follow:** `get_most_popular({ language, days })` lists the
  most read stories of an edition. Use it to choose follow-ups and which
  stories to translate.
- **Takedowns** (only with the `takedowns` scope): `list_takedowns({ status:
  "pending" })`, then `act_on_takedown` with `actioned` (and `apply`:
  `clear-hero-image` for a disputed photo, `unpublish` for the whole story) or
  `dismissed`, always with a `resolution` explaining why. The requester's
  details are personal data: never publish them.
- **History:** every change is recorded with its author (`list_revisions`); a
  bad edit can be rolled back with `restore_revision`.
