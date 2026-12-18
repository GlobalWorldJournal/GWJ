import {
  authorSlug,
  type Language,
  SUPPORTED_LANGUAGES,
  writersForEdition,
} from '@gwj/shared-types';

/** Profile URLs belong to a specific writer, even across editions. */
export function profileWriter(slug: string, lang: Language) {
  const key = slug.toLowerCase();
  return writersForEdition(lang).find((writer) => authorSlug(writer.name) === key);
}

/** Only a staff byline with an exact name match has a public profile. */
export function bylineWriter(name: string, lang: Language) {
  return writersForEdition(lang).find((writer) => writer.name === name);
}

/** Shared by the language picker and both sets of index alternates. */
export function indexEditions(path: string): readonly Language[] {
  const slug = /^\/author\/([^/]+)\/?$/i.exec(path)?.[1];
  return slug
    ? SUPPORTED_LANGUAGES.filter((lang) => profileWriter(slug, lang))
    : SUPPORTED_LANGUAGES;
}
