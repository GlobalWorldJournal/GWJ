import { describe, expect, it } from 'bun:test';
import {
  authorSlug,
  fediUsername,
  findWriterByFediUsername,
  findWriterByName,
  writerAvatarPath,
  WRITERS,
} from '../writers';

describe('fediUsername', () => {
  it('produces a bare lowercase [a-z0-9] handle for the required cases', () => {
    expect(fediUsername('Eleanor Vance')).toBe('eleanorvance');
    expect(fediUsername('Ji-ho Park')).toBe('jihopark');
    expect(fediUsername('J. P. Sutherland')).toBe('jpsutherland');
    expect(fediUsername('Lucía Ferrer')).toBe('luciaferrer');
    expect(fediUsername('Margaret Holloway')).toBe('margaretholloway');
  });

  it('strips every non-alphanumeric (spaces, hyphens, dots, accents)', () => {
    expect(fediUsername('Sofia Marchetti')).toBe('sofiamarchetti');
    expect(fediUsername('Yuki Tanaka')).toBe('yukitanaka');
    expect(fediUsername('Amara Diallo')).toBe('amaradiallo');
    expect(fediUsername(fediUsername('Eleanor Vance'))).toBe('eleanorvance'); // idempotent on a clean token
  });

  it('every roster writer yields a unique, non-empty fedi username', () => {
    const seen = new Set<string>();
    for (const writer of WRITERS) {
      const username = fediUsername(writer.name);
      expect(username).toMatch(/^[a-z0-9]+$/);
      expect(seen.has(username)).toBe(false);
      seen.add(username);
    }
    expect(seen.size).toBe(WRITERS.length);
  });
});

describe('writerAvatarPath', () => {
  it('is a CDN-relative path keyed by the fedi username', () => {
    expect(writerAvatarPath('Eleanor Vance')).toBe('writers/eleanorvance.png');
    expect(writerAvatarPath('J. P. Sutherland')).toBe('writers/jpsutherland.png');
  });
});

describe('writer lookups', () => {
  it('finds a writer by exact display name and by fedi username', () => {
    expect(findWriterByName('Eleanor Vance')?.name).toBe('Eleanor Vance');
    expect(findWriterByFediUsername('eleanorvance')?.name).toBe('Eleanor Vance');
    expect(findWriterByName('Not A Writer')).toBeUndefined();
    expect(findWriterByFediUsername('nobody')).toBeUndefined();
  });

  it('authorSlug stays the hyphenated WEB slug (distinct from fediUsername)', () => {
    expect(authorSlug('Eleanor Vance')).toBe('eleanor-vance');
    expect(fediUsername('Eleanor Vance')).toBe('eleanorvance');
  });
});

import { CATEGORIES } from '../category';
import {
  writersForEdition,
  authorForEdition,
  authorForStory,
  storedAuthorsForStory,
  writersForCategory,
  pickWriter,
  findWriterBySlug,
} from '../writers';
describe('edition pen names', () => {
  it('retains the international staff, categories and rotation, including the default edition', () => {
    const international = writersForEdition('en');
    expect(international).toHaveLength(18);
    expect(writersForEdition('fr')).toEqual(international);
    const spain = writersForEdition('es');
    expect(spain.length).toBe(international.length);
    expect(new Set(spain.map((w) => w.name)).size).toBe(spain.length);
    for (const beat of CATEGORIES) {
      expect(writersForCategory(beat, 'es').length).toBeGreaterThan(1);
      for (const seed of ['', 'Resumen de mercados', 'La reunión de los ministros de la UE']) {
        const current = pickWriter(beat, seed);
        expect(pickWriter(beat, seed, 'fr')).toEqual(current);
        expect(pickWriter(beat, seed, 'es').name).toBe(authorForEdition(current.name, 'es'));
        expect(pickWriter(beat, seed, 'es').beats).toEqual(current.beats);
      }
    }
  });
  it('keeps archive mappings stable, known, reversible and idempotent', () => {
    for (const { name } of writersForEdition('en')) {
      const spanish = authorForEdition(name, 'es');
      expect(authorForEdition(spanish, 'en')).toBe(name);
      expect(authorForEdition(spanish, 'es')).toBe(spanish);
      expect(findWriterBySlug(authorSlug(spanish))?.name).toBe(spanish);
      expect(writersForEdition('es').some((w) => w.name === spanish)).toBe(true);
    }
    expect(authorForEdition('Agencias', 'es')).toBe('Agencias');
  });
  it('partitions every historical byline by edition and section, including guest contributors', () => {
    for (const language of ['en', 'fr', 'es'] as const) {
      for (const beat of CATEGORIES) {
        const eligible = writersForCategory(beat, language);
        expect(eligible.length).toBeGreaterThan(1);
        for (const { name, beats } of WRITERS) {
          expect(beats).toHaveLength(1);
          const visible = authorForStory(name, beat, language);
          expect(eligible.some((w) => w.name === visible)).toBe(true);
          expect(authorForStory(visible, beat, language, 'Retitled')).toBe(visible);
          expect(storedAuthorsForStory(visible, beat, language)).toContain(name);
          if (!eligible.some((w) => w.name === name))
            expect(storedAuthorsForStory(name, beat, language)).toEqual([]);
          else
            expect(
              storedAuthorsForStory(name, beat, language).every(
                (stored) => authorForStory(stored, beat, language) === name,
              ),
            ).toBe(true);
        }
        expect(authorForStory('Autora invitada', beat, language)).toBe('Autora invitada');
        expect(storedAuthorsForStory('Autora invitada', beat, language)).toEqual([
          'Autora invitada',
        ]);
      }
    }
  });
  it('recognises typed staff spellings on write without partial matches to a contributor', () => {
    for (const writer of WRITERS) {
      expect(
        authorForStory(
          ' ' + writer.name.normalize('NFD').toUpperCase() + ' ',
          writer.beats[0],
          writer.edition ?? 'en',
          'Title',
        ),
      ).toBe(writer.name);
    }
    expect(authorForStory('Ji‑ho  Park', 'Markets', 'es', 'Title')).toBe('Biel Ferrando');
    expect(authorForStory('Lucia Ferrer', 'Politics', 'es', 'Title')).toBe('Lucía Ferrer');
    expect(authorForStory('jP Sutherland', 'Opinion', 'en', 'Title')).toBe('J. P. Sutherland');
    expect(authorForStory('Clara Valdes', 'Politics', 'es', 'Title')).toBe(
      pickWriter('Politics', 'Title', 'es').name,
    );
    expect(authorForStory('Clara Valdés Vidal', 'Politics', 'es', 'Title')).toBe(
      'Clara Valdés Vidal',
    );
  });
  it('keeps technology, international and politics reporters on separate desks', () => {
    expect(writersForCategory('Politics', 'es').map((w) => w.name)).toEqual([
      'Pablo Arrieta',
      'Lucía Ferrer',
      'Álvaro Cifuentes',
    ]);
    expect(writersForCategory('Tech', 'es').map((w) => w.name)).toEqual([
      'Clara Valdés',
      'Diego Montalbán',
      'Nerea Salcedo',
    ]);
    expect(writersForCategory('World', 'es').map((w) => w.name)).toEqual([
      'Marina Ledesma',
      'Santiago Arbeláez',
    ]);
    expect(storedAuthorsForStory('Nathan Cole', 'Politics', 'es')).toEqual([]);
    expect(storedAuthorsForStory('Álvaro Cifuentes', 'Politics', 'es')).toContain('Nathan Cole');
  });
});
