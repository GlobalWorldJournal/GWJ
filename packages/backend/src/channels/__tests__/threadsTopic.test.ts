import { describe, expect, it } from 'bun:test';
import { threadsTopic } from '../threadsChannel';

describe('Threads topics', () => {
  it('preserves editorial order, accents and the meaning of the first valid tag', () => {
    expect(threadsTopic(['S&P 500', 'U.S.', 'Banco   de Japón', 'Tokio'], 'El yen sube')).toBe(
      'Banco de Japón',
    );
    expect(threadsTopic(['e\u0301conomie'], 'Les marchés')).toBe('économie');
    expect(threadsTopic(['x'.repeat(50)], 'News')).toHaveLength(50);
  });
  it('skips invalid tags and leaves an existing in-text tag alone', () => {
    expect(threadsTopic(['Tech'], 'Analysis of #AI')).toBeUndefined();
    expect(
      threadsTopic(['', '#AI', '500', 'https://example.test', 'x'.repeat(51)], 'News'),
    ).toBeUndefined();
    expect(threadsTopic([], 'News')).toBeUndefined();
  });
});
