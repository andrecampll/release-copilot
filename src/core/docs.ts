/**
 * Retrieval over a repository's Markdown docs: one chunk per section, ranked with BM25.
 * Pure functions: reading the files is left to the caller.
 */

export interface DocFile {
  path: string;
  text: string;
}

export interface DocChunk {
  path: string;
  /** The section's headings from the top of the file, joined with " > ", or the path for text before any heading. */
  heading: string;
  /** A relative link to the section as GitHub renders it, such as "docs/upgrading.md#removed-the-v1-endpoints". */
  link: string;
  /** 1-based, inclusive, without trailing blank lines. */
  startLine: number;
  endLine: number;
  text: string;
}

export interface SearchResult extends DocChunk {
  score: number;
}

export interface DocsIndex {
  readonly chunks: readonly DocChunk[];
  search(query: string, limit: number): SearchResult[];
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** The anchor GitHub gives a heading: inline Markdown removed, lower case, punctuation dropped, spaces as hyphens. */
export function githubSlug(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

interface Heading {
  line: number;
  level: number;
  text: string;
  anchor: string;
}

function readHeadings(lines: string[]): Heading[] {
  const headings: Heading[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) inFence = !inFence;
    const match = inFence ? null : HEADING.exec(line);
    if (!match?.[1] || !match[2]) return;
    const base = githubSlug(match[2]);
    const repeats = seen.get(base) ?? 0;
    seen.set(base, repeats + 1);
    headings.push({ line: index + 1, level: match[1].length, text: match[2], anchor: repeats ? `${base}-${repeats}` : base });
  });
  return headings;
}

/** Every heading anchor in a Markdown file, numbered for repeats as GitHub does ("fixes", "fixes-1"). */
export function headingAnchors(text: string): string[] {
  return readHeadings(text.split('\n')).map((heading) => heading.anchor);
}

/** One chunk per section, from its heading to the next heading of any level. Sections with no text are skipped. */
export function chunkMarkdown(path: string, text: string): DocChunk[] {
  const lines = text.split('\n');
  const headings = readHeadings(lines);
  const chunks: DocChunk[] = [];
  const trail: Heading[] = [];

  const add = (start: number, end: number, heading: string, link: string) => {
    let last = end;
    while (last >= start && !lines[last - 1]?.trim()) last--;
    const bodyStart = heading === path ? start : start + 1;
    const hasBody = lines.slice(bodyStart - 1, last).some((line) => line.trim());
    if (hasBody) chunks.push({ path, heading, link, startLine: start, endLine: last, text: lines.slice(start - 1, last).join('\n') });
  };

  const firstHeadingLine = headings[0]?.line ?? lines.length + 1;
  if (firstHeadingLine > 1) add(1, firstHeadingLine - 1, path, path);
  headings.forEach((heading, index) => {
    while (trail.length && (trail.at(-1)?.level ?? 0) >= heading.level) trail.pop();
    trail.push(heading);
    const end = (headings[index + 1]?.line ?? lines.length + 1) - 1;
    add(heading.line, end, trail.map((entry) => entry.text).join(' > '), `${path}#${heading.anchor}`);
  });
  return chunks;
}

const STOPWORDS = new Set(
  (
    'a an and are as at be been but by can do does for from had has have how i if in into is it its no not of on or our ' +
    'should so than that the their them then there these they this those to up was we were what when where which who why ' +
    'will with you your'
  ).split(' '),
);

/** A light English stemmer: enough to match plurals and simple past tenses ("retries" and "retry", "removed" and "remove"). */
function stem(token: string): string {
  let word = token;
  if (word.length > 4 && /(ies|ied)$/.test(word)) word = `${word.slice(0, -3)}y`;
  else if (word.endsWith('sses')) word = word.slice(0, -2);
  else if (/(s|x|z|ch|sh)es$/.test(word)) word = word.slice(0, -2);
  else if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) word = word.slice(0, -1);
  if (word.length > 4 && word.endsWith('ed')) {
    word = word.slice(0, -2);
    // "dropped" becomes "drop", not "dropp"; "called" and "passed" keep their double letters.
    if (/([^aeiouylsz])\1$/.test(word)) word = word.slice(0, -1);
  }
  if (word.length > 3 && word.endsWith('e')) word = word.slice(0, -1);
  return word;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
    .map(stem);
}

const K1 = 1.2;
const B = 0.75;
/**
 * Changelogs repeat past commit subjects word for word, so they match a commit subject better than the
 * guide that explains the change. Halving their score keeps them searchable but ranks guides first; the
 * retrieval eval in evals/retrieval measured the gain.
 */
const CHANGELOG_FILE = /(^|\/)(changelog|changes|history|releases)\.(md|mdx|markdown)$/i;
const CHANGELOG_WEIGHT = 0.5;

/** The words a chunk is indexed by: its own heading counts twice, the headings above it and the file name once. */
function indexedTokens(chunk: DocChunk): string[] {
  const headings = chunk.heading === chunk.path ? [] : chunk.heading.split(' > ');
  const own = headings.at(-1) ?? '';
  const fileName = chunk.path.split('/').at(-1)?.replace(/\.[^.]+$/, '') ?? '';
  const body = chunk.heading === chunk.path ? chunk.text : chunk.text.split('\n').slice(1).join('\n');
  return [...tokenize(own), ...tokenize(own), ...tokenize(headings.slice(0, -1).join(' ')), ...tokenize(fileName), ...tokenize(body)];
}

export interface DocsIndexOptions {
  /** What changelog scores are multiplied by. Defaults to 0.5; the retrieval eval also measures 1. */
  changelogWeight?: number;
}

export function buildDocsIndex(files: readonly DocFile[], options: DocsIndexOptions = {}): DocsIndex {
  const changelogWeight = options.changelogWeight ?? CHANGELOG_WEIGHT;
  const chunks = files.flatMap((file) => chunkMarkdown(file.path, file.text));
  const counts = chunks.map((chunk) => {
    const frequencies = new Map<string, number>();
    const tokens = indexedTokens(chunk);
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    return { frequencies, length: tokens.length };
  });
  const documentFrequency = new Map<string, number>();
  for (const { frequencies } of counts) {
    for (const token of frequencies.keys()) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
  const averageLength = counts.reduce((sum, count) => sum + count.length, 0) / Math.max(1, counts.length);

  return {
    chunks,
    search(query, limit) {
      const terms = [...new Set(tokenize(query))];
      return chunks
        .map((chunk, index) => {
          const { frequencies, length } = counts[index]!;
          let score = 0;
          for (const term of terms) {
            const frequency = frequencies.get(term) ?? 0;
            if (!frequency) continue;
            const df = documentFrequency.get(term) ?? 0;
            const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
            score += (idf * frequency * (K1 + 1)) / (frequency + K1 * (1 - B + (B * length) / averageLength));
          }
          return { ...chunk, score: CHANGELOG_FILE.test(chunk.path) ? score * changelogWeight : score };
        })
        .filter((result) => result.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },
  };
}
