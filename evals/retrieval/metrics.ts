import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDocsIndex, type DocsIndexOptions, type DocFile, type DocsIndex } from '../../src/core/docs.js';
import type { RetrievalQuery } from './queries.js';

export const CORPUS_DIR = fileURLToPath(new URL('./corpus', import.meta.url));
/** Results considered per query, as many as search_docs returns by default. */
export const DEPTH = 5;

/** The corpus files, with paths relative to the corpus root as if it were a repository. */
export function loadCorpus(root = CORPUS_DIR): DocFile[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.md') ? [join(dir, entry.name)] : [],
    );
  return walk(root)
    .sort()
    .map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }));
}

export interface QueryResult {
  id: string;
  query: string;
  /** 1-based rank of the first relevant section within DEPTH, or null when none is there. */
  rank: number | null;
  top: string[];
}

export interface RetrievalReport {
  queries: QueryResult[];
  /** Share of queries whose first result is relevant. */
  hitAt1: number;
  /** Share of queries with a relevant section in the top 3. */
  hitAt3: number;
  /** Mean reciprocal rank of the first relevant section, counting 0 past DEPTH. */
  mrr: number;
}

export function evaluateRetrieval(index: DocsIndex, queries: readonly RetrievalQuery[]): RetrievalReport {
  const results = queries.map((query): QueryResult => {
    const top = index.search(query.query, DEPTH).map((result) => result.link);
    const position = top.findIndex((link) => query.relevant.includes(link));
    return { id: query.id, query: query.query, rank: position === -1 ? null : position + 1, top };
  });
  const share = (pass: (result: QueryResult) => boolean) => results.filter(pass).length / results.length;
  return {
    queries: results,
    hitAt1: share((result) => result.rank === 1),
    hitAt3: share((result) => result.rank !== null && result.rank <= 3),
    mrr: results.reduce((sum, result) => sum + (result.rank ? 1 / result.rank : 0), 0) / results.length,
  };
}

export function corpusIndex(options?: DocsIndexOptions): DocsIndex {
  return buildDocsIndex(loadCorpus(), options);
}
