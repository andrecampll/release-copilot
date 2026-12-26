import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { type CallToolResult, ElicitResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  applyReleasePlan,
  checkReleaseNotes,
  draftReleaseNotes,
  listUnreleasedChanges,
  manualTagCommand,
  planRelease,
  proposeVersion,
  searchDocs,
  countDocFiles,
  type ReleasePlan,
} from './release.js';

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
  mentions: z.array(z.number().int()),
  body: z.string(),
});

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Creating a tag adds to the repository but removes nothing, and it stays local until a person pushes it. */
const GATED_WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** How long a person has to answer the approval request. */
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

const APPROVAL_FORM = {
  type: 'object' as const,
  properties: {
    approve: {
      type: 'boolean' as const,
      title: 'Create this tag',
      description: 'Check to create the tag. Leave unchecked to cancel.',
      default: false,
    },
  },
  required: ['approve'],
};

type Approval = 'approved' | 'not_approved' | 'unavailable';

function approvalMessage(plan: ReleasePlan): string {
  const after = plan.lastTag ? `, after ${plan.lastTag}` : '';
  return [
    `Create the tag ${plan.tag} on commit ${plan.sha.slice(0, 7)}?`,
    `It marks release ${plan.version}${after}. The tag stays local until you push it.`,
    '',
    plan.notes,
  ].join('\n');
}

/**
 * Asks the person, through the client, to approve the plan. Fails closed: anything other than an
 * explicit approval, including a timeout or an error, counts as not approved.
 */
async function askForApproval(server: McpServer, plan: ReleasePlan): Promise<Approval> {
  // Clients that predate form-mode elicitation declare it as an empty object; the spec treats that as form support.
  if (!server.server.getClientCapabilities()?.elicitation) return 'unavailable';
  try {
    const answer = await server.server.request(
      { method: 'elicitation/create', params: { message: approvalMessage(plan), requestedSchema: APPROVAL_FORM } },
      ElicitResultSchema,
      { timeout: APPROVAL_TIMEOUT_MS },
    );
    return answer.action === 'accept' && answer.content?.approve === true ? 'approved' : 'not_approved';
  } catch {
    return 'not_approved';
  }
}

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
        'Conventional Commits: type, scope, breaking flag, the trailing pull request number, every pull request the message mentions, ' +
        'and the message body (up to 1,000 characters), which often explains the change or what a breaking change means for users. ' +
        'It also counts the Markdown docs the repository tracks (docFiles): with none, search_docs has nothing to find.',
      inputSchema: repoPathInput,
      outputSchema: { lastTag: z.string().nullable(), docFiles: z.number().int(), commits: z.array(commitSchema) },
      annotations: READ_ONLY,
    },
    async ({ repoPath }) => {
      try {
        const { lastTag, commits } = await listUnreleasedChanges(repoPath);
        const changes = { lastTag, docFiles: await countDocFiles(repoPath), commits };
        return ok(changes, JSON.stringify(changes, null, 2));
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

  server.registerTool(
    'check_release_notes',
    {
      title: 'Check release notes',
      description:
        'Checks release notes against the repository: the version follows the semver rules, every cited ' +
        'commit exists in the release and every cited pull request is mentioned by one, every feature, fix and ' +
        'breaking change is cited, a breaking changes section appears exactly when a commit breaks compatibility, ' +
        'and every relative link points to a file and heading that exist in the repository.',
      inputSchema: {
        ...repoPathInput,
        version: z.string().nullable().describe('The version the notes describe, or null for unreleased changes'),
        markdown: z.string().describe('The release notes to check'),
      },
      outputSchema: {
        passed: z.boolean(),
        findings: z.array(z.object({ rule: z.string(), message: z.string() })),
      },
      annotations: READ_ONLY,
    },
    async ({ repoPath, version, markdown }) => {
      try {
        const evaluation = await checkReleaseNotes(repoPath, { version, markdown });
        return ok({ ...evaluation }, JSON.stringify(evaluation, null, 2));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    'search_docs',
    {
      title: 'Search the docs',
      description:
        "Searches the repository's tracked Markdown docs (README, guides, docs/) and returns the sections that " +
        'best match the query, ranked with BM25. Use it to find the migration or upgrade guide for a breaking ' +
        "change and the repository's release notes conventions. Each result has a relative link to cite in the notes.",
      inputSchema: {
        ...repoPathInput,
        query: z.string().min(1).max(500).describe('What to look for, such as the subject of a breaking change'),
        limit: z.number().int().min(1).max(10).default(5).describe('How many sections to return (default 5)'),
      },
      outputSchema: {
        results: z.array(
          z.object({
            link: z.string(),
            path: z.string(),
            heading: z.string(),
            startLine: z.number().int(),
            endLine: z.number().int(),
            score: z.number(),
            text: z.string(),
          }),
        ),
      },
      annotations: READ_ONLY,
    },
    async ({ repoPath, query, limit }) => {
      try {
        if ((await countDocFiles(repoPath)) === 0) {
          return ok({ results: [] }, 'The repository tracks no Markdown docs, so there is nothing to search.');
        }
        const results = await searchDocs(repoPath, query, limit);
        const text = results.length
          ? results
              .map((result, index) => `${index + 1}. ${result.heading} (${result.link}, lines ${result.startLine}-${result.endLine}, score ${result.score})\n${result.text}`)
              .join('\n\n')
          : 'No section of the docs matches the query.';
        return ok({ results }, text);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    'create_release_tag',
    {
      title: 'Create the release tag (asks for approval)',
      description:
        'Creates an annotated git tag for the proposed version on the current commit, with the release ' +
        'notes as its message. It always asks the person for approval through the client first and creates ' +
        'nothing without it; when the client cannot ask, it returns the git command for the person to run. ' +
        'The tag stays local: pushing it is left to the person.',
      inputSchema: {
        ...repoPathInput,
        expectedVersion: z
          .string()
          .optional()
          .describe('Refuse unless the commits call for this version, for example the one propose_version returned'),
        notes: z
          .string()
          .optional()
          .describe('Release notes written by the agent. They must pass check_release_notes; defaults to the drafted notes'),
      },
      outputSchema: {
        created: z.boolean(),
        reason: z.enum(['created', 'not_approved', 'approval_unavailable']),
        tag: z.string(),
        version: z.string(),
        sha: z.string(),
        notes: z.string(),
      },
      annotations: GATED_WRITE,
    },
    async ({ repoPath, expectedVersion, notes }) => {
      try {
        const plan = await planRelease(repoPath, now(), { expectedVersion, notes });
        const summary = { tag: plan.tag, version: plan.version, sha: plan.sha, notes: plan.notes };
        const approval = await askForApproval(server, plan);

        if (approval === 'unavailable') {
          return ok(
            { created: false, reason: 'approval_unavailable', ...summary },
            'This client cannot ask you for approval, so nothing was created. To create the tag yourself, ' +
              `save the notes below as release-notes.md and run:\n\n${manualTagCommand(plan)}\n\n${plan.notes}`,
          );
        }
        if (approval === 'not_approved') {
          return ok(
            { created: false, reason: 'not_approved', ...summary },
            `Nothing was created: the tag ${plan.tag} was not approved.`,
          );
        }

        await applyReleasePlan(repoPath, plan);
        return ok(
          { created: true, reason: 'created', ...summary },
          `Created the tag ${plan.tag} on ${plan.sha.slice(0, 7)}. It is local only; push it when you are ` +
            `ready with: git push origin ${plan.tag}`,
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  return server;
}
