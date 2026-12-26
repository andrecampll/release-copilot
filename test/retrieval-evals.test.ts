import { describe, expect, it } from 'vitest';
import { corpusIndex, evaluateRetrieval } from '../evals/retrieval/metrics.js';
import { QUERIES } from '../evals/retrieval/queries.js';

describe('docs search eval', () => {
  const index = corpusIndex();

  it('labels every query with sections that exist in the corpus', () => {
    expect(new Set(QUERIES.map((query) => query.id)).size).toBe(QUERIES.length);
    const links = new Set(index.chunks.map((chunk) => chunk.link));
    for (const query of QUERIES) {
      for (const link of query.relevant) expect(links.has(link), `${query.id}: ${link}`).toBe(true);
    }
  });

  it('keeps the measured quality: 15 of 18 first results relevant, every query answered in the top 3', () => {
    const report = evaluateRetrieval(index, QUERIES);
    expect(report.queries.filter((query) => query.rank === 1).length).toBeGreaterThanOrEqual(15);
    expect(report.hitAt3).toBe(1);
    expect(report.mrr).toBeGreaterThanOrEqual(0.91);
  });
});
