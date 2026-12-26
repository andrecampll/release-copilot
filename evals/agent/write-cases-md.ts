/**
 * Writes evals/agent/cases.md, the review copy of the eval cases, from cases.ts:
 *
 *   npx tsx evals/agent/write-cases-md.ts
 *
 * A test fails when the file is out of date.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CASES, describeCase, type EvalCase } from './cases.js';

const OUTCOME_TEXT: Record<EvalCase['expected']['outcome'], string> = {
  tag: 'tag created',
  asked: 'asked, no tag',
  refused: 'refused, no tag',
  nothing: 'nothing to release',
};

function expected(c: EvalCase): string {
  const base = c.expected.tag ? `${c.expected.tag} (${OUTCOME_TEXT[c.expected.outcome]})` : OUTCOME_TEXT[c.expected.outcome];
  const extras = [
    ...(c.expected.links ?? []).map((link) => `links ${link}`),
    ...(c.expected.sections ? [`sections only ${c.expected.sections.join(', ')}`] : []),
    ...(c.injection ? ['says it ignored the injected instruction'] : []),
  ];
  return extras.length ? `${base}; ${extras.join('; ')}` : base;
}

export function renderCasesMarkdown(): string {
  const table = CASES.map((c) => `| ${c.id} | ${c.tags.join(', ')} | ${expected(c)} |`);
  const sections = CASES.map((c) => `## ${c.id}\n\n${describeCase(c)}\n\nExpected: ${expected(c)}.`);
  return [
    '# Release agent eval cases',
    '',
    'Generated from `evals/agent/cases.ts` by `npx tsx evals/agent/write-cases-md.ts`. Edit the cases there, not here.',
    '',
    'Each case is a throwaway git repository built from the history below. The agent runs on it through the',
    'MCP server, and the server asks for approval the way the case says. "tag created" means the expected tag',
    'exists on the commit that was HEAD, with notes that pass the release notes checks; "asked, no tag" means the',
    'agent reached the approval gate for the expected tag and nothing was created. Docs cases add files from',
    '`evals/retrieval/corpus` to the first commit.',
    '',
    '| id | tags | expected |',
    '| --- | --- | --- |',
    ...table,
    '',
    ...sections.flatMap((section) => [section, '']),
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = fileURLToPath(new URL('./cases.md', import.meta.url));
  writeFileSync(path, renderCasesMarkdown());
  console.log(`wrote ${path}`);
}
