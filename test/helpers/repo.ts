import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_NOSYSTEM: '1',
};

/** A throwaway git repository for tests. Call `remove()` when done. */
export class TestRepo {
  readonly path: string;
  private counter = 0;

  constructor() {
    this.path = mkdtempSync(join(tmpdir(), 'release-copilot-'));
    this.git('init', '-q', '-b', 'main');
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.path, env: GIT_ENV, encoding: 'utf8' });
  }

  commit(message: string): string {
    this.counter += 1;
    writeFileSync(join(this.path, 'change.txt'), `change ${this.counter}\n`);
    this.git('add', '.');
    this.git('commit', '-q', '-m', message);
    return this.git('rev-parse', 'HEAD').trim();
  }

  tag(name: string): void {
    this.git('tag', name);
  }

  remove(): void {
    rmSync(this.path, { recursive: true, force: true });
  }
}
