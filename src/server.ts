import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { draftReleaseNotes, listUnreleasedChanges, proposeVersion } from './release.js';

export interface ServerOptions {
  /** Clock used for release dates; injectable so tests are deterministic. */
  now?: () => Date;
}

const repoPathInput = {
  repoPath: z.string().min(1).describe('Absolute path to a local git repository'),
};

const commitSchema = z.object({
  sha: z.string(),
  type: z.string(),
  scope: z.string().nullable(),
  subject: z.string(),
  breaking: z.boolean(),
  pr: z.number().int().nullable(),
});

/** Every S1 tool only reads the repository. */
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function ok(structuredContent: Record<string, unknown>, text: string): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent };
}

function fail(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function createServer({ now = () => new Date() }: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: 'release-copilot', version: '0.1.0' });

  server.registerTool(
    'list_unreleased_changes',
    {
      title: 'List unreleased changes',
      description:
        'Lists the commits made since the latest semver tag of a local git repository, read as ' +
        'Conventional Commits: type, scope, breaking flag and pull request number.',
      inputSchema: repoPathInput,
      outputSchema: { lastTag: z.string().nullable(), commits: z.array(commitSchema) },
      annotations: READ_ONLY,
    },
    async ({ repoPath }) => {
      try {
        const changes = await listUnreleasedChanges(repoPath);
        return ok({ ...changes }, JSON.stringify(changes, null, 2));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    'propose_version',
    {
      title: 'Propose the next version',
      description:
        'Proposes the next semver version from the unreleased commits (breaking change: major, ' +
        'feature: minor, fix or performance: patch) and names the commits that decided it.',
      inputSchema: repoPathInput,
      outputSchema: {
        currentVersion: z.string().nullable(),
        version: z.string().nullable(),
        bump: z.enum(['major', 'minor', 'patch', 'initial', 'none']),
        reasons: z.array(z.string()),
      },
      annotations: READ_ONLY,
    },
    async ({ repoPath }) => {
      try {
        const proposal = await proposeVersion(repoPath);
        return ok({ ...proposal }, JSON.stringify(proposal, null, 2));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    'draft_release_notes',
    {
      title: 'Draft release notes',
      description:
        'Drafts Markdown release notes for the proposed version, grouped by breaking changes, ' +
        'features, fixes, performance and other changes, citing the pull request and commit of each line.',
      inputSchema: repoPathInput,
      outputSchema: { version: z.string().nullable(), markdown: z.string() },
      annotations: READ_ONLY,
    },
    async ({ repoPath }) => {
      try {
        const draft = await draftReleaseNotes(repoPath, now());
        return ok({ ...draft }, draft.markdown);
      } catch (error) {
        return fail(error);
      }
    },
  );

  return server;
}
