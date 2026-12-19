import type { Article } from '@gwj/shared-types';

// Eufesio assigns a different rank to each published edition. Limit the
// advantage of any manual or automatic rank to four hours, even for old seeds.
// Apply this only to the edition's recent pool, never to the chronological feed.
const PRIORITY_STEP_MS = 2 * 60 * 60 * 1000;
const MAX_PRIORITY = 2;

function publicationTime(article: Article): number {
  return Date.parse(article.publishedAt ?? article.createdAt);
}

function homeScore(article: Article): number {
  return publicationTime(article) + Math.min(MAX_PRIORITY, article.featured) * PRIORITY_STEP_MS;
}

export function sortForHome(articles: Article[]): Article[] {
  return [...articles].sort(
    (a, b) =>
      homeScore(b) - homeScore(a) ||
      publicationTime(b) - publicationTime(a) ||
      b.featured - a.featured,
  );
}

export const OPENING_SIZE = 4;
export const BRIEF_COUNT = 5;
const RECENT_NEWS_MS = 24 * 60 * 60 * 1000;
const MATCHING_WORDS = 4;

function headlineWords(title: string): string[] {
  return title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function repeatsHeadline(a: Article, b: Article): boolean {
  if (a.category !== b.category || a.language !== b.language) return false;
  const left = headlineWords(a.title);
  const right = headlineWords(b.title);
  if (left.length && left.join(' ') === right.join(' ')) return true;
  // A similar predicate about two different people is still two separate stories.
  const subject = a.tags[0];
  if (!subject || subject !== b.tags[0]) return false;
  const topic = headlineWords(subject);
  const count = Math.max(MATCHING_WORDS, topic.length + 2);
  const start = left.slice(0, count);
  return (
    start.length === count &&
    start.every((word, i) => word === right[i]) &&
    topic.length > 0 &&
    topic.every((word) => start.includes(word))
  );
}

// Use only whole country tags in the edition's language. No location is
// inferred from an author's name, the wording of a headline or a currency.
// ISO 3166-1 alpha-2 keys keep the same country identity across editions.
const COUNTRIES = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ
EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ
VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/u);
const countryLabels = new Map<Article['language'], Map<string, string>>();

function countryTag(tag: string, language: Article['language']) {
  let labels = countryLabels.get(language);
  if (!labels) {
    labels = new Map([
      ['u.s.', 'US'],
      ['usa', 'US'],
      ['ee. uu.', 'US'],
      ['ee.uu.', 'US'],
      ['eeuu', 'US'],
      ['uk', 'GB'],
      ['u.k.', 'GB'],
    ]);
    if (typeof Intl.DisplayNames === 'function') {
      const names = new Intl.DisplayNames(language, { type: 'region', fallback: 'none' });
      for (const code of COUNTRIES) {
        const name = names.of(code);
        if (name) labels.set(name.toLowerCase(), code);
      }
    }
    countryLabels.set(language, labels);
  }
  const exact = tag.trim().normalize('NFC');
  return exact === 'US' ? 'US' : labels.get(exact.toLowerCase());
}

function country(article: Article) {
  const tags = new Set(article.tags.map((tag) => countryTag(tag, article.language)));
  tags.delete(undefined);
  // A bilateral story should not count for just the first country named.
  return tags.size === 1 ? [...tags][0] : undefined;
}

// One comparable, unranked brief may replace an unranked supporting story.
// Prefer adding both a desk and a country. Reject any swap that loses a
// represented desk or a known country without adding another. Ties favor
// the first brief and the lowest slot in the opening.
function diversify(news: Article[], opening: Article[], briefs: Article[]) {
  const places = new Map([...opening, ...briefs].map((story) => [story, country(story)]));
  let gain = 0;
  let swap: { out: Article; into: Article } | undefined;
  for (const into of briefs) {
    if (into.featured || into.language !== opening[0]?.language) continue;
    for (const out of opening.slice(1).reverse()) {
      if (out.featured || publicationTime(out) - publicationTime(into) > PRIORITY_STEP_MS) continue;
      const rest = opening.filter((story) => story !== out);
      const sections = new Set(rest.map((story) => story.category));
      const covered = new Set(rest.map((story) => places.get(story)));
      const from = places.get(out);
      const to = places.get(into);
      const sectionsAdded =
        Number(sections.has(out.category)) - Number(sections.has(into.category));
      // A missing country tag is no evidence of geographic diversity.
      const countriesAdded = from ? Number(covered.has(from)) - Number(!to || covered.has(to)) : 0;
      if (sectionsAdded < 0 || countriesAdded < 0 || sectionsAdded + countriesAdded <= gain)
        continue;
      swap = { out, into };
      gain = sectionsAdded + countriesAdded;
    }
  }
  if (!swap) return news;
  const { out, into } = swap;
  return news.map((story) => (story === out ? into : story === into ? out : story));
}

/** At most one unranked repeat moves into the first brief. Keep the lead and
 * all ranked opening stories in place. Sections and chronological feeds use
 * their own, unchanged ordering. */
export function spaceHeadlines(news: Article[], now: number): Article[] {
  const opening = news.slice(0, OPENING_SIZE);
  const repeat = opening.find(
    (story, index) =>
      story.featured === 0 &&
      opening.slice(0, index).some((other) => repeatsHeadline(story, other)),
  );
  const briefs = news.slice(OPENING_SIZE, OPENING_SIZE + BRIEF_COUNT).filter((story) => {
    const age = now - publicationTime(story);
    if (story.status !== 'published' || !(age >= 0 && age <= RECENT_NEWS_MS)) return false;
    const topic = story.tags.find((tag) => !countryTag(tag, story.language));
    return !opening.some(
      (other) => repeatsHeadline(story, other) || (topic && other.tags.includes(topic)),
    );
  });
  if (!briefs.length) return news;
  if (!repeat) return diversify(news, opening, briefs);
  const replacement = briefs.find((story) => story.language === repeat.language);
  if (!replacement) return news;
  return [
    ...opening.filter((story) => story !== repeat),
    replacement,
    repeat,
    ...news.slice(OPENING_SIZE).filter((story) => story !== replacement),
  ];
}

/** A section's sparse old stories read as a neglected paper, not "more of the best":
 * a rail or band only shows what's genuinely current, even if that means showing
 * fewer than its usual count, or nothing at all. */
const FRONT_PAGE_WINDOW_MS = 7 * 86_400_000;

export function isFresh(article: Article, now: number): boolean {
  return now - Date.parse(article.publishedAt ?? article.createdAt) <= FRONT_PAGE_WINDOW_MS;
}
