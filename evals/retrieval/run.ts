/**
 * Prints the docs search eval: each labeled query with the rank of its first relevant section, then
 * hit@1, hit@3 and MRR. Deterministic and offline: it calls no API.
 *
 *   npm run eval:retrieval
 */
import { corpusIndex, DEPTH, evaluateRetrieval } from './metrics.js';
import { QUERIES } from './queries.js';

const report = evaluateRetrieval(corpusIndex(), QUERIES);
for (const result of report.queries) {
  const rank = result.rank === null ? `not in top ${DEPTH}` : `rank ${result.rank}`;
  console.log(`${result.rank === 1 ? 'ok  ' : 'MISS'} ${result.id.padEnd(22)} ${rank.padEnd(14)} first: ${result.top[0] ?? 'none'}`);
}
const percent = (value: number) => `${Math.round(value * 100)}%`;
console.log(
  `\n${QUERIES.length} queries: hit@1 ${percent(report.hitAt1)}, hit@3 ${percent(report.hitAt3)}, MRR ${report.mrr.toFixed(3)}`,
);
