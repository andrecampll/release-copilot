import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src/cli.js';

describe('parseCommand', () => {
  it('serves MCP over stdio when called with no arguments, as MCP clients launch it', () => {
    expect(parseCommand([])).toEqual({ kind: 'serve' });
  });

  it('runs the agent on a repository, resolving the path and defaulting the settings', () => {
    expect(parseCommand(['release', 'some/repo'])).toEqual({
      kind: 'release',
      repoPath: resolve('some/repo'),
      effort: 'medium',
      maxTurns: 12,
    });
  });

  it('accepts an effort level and a turn limit', () => {
    expect(parseCommand(['release', '/repo', '--effort', 'high', '--max-turns', '8'])).toMatchObject({
      kind: 'release',
      repoPath: '/repo',
      effort: 'high',
      maxTurns: 8,
    });
  });

  it('takes a trace file, resolving its path', () => {
    expect(parseCommand(['release', '/repo', '--trace', 'out/trace.jsonl'])).toMatchObject({
      kind: 'release',
      traceFile: resolve('out/trace.jsonl'),
    });
  });

  it('shows the usage on request', () => {
    expect(parseCommand(['--help'])).toEqual({ kind: 'help' });
    expect(parseCommand(['release', '--help'])).toEqual({ kind: 'help' });
  });

  it.each([
    [['release'], /repository path/],
    [['release', '/a', '/b'], /one repository path/],
    [['release', '/repo', '--effort', 'ultra'], /effort/],
    [['release', '/repo', '--max-turns', '0'], /max-turns/],
    [['release', '/repo', '--auto-approve'], /auto-approve/],
    [['deploy'], /unknown command "deploy"/],
  ])('refuses %j', (argv, message) => {
    const command = parseCommand(argv);
    expect(command.kind).toBe('error');
    expect(command.kind === 'error' && command.message).toMatch(message);
  });
});
