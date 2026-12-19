# Social publishing

## Prepare a story

1. Confirm the facts, headline, edition, image rights for social distribution, caption and alternative text. Check the crop especially closely for portraits, charts and images containing words.
2. Save the draft in the editor. Under **Search & Sharing**, use **Preview social card** to inspect the JPEG, then **Download JPEG** if needed. The preview requires an admin session, sends no post and stores no derivative on the CDN. Changes require a fresh save.
3. Use a concise title and a deck that adds context. Choose a positive **Featured** rank before publishing if the story deserves extra front-page prominence. The managed production service uses topic selection in English and Spanish. Check for topic rules on the destination before publishing. Selecting a story after publication does not send it retroactively.
4. Publish once. A connected account can send a post automatically, even if nobody opened the preview. Avoid manually posting the same story to that account. Later edits do not automatically replace confirmed Instagram or Threads posts. Check corrections on both the site and the destination.

The compositor crops a journal-hosted hero photo to 1080 × 1350. The GWJ mark, a contrast gradient and the measured Playfair Display headline are composited from the original assets. Extremely long titles may be shortened on the image. A missing hero skips photo distribution. Invalid downloads, undersized images or non-journal URLs fail closed. Use the editor to upload the photo to the journal first.

## Stories and other formats

For a new eligible article with a photo, the English and Spanish Instagram accounts with dedicated Unified Login credentials also receive a separate Story job. It becomes eligible ten minutes after publication. It requires a confirmed feed post on the same account and an article visible in that edition’s bio list. It skips articles that have reached 24 hours since publication. The 1080 × 1920 image directs readers to the bio. The API does not attach a link sticker. For early withdrawals, check the Story in Instagram as well as the feed and remove it there if still visible.

In **Preview social card**, check **Story** for the vertical crop and **Carousel** for the headline, context and reading prompt. A concise deck or complete lead sentence is needed for the context slide. **Reel** exports a silent 20-second MP4 on supported browsers. Check all three slides before downloading. Carousel and Reel exports stay private until an editor shares them separately. Reload the article after a version conflict so all slides use the same saved revision.

### Prepare a Threads conversation

After saving, click **Preview Threads draft** in **Search & Sharing**. Review the headline, edition URL, latest correction if present, deck and up to two opening paragraphs. The editor keeps each excerpt whole and shows a manual preparation notice if the thread cannot fit its per-post budget. **Download thread** saves numbered plain text locally, including on stories without a photo. Saving a different revision closes the preview. Confirm that the article is public and check the account for an automatic post before sharing any part of the draft.

### Prepare a Telegram digest

Open **Social deliveries** in the dashboard and choose **English digest** or **Resumen en español**. The editor selects three to five stories from the latest 30 public articles in that edition, prioritizing different sections. Only first publications within the past 24 hours qualify. Each entry links to the full article and flags recorded corrections. The download expires after 15 minutes or when the oldest included story leaves the 24-hour window, whichever comes first. Refresh to check for changes before sharing. Downloading the draft sends nothing. The existing Telegram bot continues to handle individual alerts.

### Check a first Story after enabling a new edition

New eligible photos use the automatic queue. For a separately approved article that was already in the feed at activation, an operator can inspect one edition and one exact article revision from the deployed backend.

```sh
bun run src/channels/storyLaunchCli.ts inspect <en-or-es> <article-id> <updatedAt-UTC-ISO> --target-database=gwj
```

The command checks the account, the feed receipt, the bio list and Instagram's active Stories. For an approved first delivery only, if the result is `eligible`, replace `inspect` with `queue` and keep all other arguments unchanged. This creates one Story job for the normal worker. The article must be published, eligible for Stories, have a photo and be between ten minutes and 24 hours old. Any previous Story job or receipt for that article or an active Story on the account blocks the manual launch. This restriction on other active Stories applies only to this operator command.

After the dashboard confirms delivery, run `inspect` again. A `live` result means the receipt matches a media ID in Instagram's active Stories. The command only displays a permalink for the expected profile. If the check fails, inspect the dashboard and account before taking further action. Never republish the article to trigger a Story.

## Confirm deliveries

In the dashboard, open **Social deliveries**. The private report shows the latest job per article and channel from recent activity, up to 60 entries. It starts with the last 24 hours. Use **Include older deliveries** to review earlier entries. Filter by format and edition, then use **Refresh deliveries** to request a new snapshot. Times are UTC. A pending Story shows the earliest time the worker can try it. A retry has its own deadline. For 24 hours after confirmation, the account link opens that edition’s Instagram Stories. A Story removed early may no longer appear.

**Confirmed** means GWJ has a matching publication receipt. It cannot tell whether someone later deleted the post on the platform. For **Needs review**, check the destination before taking any action. A lost confirmation can follow a successful post. **Skipped** means the worker finished without a recorded publication. The report never sends or retries a post.

### Review corrections after distribution

When GWJ records a public correction, the Telegram worker edits the original text or photo message using the latest note and article link. If the full note exceeds the caption budget, only the correction label and link accompany the headline. The dashboard separately lists up to 60 confirmed English and Spanish Meta deliveries where the article was corrected after delivery began. Format and edition filters apply across all dates so a recent correction to an older story remains visible. Corrections recorded while a post was in progress can appear here even if the final text was already correct.

Open the linked article and profile to compare the current text, captions and image with the post. Handle corrections on Instagram and Threads directly, including Stories where relevant. The report does not track manual edits, deletions or acknowledgements. A row remains visible while the article and matching receipt exist and the correction is within the most recent 60 matches. The admin request uses `GET /api/admin/social/deliveries?corrections=1`. Earlier clients receive the original report when they omit the parameter.

## Reader engagement

In the dashboard, compare editions over 1, 7 or 28 days. Select **By source** to rank channels by active reads, or a daily view to examine a channel over time. Daily views include only UTC dates with recorded activity. Threads, Telegram and newsletter links include a source parameter. The Instagram bio list passes its source through site navigation. Search attribution depends on a recognized referrer. Sharing an article from the site still uses its clean URL.

An active read requires 30 seconds with the article body on screen in a focused tab and reaching its midpoint. Next stories count onward reading. Signup requests count accepted form submissions and may include existing subscribers. These aggregate events cannot measure unique readers or confirmed subscriptions. The report starts at deployment, excludes known bots and honors Do Not Track and Global Privacy Control. Compare complete days and check the number of opens before interpreting changes in rates.

## Profile artwork

| Platform | Dark map | Light map | White |
| --- | --- | --- | --- |
| X, 1500 × 500 | [Atlas](brand/covers/GWJ-X-Atlas.png) | [Paper](brand/covers/GWJ-X-Paper.png) | [Classic](brand/covers/GWJ-X-Classic.png) |
| Facebook, 1640 × 720 | [Atlas](brand/covers/GWJ-Facebook-Atlas.png) | [Paper](brand/covers/GWJ-Facebook-Paper.png) | [Classic](brand/covers/GWJ-Facebook-Classic.png) |

Use the [profile monogram](https://globalworldjournal.com/brand/avatar.png) for both editions. The production build serves the [Facebook cover](https://globalworldjournal.com/brand/facebook-cover.png) and [X banner](https://globalworldjournal.com/brand/x-cover.png) directly from the Atlas artwork above. The maps use [Natural Earth](https://www.naturalearthdata.com/) public-domain land outlines. Upload the platform-specific image with the masthead centered and check the profile photo overlap on a phone. These files do not change profiles.

## Link in bio

Instagram captions end with a short invitation to follow the link in the profile. In the Instagram app, open **Edit profile → Links → Add external link** and make the edition’s URL below the first link. Check that tapping it opens the matching stories. A web address typed into the bio or caption is plain text. Threads posts keep the direct article link.

Use https://globalworldjournal.com/instagram for the English [@globalworldjournal Instagram](https://www.instagram.com/globalworldjournal/) profile. Both this account and [@globalworldjournal on Threads](https://www.threads.com/@globalworldjournal) belong to the English edition. Use the unsuffixed credentials for these accounts only. The Spanish edition uses [@gwj_es on Instagram](https://www.instagram.com/gwj_es/) and [@gwj_es on Threads](https://www.threads.com/@gwj_es). Keep the grants and IDs separate even when both Pages belong to the same business portfolio.

| Edition | Bio URL | Environment variable suffix |
| --- | --- | --- |
| English | https://globalworldjournal.com/instagram | none |
| Spanish | https://globalworldjournal.com/es/instagram | `_ES` |
| French | https://globalworldjournal.com/fr/instagram | `_FR` |

The page lists up to 24 recent Instagram deliveries recorded by GWJ with a media ID and a still-published article in the same edition. It excludes pending deliveries and withdrawals. It links to the current articles and uses their current photos. Manual posts, changes in the Instagram app and pinned positions are outside this feed. With no matching posts it offers the edition front page. The page is excluded from indexing. The article remains the canonical search destination.

## Connect one edition at a time

Use the suffixes above on account IDs, tokens and Threads switches. Keep secrets in the GWJ secret manager. Do not put tokens in GitHub, chat, tickets, logs, client code or Terraform variables.

- **Portfolio-based Instagram publishing (EN and ES)** uses [Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started). Connect the GWJ app to the newspaper's business portfolio. Select one professional profile per authorization, including `instagram_basic` and `instagram_content_publish`. Skip ad accounts. Store each business integration system user token as `INSTAGRAM_ACCESS_TOKEN` and its assigned Instagram account's numeric `id` as `INSTAGRAM_ACCOUNT_ID` (add `_ES` to both for Spanish). Check `/me/assigned_instagram_accounts?fields=id,username` for each token. Meta can return both profiles even after separate authorizations. The worker accepts a single matching account or the exact English and Spanish pair when both have dedicated Unified Login grants. It requires the configured numeric ID and username for every returned account and rejects duplicates, unknown profiles and incomplete lists. The destination always comes from the article edition, regardless of list order. The ID returned by `/me` belongs to the system user. Keep the business and configuration IDs with the provisioning record for renewal. A failed Unified Login check never retries through Facebook Page credentials. To disable Instagram, check for legacy grants as well. For Unified Login deliveries, remove posts in Instagram itself and reconcile pending withdrawals in GWJ. Automatic removal requires the Page-based flow below.
- **Page-based Instagram publishing** uses [Instagram API with Facebook Login](https://developers.facebook.com/documentation/instagram-platform/content-publishing/). Link the professional account to the corresponding Facebook Page. Set `INSTAGRAM_ACCOUNT_ID` to the numeric Instagram account ID and `INSTAGRAM_PAGE_TOKEN` (Spanish uses `INSTAGRAM_PAGE_TOKEN_ES`) to that Page's token with the required app permissions, including `instagram_basic`, `instagram_content_publish` and `pages_read_engagement`. This pair enables publishing. This dedicated grant does not activate the Facebook publisher. Keep existing Facebook credentials unchanged. For legacy deployments, each edition falls back to its own Facebook Page token. French uses its own suffixed Facebook Page token. For [withdrawals](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/), supply `INSTAGRAM_DELETE_USER_TOKEN`, a Facebook User grant with `instagram_basic`, `instagram_manage_contents` and access to that Page. Without that grant, an attempted withdrawal remains unresolved and needs attention.
- **Threads** uses an independent [Threads authorization](https://developers.facebook.com/documentation/threads/posts) per edition with `threads_basic` and `threads_content_publish`. Read the app-specific numeric ID from `/me?fields=id,username` with the corresponding Threads credential. Business Suite can display a different ID. The current grants cover publishing only. Withdrawals require `threads_delete` or manual reconciliation. Set `THREADS_USER_ID` and `THREADS_ACCESS_TOKEN` and explicitly enable `THREADS_ENABLED=true` for that edition. The copy includes a direct article URL with source attribution, plus the deck when space permits. The first eligible editorial tag supplies the topic. The full URL is kept even if the copy must be shortened.
- Check the app's approved access, account roles and token expiry with Meta. Rotate grants before expiry and restart affected tasks to load changes. Renewal is manual. Use a designated test account before enabling an editorial account. Verify a successful publish and withdrawal there with approved test material. Do not run tests against live news profiles.
- Both integrations reject missing credentials and duplicate account configurations across active editions. A disabled channel does not backfill old stories. Test coverage uses simulated Meta calls and local PostgreSQL.
- X publishing is outside this release. No paid requests or credits are provisioned.

### Deployment controls

The app reads the variables in [the environment example](../.env.example). The [production policy](../packages/backend/src/channels/newsroomPolicy.ts) applies on release-stamped production builds when the variable is absent. It selects new articles by exact editorial tag in English and Spanish, independently of Featured rank. Accounts still require their own grants and switches. Instagram needs a photo. Threads can send a text post.

| Edition | Instagram and Stories, UTC | Threads, UTC | Immediate tags |
| --- | --- | --- | --- |
| English | 13:00–23:00 | 13:00–02:00 | Breaking News, Breaking |
| Spanish | 09:00–20:00 | 07:00–22:00 | Última hora, Urgente |

The end hour is exclusive. A Story also requires a confirmed feed receipt and the usual delay. To restore the former featured-with-photo selection, explicitly set the override to `{}` and roll out the service. Omitting the variable restores the versioned production rules. Local builds and unconfigured destinations keep the featured-with-photo selection.

To select by topic independently of front-page rank, set `SOCIAL_PUBLISHING_RULES` to a JSON object in the backend environment, or pass the same JSON string as Terraform variable `social_publishing_rules`. Use public editorial tags only. These rules contain no credentials. This example selects Spanish coverage of energy and English coverage of markets on their respective Threads accounts.

```json
{
  "es": {
    "threads": { "tags": ["Energía"], "allowText": true, "hoursUtc": [7, 22], "urgentTags": ["Última hora"] },
    "instagram": { "tags": ["Energía"], "stories": true, "hoursUtc": [9, 20] }
  },
  "en": {
    "threads": { "tags": ["Markets"], "hoursUtc": [13, 2] }
  }
}
```

- A rule replaces selection only for the named destination and edition. A story needs at least one exact tag match after trimming, Unicode normalization and case folding. Rules accept up to 20 tags, with no wildcards. An empty `tags` list suspends new posts for that destination. Omitting a destination restores the default. English and Spanish support topic selection. French keeps the default.
- Instagram always needs a photo. Under a topic rule, automatic Stories additionally require `stories: true` and the usual feed receipt. Threads can post just text and a link when the article has no hero photo and `allowText: true` is set. A broken photo still fails the job.
- Choose `hoursUtc` using the edition’s readership. Delivery can start at the first hour and stops before the second, including windows across midnight. Omitting the window allows all hours. Matching `urgentTags` bypasses the window only if the story already matches `tags`. Urgency preserves the Story delay, account verification and container checks.
- The worker checks eligibility before contacting Meta and on resumption. It discards unsubmitted containers when an article no longer qualifies. Under topic rules, stories stop qualifying 24 hours after first publication. A submitted post still requires reconciliation or withdrawal. Changes to tags and configuration do not backfill previous publications.
- Test a single edition first. Roll out the same rules to every worker and check pending jobs during the transition. Removing a rule restores featured-photo selection for future jobs. Use an empty list to pause selection while preserving withdrawal and reconciliation access.

In AWS, the standalone GWJ Terraform stack in [infra](../infra/README.md) provisions empty SecureString slots under `/gwj/` and injects them into the backend task. Review the plan and apply separately from the application rollout. The stack adopts the six existing English and Spanish social parameters by name. Both Threads editions are enabled by default. To pause both, set the following value and deploy the revised task definition.

```hcl
threads_editions = []
```

GitHub deploys code independently of Terraform and cannot write the secrets. Ensure every active task uses the new task definition after changing credentials or switches. To pause Threads, remove the relevant edition and roll out the new definition. Review in-flight jobs and withdrawals before removing access.

### Verify the English and Spanish accounts

An administrator can check the connections from the dashboard. The authenticated, uncached `GET /api/admin/social/status` reads the professional Instagram profile assigned to the business integration or linked to the Page, and checks the separate Threads profile. Each must match both the configured numeric ID and the edition’s username (`globalworldjournal` for English, `gwj_es` for Spanish). The response keeps the English results at the top level and adds a separate `es` object. No posts or uploads occur during this check. A verified identity does not prove the grant has publishing permission. Verify the first authorized delivery separately. The worker repeats this check before attempting a new English or Spanish delivery.

### Delivery and recovery

Publication creates a job in the existing outbox. The worker renders and stores a JPEG under `articles/social-cards/` for Meta to fetch. This prefix is covered by the existing S3 task role and CloudFront read policy for `articles/*`. The public link must serve the JPEG over HTTPS without a signed query or login. The card generator rejects card URLs as source photos to avoid overlaying two headlines.

The worker records the container, waits for `FINISHED` and marks the attempt before sending the final publish request. Pending progress is private. Failed jobs retry with backoff up to eight attempts.

If confirmation is lost, check the destination and the corresponding `channel_jobs` and `article_channel_posts` records. Instagram stops for manual reconciliation. Threads only requests the existing ID again when the original container reports `PUBLISHED`, following [Meta's recovery guidance](https://developers.facebook.com/documentation/threads/troubleshooting). Verify the account, language, article and actual media ID before resolving any failed delivery. Never clear a pending reference or republish blindly. Verify withdrawals on the platform. A failed or ambiguous removal needs editorial follow-up.

### Threads timing and incident review

After Threads creates the text or image container, the worker stores its ID and releases the job until at least 30 seconds have elapsed from the creation response. The dashboard shows this as pending. The next worker checks the account and article again. It publishes only once the container is ready. See [Meta’s publishing guide](https://developers.facebook.com/documentation/threads/posts/).

A request rejected at the final publish step can leave a submitted checkpoint. **Do not resume after an ambiguous timeout, an unknown outcome, an authentication problem or a moderation decision.** Check the provider response, the correct public profile and the original job. A confirmed rejection at the publish step, a verified operator and an article still approved for distribution are required for manual recovery.

The backend image includes an operator command for one pending delivery. Run it on the deployed GWJ backend, following the existing one-shot procedure. Substitute the exact edition, article and job under review.

```sh
bun run src/channels/reviewThreadsCli.ts inspect <en-or-es> <article-id> <job-id> --target-database=gwj
```

Inspection is read-only. It verifies the destination, checks the original container twice and checks the account timeline. Stop unless the result is `eligible`. If `updated` is true, review the latest saved headline, article and photograph. Only after verifying the original HTTP 400 rejection, absence of any later post and approval to deliver the current revision, run the same command with `resume-rejected-400` instead of `inspect`. This repeats the checks and releases the same job without resetting its attempt counter. It cannot enqueue other articles or channels. A result of `resumed` requires a subsequent publication receipt. Check **Social deliveries** and the actual profile.

### Check the live configuration without posting

Run **Check distribution accounts** from the main branch in GitHub Actions after the backend rollout finishes. The one-shot uses the running service definition. Check its release against the backend health check. The output lists configured destinations, the number of topics by edition, and read-only verification results from Instagram and Threads. The diagnostic section distinguishes connection failures from provider rejections, unexpected responses and invalid portfolio assignments. Only numeric provider codes and fixed reason labels are included. Telegram verification checks the bot's own administrator status and permission to publish in both channels. The latest Meta jobs are summarized by outcome with the most recent confirmed time in the sample and the number of posts affected by editorial corrections. This check sends no posts. A successful identity check does not guarantee future delivery.
