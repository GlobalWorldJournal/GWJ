import {
  authorForEdition,
  authorSlug,
  findWriterByName,
  findWriterBySlug,
  type Language,
} from '@gwj/shared-types';

/** Old profile links and links from other editions resolve to the public
 * byline used in this edition. An unknown slug remains a genuine 404. */
export function profileWriter(slug: string, lang: Language) {
  const writer = findWriterBySlug(slug.toLowerCase());
  if (!writer) return;
  return findWriterByName(authorForEdition(writer.name, lang));
}

/** Edition-relative paths for the language picker and both sets of alternates. */
export function profilePathForEdition(path: string, lang: Language): string {
  const slug = /^\/author\/([^/]+)\/?$/i.exec(path)?.[1];
  const writer = slug && profileWriter(slug, lang);
  return writer ? '/author/' + authorSlug(writer.name) : path;
}
