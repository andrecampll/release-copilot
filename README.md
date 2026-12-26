# release-copilot

An MCP server and an agent that take a pull request through a release flow: it reads what changed, proposes the next version, drafts release notes with citations, and stops for human approval before anything irreversible.

The goal is to show how to put coding agents in the loop of real delivery work with guardrails: read-only tools by default, explicit human gates, evals that check the agent's claims against the repository, and tracing of every step.

## Status

Stage 1 is done and stage 2 is nearly done: four read-only MCP tools, one write tool behind a human approval gate, deterministic evals for release notes, and an agent that runs the flow end to end on the Claude API.

| Tool | What it does |
|---|---|
| `list_unreleased_changes` | Lists the commits since the latest semver tag, read as [Conventional Commits](https://www.conventionalcommits.org): type, scope, breaking flag and pull request number. |
| `propose_version` | Proposes the next semver version (breaking change: major, feature: minor, fix or performance: patch; before 1.0.0 a breaking change is a minor bump) and names the commits that decided it. |
| `draft_release_notes` | Drafts Markdown release notes for the proposed version, grouped by section, citing the pull request and short SHA on every line. |
| `check_release_notes` | Checks release notes, whoever wrote them, against the repository: the version follows the rules, every cited commit and pull request exists, every feature, fix and breaking change is cited, and a breaking changes section appears exactly when something breaks. |
| `create_release_tag` | Creates an annotated tag for the proposed version on the current commit, with the notes as its message, **only after the person approves it**. |

How the approval gate works:
- The server asks the person directly, through MCP [elicitation](https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation), showing the tag, the commit and the notes. The model cannot answer for them.
- It fails closed: a decline, a cancel, a timeout or an error creates nothing. If the client cannot ask at all, the tool creates nothing and returns the git command for the person to run.
- It tags exactly the commit that was shown, refuses if the repository calls for a different version than the agent expected, and refuses agent-written notes that fail `check_release_notes`.
- The tag stays local. Pushing it is left to the person.

The read-only tools run `git` through `execFile` (no shell), read at most 500 commits per call, and return both text and structured content validated against an output schema.

## Requirements

- Node.js 20 or later
- git 2.28 or later

## Run it

```sh
npm install
npm run build
npm test
```

Add it to Claude Code:

```sh
claude mcp add release-copilot -- node /absolute/path/to/release-copilot/dist/index.js
```

Then ask, for example: "Use release-copilot to propose the next version of /path/to/repo, draft its release notes and create the tag." If the client supports MCP elicitation, you see the approval request before the tag is created; if it does not, the tool returns the git command for you to run instead.

## Run the agent

```sh
npm run build
node dist/index.js release /path/to/repo
```

The agent reads the changes, proposes the version, may rewrite the drafted notes for readers, checks them, and asks you on the terminal before it creates the tag. It never pushes. Options: `--effort low|medium|high|xhigh|max` (default `medium`) and `--max-turns N` (default 12).

It calls Claude Opus 5.5 (`claude-opus-5-5`) through the Messages API, so it needs Claude API credentials: sign in with `ant auth login`, or set `ANTHROPIC_API_KEY`. Each run is billed to that account, and the agent prints the tokens it used.

How the agent works:
- The model chooses the tool calls and the MCP server runs them. The server runs in the same process, but the agent reaches it only through MCP, so the approval gate applies to the agent as to any other client.
- The approval request goes to you on the terminal, never to the model. Without a terminal (piped input, CI), the client declares no approval support and the server returns the git command instead of creating the tag.
- The final line about the tag comes from the server's result, not from the model's text.
- The loop is written out instead of using the SDK's tool runner, so every request, tool call and stop reason passes through code that can check and record it. It runs no tool from a refused or cut-off turn, sends tool errors back to the model, answers parallel tool calls in one message, sends each assistant turn back unchanged, and stops after the turn limit.
- Requests use adaptive thinking with an explicit effort level, cache the prompt prefix, and opt into server-side fallbacks: when Claude declines a request, the API re-runs it on the model Anthropic recommends for that refusal category.
- The tests drive the loop with a scripted model against throwaway repositories, so they never call the API.

## Design

- `src/core`: pure functions (commit parsing, version math, notes rendering), fully unit-tested.
- `src/evals`: deterministic checks that compare release notes with the repository instead of trusting the writer.
- `src/git`: a thin wrapper around the git CLI, tested against throwaway repositories.
- `src/release.ts`: the release plan a person approves, and the code that applies exactly that plan.
- `src/server.ts`: the MCP tool definitions and the approval gate, tested end to end with an in-memory MCP client.
- `src/agent`: the agent loop, the in-process MCP connection and the terminal interface.
- `src/cli.ts` and `src/index.ts`: the command line. With no arguments it serves MCP on stdio.

## Roadmap

1. **Skeleton and read-only tools** (done).
2. **Human gates, evals and the agent:** the gated tag tool, the notes evals and the agent are done. Next: an eval suite that runs the agent on fixture repositories and scores its notes with the same checks.
3. **Tracing and retrieval:** traces for every tool call and model call (Langfuse or OpenTelemetry), and release notes enriched with context retrieved from the repository's docs, with retrieval evals.
4. **Publish:** a demo, a write-up of what the evals caught, and a portfolio case study.

## License

MIT
