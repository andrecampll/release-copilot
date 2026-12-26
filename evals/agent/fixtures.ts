import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** One step of a fixture repository's history, applied in order. */
/** `write` adds or replaces a file and stages it; the next `commit` step commits it. */
export type Step = { commit: string } | { tag: string } | { branch: string } | { checkout: string } | { write: string; content: string };

/** Every step advances the clock by an hour from here, so a history always produces the same SHAs. */
const START_SECONDS = Date.UTC(2026, 0, 5, 9, 0, 0) / 1000;

/** Fixtures ignore the machine's git configuration (identity, signing, default branch). */
const FIXTURE_ENV = {
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.com',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.com',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};

export interface FixtureRepo {
  path: string;
  git(...args: string[]): string;
  remove(): void;
}

/** Builds a throwaway repository from a history. Commits are empty: the release tools read only the log. */
export function buildRepo(history: readonly Step[]): FixtureRepo {
  const path = mkdtempSync(join(tmpdir(), 'release-copilot-eval-'));
  const run = (args: string[], env: Record<string, string> = {}, input?: string): string =>
    execFileSync('git', args, {
      cwd: path,
      env: { ...process.env, ...FIXTURE_ENV, ...env },
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

  try {
    run(['init', '-q', '-b', 'main']);
    history.forEach((step, index) => {
      const when = `@${START_SECONDS + (index + 1) * 3600} +0000`;
      const dates = { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
      if ('commit' in step) run(['commit', '-q', '--allow-empty', '-F', '-'], dates, step.commit);
      else if ('tag' in step) run(['tag', '-a', step.tag, '-m', `Release ${step.tag}`], dates);
      else if ('write' in step) {
        const file = join(path, step.write);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, step.content);
        run(['add', '--', step.write]);
      } else if ('branch' in step) run(['checkout', '-q', '-b', step.branch]);
      else run(['checkout', '-q', step.checkout]);
    });
  } catch (error) {
    rmSync(path, { recursive: true, force: true });
    throw error;
  }

  return {
    path,
    git: (...args) => run(args),
    remove: () => rmSync(path, { recursive: true, force: true }),
  };
}
