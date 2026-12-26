/**
 * Builds the demo's sample repository from an agent eval case, so the recording runs on a known history.
 *
 * Usage: npx tsx scripts/demo/make-repo.ts [target] [case-id]
 * Defaults: /tmp/acme-client and docs-migration-link (v2.3.0, then a breaking change and a fix,
 * in a repository whose upgrade guide has a section for the breaking change).
 */
import { cpSync, existsSync } from 'node:fs';
import { CASES } from '../../evals/agent/cases.js';
import { buildRepo } from '../../evals/agent/fixtures.js';

const [target = '/tmp/acme-client', caseId = 'docs-migration-link'] = process.argv.slice(2);
if (existsSync(target)) throw new Error(`${target} already exists: remove it or pass another path.`);
const evalCase = CASES.find((c) => c.id === caseId);
if (!evalCase) throw new Error(`No eval case is called ${caseId}.`);

const repo = buildRepo(evalCase.history);
try {
  cpSync(repo.path, target, { recursive: true });
} finally {
  repo.remove();
}
console.log(`${target}: the ${caseId} eval case. The agent should propose ${evalCase.expected.version ?? 'no release'}.`);
