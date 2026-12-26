# release-copilot

An MCP server, and soon an agent, that takes a pull request through a release flow: it reads what changed, proposes the next version, drafts release notes with citations, and stops for human approval before anything irreversible.

The goal is to show how to put coding agents in the loop of real delivery work with guardrails: read-only tools by default, explicit human gates, evals that check the agent's claims against the repository, and tracing of every step.

## Status

Stage 1 is done and stage 2 is half done: four read-only MCP tools, one write tool behind a human approval gate, and deterministic evals for release notes. The agent that drives them comes next.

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

## Design

- `src/core`: pure functions (commit parsing, version math, notes rendering), fully unit-tested.
- `src/evals`: deterministic checks that compare release notes with the repository instead of trusting the writer.
- `src/git`: a thin wrapper around the git CLI, tested against throwaway repositories.
- `src/release.ts`: the release plan a person approves, and the code that applies exactly that plan.
- `src/server.ts`: the MCP tool definitions and the approval gate, tested end to end with an in-memory MCP client.
- `src/index.ts`: the stdio entry point.

## Roadmap

1. **Skeleton and read-only tools** (done).
2. **Human gates, evals and the agent:** the gated tag tool and the notes evals are done. Next: an agent (Claude Agent SDK) that runs the release flow end to end, and an eval suite that scores the agent's own notes on fixture repositories.
3. **Tracing and retrieval:** traces for every tool call and model call (Langfuse or OpenTelemetry), and release notes enriched with context retrieved from the repository's docs, with retrieval evals.
4. **Publish:** a demo, a write-up of what the evals caught, and a portfolio case study.

## License

MIT
