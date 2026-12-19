import { expect, test } from 'bun:test';
import { ArticleUpdateSchema } from '@gwj/shared-types';
import {
  planReview,
  reviewCommand,
  reviewFile,
  reviewPackage,
  selectReview,
  type Review,
} from '../review';

const rows = reviewPackage.parse(await Bun.file(reviewFile).json());
const [first] = rows;
const notice = 'Texto de la noticia.\n\n**Corrección.** Una versión anterior confundió dos fechas.';
function current(row: Review) {
  return {
    id: row.id,
    title: row.originalTitle,
    updatedAt: row.updatedAt,
    language: row.language,
    status: 'published' as const,
    body: row.correction === null ? notice : 'Texto de la noticia.',
  };
}

test('the reviewed package plans exactly five edits and three existing notices', () => {
  expect(rows).toHaveLength(8);
  expect(rows.filter((row) => row.correction === null)).toHaveLength(3);
  for (const row of rows) {
    const plan = planReview(row, current(row));
    expect(ArticleUpdateSchema.strict().parse(plan)).toEqual(plan);
    expect(plan.expectedUpdatedAt).toBe(row.updatedAt);
    if (row.correction === null) {
      expect(plan).toEqual({ body: notice, expectedUpdatedAt: row.updatedAt });
    } else {
      expect(plan.correction?.text).toBe(row.correction);
      expect(plan.title).toBe(row.patch.title);
      if (row.originalTitle.includes('Epstein')) {
        expect(plan.heroImage).toBeNull();
        expect(plan.seo?.ogImage).toBe('');
      } else expect(plan.heroImage).toBeUndefined();
    }
  }
});

test('check is the default, apply takes one known id and an explicit target', () => {
  const { id } = first;
  const target = '--target-database=gwj';
  expect(reviewCommand([]).mode).toBe('check');
  expect(reviewCommand([id])).toEqual({ mode: 'check', stdin: false, id });
  expect(reviewCommand(['--stdin', id])).toEqual({ mode: 'check', stdin: true, id });
  expect(reviewCommand(['--apply', id, target])).toEqual({ mode: 'apply', stdin: false, id });
  expect(selectReview(rows, id)).toBe(first);
  expect(() => selectReview(rows, '0'.repeat(24))).toThrow();
  for (const args of [
    ['--apply'],
    ['--apply', id],
    ['--apply', id, '--target-database=test'],
    ['--apply', 'all', target],
    ['--apply', id, id, target],
    ['--apply', id, target, id],
    [id, id],
    ['--stdin', '--all'],
  ])
    expect(() => reviewCommand(args)).toThrow();
});

test('rejects ambiguous ids, edits without corrections, and fields unrelated to copy', () => {
  expect(() => reviewPackage.parse([first, first])).toThrow();
  expect(() => reviewPackage.parse([{ ...first, correction: null }])).toThrow();
  expect(() => reviewPackage.parse([{ ...first, patch: {} }])).toThrow();
  for (const key of [
    'status',
    'slug',
    'author',
    'translationOf',
    'expectedUpdatedAt',
    'correction',
    'language',
  ]) {
    expect(() =>
      reviewPackage.parse([{ ...first, patch: { ...first.patch, [key]: 'draft' } }]),
    ).toThrow();
  }
});

test('every reviewed field must still match and revisions must preserve old notices', () => {
  const live = current(first);
  for (const mismatch of [
    { id: '0'.repeat(24) },
    { title: `${live.title} ` },
    { language: 'en' as const },
    { updatedAt: new Date(Date.parse(live.updatedAt) + 1).toISOString() },
    { status: 'draft' as const },
    { body: notice },
  ]) {
    expect(() => planReview(first, { ...live, ...mismatch })).toThrow();
  }
  for (const row of rows.filter((r) => r.correction === null))
    expect(() => planReview(row, { ...current(row), body: 'No hay nota de cierre.' })).toThrow();
  const [conflict] = reviewPackage.parse([{ ...first, patch: { ...first.patch, body: notice } }]);
  expect(() => planReview(conflict, live)).toThrow();
  const [wrong] = reviewPackage.parse([
    { ...first, correction: 'The article was updated and the previous headline was wrong.' },
  ]);
  expect(() => planReview(wrong, live)).toThrow();
});
