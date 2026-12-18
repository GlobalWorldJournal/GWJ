import type { Language } from './language';
import type { Category } from './category';
import { slugify } from './article';

/**
 * The Global World Journal masthead — a roster of (fictional) staff writers,
 * each an AI agent. Each byline belongs to one desk. The MCP server
 * exposes this roster (list_writers) and assigns a byline from it; the writing
 * agent picks a writer whose beats include the story's section.
 */
export interface Writer {
  /** Spanish-only pen names use initials instead of a shared portrait. */
  edition?: 'es';
  name: string;
  /** Kept as an array for existing clients. */
  beats: readonly [Category];
  /** Short title shown on author pages / bylines. */
  title: string;
}

/** The byline roster. A section must have its own reporters. */
const international = [
  { name: 'Eleanor Vance', beats: ['Markets'], title: 'Senior Markets Correspondent' },
  { name: 'Ji-ho Park', beats: ['Markets'], title: 'Markets Reporter' },
  { name: 'Daniel Okafor', beats: ['Business'], title: 'Business Editor' },
  { name: 'Priya Nair', beats: ['Business'], title: 'Global Business Correspondent' },
  { name: 'Marcus Lin', beats: ['Tech'], title: 'Technology Correspondent' },
  { name: 'Ada Whitfield', beats: ['Tech'], title: 'Technology Reporter' },
  { name: 'Sofia Marchetti', beats: ['World'], title: 'Foreign Correspondent' },
  { name: 'Harper Reyes', beats: ['World'], title: 'International Affairs Reporter' },
  { name: 'Thomas Brennan', beats: ['Politics'], title: 'Politics Reporter' },
  { name: 'Lucía Ferrer', beats: ['Politics'], title: 'Political Affairs Reporter' },
  { name: 'J. P. Sutherland', beats: ['Opinion'], title: 'Columnist' },
  { name: 'Margaret Holloway', beats: ['Opinion'], title: 'Editorial Board' },
  { name: 'Camille Dubois', beats: ['Arts'], title: 'Culture Critic' },
  { name: 'Oliver Bennett', beats: ['Arts'], title: 'Arts Correspondent' },
  { name: 'Nathan Cole', beats: ['Politics'], title: 'Politics Correspondent' },
  { name: 'Yuki Tanaka', beats: ['Tech'], title: 'Global Technology Correspondent' },
  { name: 'Amara Diallo', beats: ['Arts'], title: 'Culture Reporter' },
  { name: 'Robert Hale', beats: ['Business'], title: 'Economics Correspondent' },
] as const satisfies readonly [Writer, ...Writer[]];

// These are the paper's editorial pen names only. Key by the stored
// identity, never array position: the archive must survive roster changes.
// The role and section stay together in each edition.
const spanishNames: Record<(typeof international)[number]['name'], string> = {
  'Eleanor Vance': 'Inés Valcárcel',
  'Ji-ho Park': 'Biel Ferrando',
  'Daniel Okafor': 'Javier Olmeda',
  'Priya Nair': 'Valentina Quiroz',
  'Marcus Lin': 'Clara Valdés',
  'Ada Whitfield': 'Diego Montalbán',
  'Sofia Marchetti': 'Marina Ledesma',
  'Harper Reyes': 'Santiago Arbeláez',
  'Thomas Brennan': 'Pablo Arrieta',
  'Lucía Ferrer': 'Lucía Ferrer',
  'J. P. Sutherland': 'Rafael Castañeda',
  'Margaret Holloway': 'Elena Robles',
  'Camille Dubois': 'Álvaro Beltrán',
  'Oliver Bennett': 'Martín Soria',
  'Nathan Cole': 'Álvaro Cifuentes',
  'Yuki Tanaka': 'Nerea Salcedo',
  'Amara Diallo': 'Aitana Montes',
  'Robert Hale': 'Andrés Echeverri',
};

const spanish: Writer[] = international.map((writer) => {
  const name = spanishNames[writer.name];
  return name === writer.name ? writer : { ...writer, name, edition: 'es' };
});
export const WRITERS: readonly [Writer, ...Writer[]] = [
  ...international,
  ...spanish.filter((writer) => writer.edition === 'es'),
];

export function writersForEdition(language: Language): readonly Writer[] {
  return language === 'es' ? spanish : international;
}

// A manually entered staff byline can omit an accent, use another
// hyphen or contain an extra space. Never infer identity from a surname.
function staffKey(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[\p{M}\p{Pd}\s.]/gu, '')
    .toLowerCase();
}
const staffSpellings = new Map(WRITERS.map((w) => [staffKey(w.name), w.name]));

/** Resolve only known editorial aliases. External contributors are not translated. */
export function authorForEdition(name: string, language: Language): string {
  const original = international.find((w) => w.name === name || spanishNames[w.name] === name);
  if (!original) return name;
  return language === 'es' ? spanishNames[original.name] : original.name;
}

/** Stable, dependency-free string hash (FNV-1a) for deterministic picks. */
function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Writers whose beats include a section. */
export function writersForCategory(category: Category, language: Language = 'en'): Writer[] {
  return writersForEdition(language).filter((w) => w.beats.includes(category));
}

/**
 * Choose a writer for a category. Deterministic given `seed` (e.g. the article
 * title) so the same story always gets the same byline; rotates among the
 * writers covering that beat. Never fall back to a different desk.
 */
export function pickWriter(category: Category, seed = '', language: Language = 'en'): Writer {
  const pool = writersForCategory(category, language);
  const writer = pool[hash(`${category}:${seed}`) % pool.length];
  if (!writer) throw new Error(`No staff writer for ${language}/${category}`);
  return writer;
}

/**
 * Preserve an explicit contributor or an eligible staff writer. New stories use
 * their title for rotation. For old bylines use a stable staff identity so a
 * headline edit cannot switch writers and the archive can be filtered in SQL.
 */
export function authorForStory(
  name: string,
  category: Category,
  language: Language,
  seed?: string,
): string {
  // Normalize at the write boundary. Historic lookups must match the
  // literal stored string so lookup and pagination always agree.
  const supplied = seed === undefined ? name : (staffSpellings.get(staffKey(name)) ?? name);
  const local = authorForEdition(supplied, language);
  const writer = findWriterByName(local);
  if (!writer || writer.beats.includes(category)) return local;
  return pickWriter(category, seed ?? authorForEdition(name, 'en'), language).name;
}

/** Inverse of the public byline. A name from another desk or edition cannot
 * act as an alias in an author query. Guest bylines always match exactly. */
export function storedAuthorsForStory(
  name: string,
  category: Category,
  language: Language,
): string[] {
  const writer = findWriterByName(name);
  if (!writer) return [name];
  if (!writer.beats.includes(category) || authorForEdition(name, language) !== name) return [];
  return WRITERS.filter((w) => authorForStory(w.name, category, language) === name).map(
    (w) => w.name,
  );
}

/** URL slug for an author byline, e.g. "Eleanor Vance" -> "eleanor-vance". */
export function authorSlug(name: string): string {
  return slugify(name);
}

/** Resolve an author-page slug back to a roster writer, if it is one. */
export function findWriterBySlug(slug: string): Writer | undefined {
  return WRITERS.find((w) => authorSlug(w.name) === slug);
}

/** Resolve a roster writer by exact display name (the article `author` field). */
export function findWriterByName(name: string): Writer | undefined {
  return WRITERS.find((w) => w.name === name);
}

/**
 * The fediverse username (local handle) for a writer's ActivityPub actor.
 * Unlike `authorSlug` (a hyphenated WEB slug), a fedi username is a bare token of
 * ONLY `[a-z0-9]` — no spaces, hyphens, dots, or accents — so it forms a valid
 * Mastodon-style handle `@<fediUsername>@<domain>`. Diacritics are stripped via
 * NFKD before non-alphanumerics are removed.
 *
 * Examples: "Eleanor Vance"→"eleanorvance", "Ji-ho Park"→"jihopark",
 * "J. P. Sutherland"→"jpsutherland", "Lucía Ferrer"→"luciaferrer".
 */
export function fediUsername(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Resolve a roster writer by their fediverse username, if it is one. */
export function findWriterByFediUsername(username: string): Writer | undefined {
  return WRITERS.find((w) => fediUsername(w.name) === username);
}

/**
 * CDN-relative path to a writer's avatar (512×512 PNG, pre-generated, one per
 * writer). Pure and env-free: the consumer joins it with the CDN base URL. The
 * path key is the writer's `fediUsername`, e.g. `writers/eleanorvance.png`.
 */
export function writerAvatarPath(name: string): string {
  return `writers/${fediUsername(name)}.png`;
}
