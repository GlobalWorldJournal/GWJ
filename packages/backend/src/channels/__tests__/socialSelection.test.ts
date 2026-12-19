import { describe, expect, it } from 'bun:test';
import { socialPublishingRules, socialSelection } from '../socialSelection';

const photo = { url: 'https://cdn.example.test/articles/photo.jpg' };
const story = { tags: ['Energía'], featured: 0, publishedAt: new Date() };
const config = {
  SOCIAL_PUBLISHING_RULES: {
    es: {
      threads: { tags: ['energía'], allowText: true },
      instagram: { tags: ['ENERGÍA'] },
    },
  },
};

describe('editorial selection', () => {
  it('keeps unconfigured languages and platforms on the original rules', () => {
    expect(socialSelection(config, 'en', 'threads').shouldPublish(story)).toBe(false);
    expect(
      socialSelection(config, 'en', 'instagram').shouldPublish({
        ...story,
        heroImage: photo,
        featured: 1,
      }),
    ).toBe(true);
    expect(socialSelection(config, 'es', 'threads').shouldPublish(story)).toBe(true);
    expect(socialSelection(config, 'es', 'instagram').shouldPublish(story)).toBe(false);
    expect(
      socialSelection(config, 'es', 'instagram').shouldPublish({ ...story, heroImage: photo }),
    ).toBe(true);
    expect(
      socialSelection(config, 'es', 'instagram-story').shouldPublish({
        ...story,
        heroImage: photo,
      }),
    ).toBe(false);
    const withStories = {
      SOCIAL_PUBLISHING_RULES: { es: { instagram: { tags: ['Energía'], stories: true } } },
    };
    expect(
      socialSelection(withStories, 'es', 'instagram-story').shouldPublish({
        ...story,
        heroImage: photo,
      }),
    ).toBe(true);
  });

  it('requires an explicit topic and a recent publication even for a featured article', () => {
    const { shouldPublish } = socialSelection(config, 'es', 'threads');
    const featured = { ...story, featured: 99, heroImage: photo };
    expect(shouldPublish({ ...featured, tags: ['Nueva Energía'] })).toBe(false);
    expect(shouldPublish({ ...featured, tags: [' Energi\u0301a '] })).toBe(true);
    expect(shouldPublish({ ...featured, firstPublishedAt: new Date(0) })).toBe(false);
    expect(shouldPublish({ ...featured, publishedAt: null })).toBe(false);
    const closed = { SOCIAL_PUBLISHING_RULES: { es: { threads: { tags: [] } } } };
    expect(socialSelection(closed, 'es', 'threads').shouldPublish(featured)).toBe(false);
  });

  it('fails closed on malformed or unexpectedly permissive policy values', () => {
    expect(socialPublishingRules.parse('')).toBeUndefined();
    expect(socialPublishingRules.parse('-')).toBeUndefined();
    for (const invalid of [
      '{',
      '{"xx":{}}',
      '{"es":{"threads":{"tags":["*"]}}}',
      '{"es":{"threads":{"tags":[" "],"allowText":"false"}}}',
      '{"es":{"instagram":{"tags":["Economía"],"allowText":true}}}',
      '{"es":{"threads":{"tags":["Economía"],"hoursUtc":[10,10]}}}',
      '{"es":{"threads":{"tags":["Economía"],"hoursUtc":[24,12]}}}',
    ])
      expect(socialPublishingRules.safeParse(invalid).success).toBe(false);
    expect(socialPublishingRules.parse(JSON.stringify(config.SOCIAL_PUBLISHING_RULES))).toEqual(
      config.SOCIAL_PUBLISHING_RULES,
    );
  });

  it('opens at the start hour and closes at the end, including overnight windows', () => {
    const policy = (hoursUtc: [number, number]) =>
      socialSelection(
        {
          SOCIAL_PUBLISHING_RULES: {
            es: {
              threads: { tags: ['Energía'], urgentTags: ['Alerta'], allowText: true, hoursUtc },
            },
          },
        },
        'es',
        'threads',
      );
    const overnight = policy([20, 4]);
    const opening = new Date('2026-12-31T20:00:00Z');
    const closing = new Date('2026-12-31T04:00:00Z');
    expect(overnight.deferUntil(story, opening)).toBeUndefined();
    expect(overnight.deferUntil(story, closing)).toEqual(opening);
    expect(overnight.deferUntil(story, new Date('2026-12-31T03:59:59Z'))).toBeUndefined();
    const day = policy([7, 20]);
    expect(day.deferUntil(story, opening)).toEqual(new Date('2027-01-01T07:00:00Z'));
    expect(day.deferUntil({ ...story, tags: ['Alerta', 'Energía'] }, opening)).toBeUndefined();
    expect(day.shouldPublish({ ...story, tags: ['Alerta'] })).toBe(false);
  });
});
