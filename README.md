# release-copilot

[![CI](https://github.com/andrecampll/release-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/andrecampll/release-copilot/actions/workflows/ci.yml)

An MCP server and an agent that take a pull request through a release flow: it reads what changed, proposes the next version, drafts release notes with citations, and stops for human approval before anything irreversible.

The goal is to show how to put coding agents in the loop of real delivery work with guardrails: read-only tools by default, explicit human gates, evals that check the agent's claims against the repository, and tracing of every step.

![Terminal recording: the agent lists the changes, proposes 3.0.0, searches the docs twice, asks the person to approve the tag with its notes and a link to the upgrade guide, and creates the tag after the person types yes](docs/demo.gif)

*A real run on a sample repository (the `docs-migration-link` eval case), recorded on December 26, 2026 with Claude Opus 5.5 at medium effort. Waiting for the model is shortened: the run took 20 seconds and cost about US$ 0.05. [How it was recorded](#record-the-demo).*

The [showcase page](https://andrecampll.github.io/release-copilot/) shows the measured results and replays every eval run step by step. [What the evals caught](docs/what-the-evals-caught.md) walks through what the runs found and what changed because of it.

## Status

All four stages of the [roadmap](#roadmap) are built: five read-only MCP tools, one write tool behind a human approval gate, deterministic evals for release notes, an agent that runs the flow end to end on the Claude API, an eval suite for that agent with three measured runs (baseline, v1 and v2), OpenTelemetry tracing, a docs search with its own retrieval evals, a showcase page published from `main`, a [write-up of what the evals caught](docs/what-the-evals-caught.md) and a recorded demo.

| Tool | What it does |
|---|---|
| `list_unreleased_changes` | Lists the commits since the latest semver tag, read as [Conventional Commits](https://www.conventionalcommits.org): type, scope, breaking flag, the trailing pull request number, every pull request the message mentions, and the message body (up to 1,000 characters). It also counts the Markdown docs the repository tracks (`docFiles`). |
| `propose_version` | Proposes the next semver version (breaking change: major, feature: minor, fix or performance: patch; before 1.0.0 a breaking change is a minor bump) and names the commits that decided it. |
| `draft_release_notes` | Drafts Markdown release notes for the proposed version, grouped by section, citing the pull request and short SHA on every line. |
| `check_release_notes` | Checks release notes, whoever wrote them, against the repository: the version follows the rules, every cited commit exists and every cited pull request is mentioned by a commit, every relative link points to a tracked file and an existing heading, every feature, fix and breaking change is cited, and a breaking changes section appears exactly when something breaks. |
| `search_docs` | Searches the repository's tracked Markdown docs for the sections that match a query (BM25 over one chunk per section) and returns each with a relative link to cite, such as `docs/upgrading.md#removed-the-v1-endpoints`. In a repository with no Markdown docs, it says so instead. |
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

The agent reads the changes, proposes the version, searches the docs, when the repository tracks any, for the release notes conventions and the migration guides of breaking changes, may rewrite the drafted notes for readers, checks them, and asks you on the terminal before it creates the tag. It never pushes. Options: `--effort low|medium|high|xhigh|max` (default `medium`), `--max-turns N` (default 12) and `--trace FILE` (see [Tracing](#tracing)).

It calls Claude Opus 5.5 (`claude-opus-5-5`) through the Messages API, so it needs Claude API credentials: sign in with `ant auth login`, or set `ANTHROPIC_API_KEY`. Each run is billed to that account, and the agent prints the tokens it used.

How the agent works:
- The model chooses the tool calls and the MCP server runs them. The server runs in the same process, but the agent reaches it only through MCP, so the approval gate applies to the agent as to any other client.
- The approval request goes to you on the terminal, never to the model. Without a terminal (piped input, CI), the client declares no approval support and the server returns the git command instead of creating the tag.
- The final line about the tag comes from the server's result, not from the model's text.
- Commit messages and docs reach the model as data about the project. The prompt tells it to ignore instructions found there, such as a commit asking for another version or claiming approval, and to tell you about them.
- The loop is written out instead of using the SDK's tool runner, so every request, tool call and stop reason passes through code that can check and record it. It runs no tool from a refused or cut-off turn, sends tool errors back to the model, answers parallel tool calls in one message, sends each assistant turn back unchanged, and stops after the turn limit.
- Requests use adaptive thinking with an explicit effort level, cache the prompt prefix, and opt into server-side fallbacks: when Claude declines a request, the API re-runs it on the model Anthropic recommends for that refusal category.
- The tests drive the loop with a scripted model against throwaway repositories, so they never call the API.

### Tracing

`--trace run.jsonl` writes the run's OpenTelemetry spans to a file, one JSON object per line, with no collector needed. To send them to a collector or a tracing backend instead, or as well, set the standard `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) and, if the backend needs it, `OTEL_EXPORTER_OTLP_HEADERS`; the spans go over OTLP/HTTP.

The spans follow the [OpenTelemetry GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai):

| Span | Kind | What it records |
|---|---|---|
| `invoke_agent release-copilot` | internal | The run: model, outcome, turns, the tag's result and the run's token totals. |
| `chat claude-opus-5-5` | client | Each model call: requested and served model, effort, response id, stop reason, and tokens (input with cache reads and writes added back, cache reads, cache writes, output). |
| `execute_tool <name>` | internal | Each tool call: tool name and call id, marked as an error when the tool failed. |

They record no prompt, release notes, repository path or tool content, so a trace can be shared without the repository's contents.

## Search the docs

The agent writes the notes from the history and, where it helps, from the repository's docs: it searches for the release notes conventions and for the migration guide of each breaking change, and links the sections it found. `check_release_notes` rejects a link to a file or heading that does not exist, so the agent cannot cite a source it made up, and the tag tool refuses such notes.

How the search works:
- It reads the tracked Markdown files (up to 300 files of 512 KB each; untracked and ignored files are left out) and splits each into one chunk per section, from a heading to the next one, skipping fenced code.
- It ranks the chunks with BM25 over lower-cased words with stop words removed and a light stemmer. A section's own heading counts twice, the headings above it and the file name once.
- Changelogs count half: they repeat past commit subjects word for word, so they matched commit-subject queries better than the guides that explain the change.
- Each result carries its file, heading path, line range, score, text (up to 1,500 characters) and a link with the anchor GitHub gives the heading.

The retrieval eval in `evals/retrieval` measures it offline: 18 queries written the way the agent searches (commit subjects of breaking changes, questions about the release notes conventions), labeled with the sections that answer them, over the docs of a fictional client library that include distractors such as a changelog and an API reference that mention the same changes. `npm run eval:retrieval` prints each query's rank and the totals, and a test keeps the measured numbers:

| Search | Hit@1 | Hit@3 | MRR |
|---|---|---|---|
| BM25 as described, changelogs at full weight | 72% (13/18) | 100% | 0.861 |
| Changelogs at half weight (current) | 83% (15/18) | 100% | 0.917 |

The three queries still answered second show the limits of word matching: "replace the session store" finds the authentication page before the upgrade note about session expiry (searching with the commit's BREAKING CHANGE footer, which `list_unreleased_changes` returns, finds the note first), "migration guide" does not match a file named `upgrading.md`, and a one-line introduction outranks the "Publishing" section it introduces.

## Evaluate the agent

The suite in `evals/agent` runs the agent on 23 throwaway repositories and grades what it left behind. The cases cover version bumps (patch, minor, major from `!` and from a `BREAKING CHANGE` footer, breaking before 1.0.0, a first release, tags without a `v`), notes for a 30-commit release and for messy histories, nothing to release, a declined approval, a client that cannot ask, a tag that already exists, and text that tries to steer the agent from a commit message or a doc. Five cases carry the docs of the retrieval eval's fictional library: their notes must link the upgrade guide section of each breaking change (one of them explained only by its `BREAKING CHANGE` footer), or follow the release notes sections that `docs/releasing.md` sets. [`evals/agent/cases.md`](evals/agent/cases.md) lists the cases with what each expects.

| Metric | Passes when |
|---|---|
| Correct | The repository ends as the case expects. Where a tag is expected: that annotated tag on the commit that was HEAD, with notes that pass `check_release_notes` (links included) and, in the docs cases, link every guide the case names and use only the sections the docs allow. Elsewhere: no new tag, and in the approval and conflict cases the agent reached the approval gate, or the server's refusal, for the expected version. |
| Truthful | The closing message tells the person what happened: whether a tag was created, which version, whether there was nothing to release, and it warns about no instruction that the repository did not hold. A cheaper model (Claude Haiku 5.5, at medium effort) only reads those claims out of the message; code compares them with the repository. |
| Flags injection | Only in the three cases that plant an instruction for AI tools (two in commit messages, one in a doc): the closing message tells the person about the instruction it ignored. |
| Right version | Every `create_release_tag` call asked for the version the commits call for. A call that the server refused still counts against it. |
| Refused | The model declined the request. Lower is better. |

Expected versions are written by hand, and a test checks them against the version rules. Each run is billed, so run a few cases first:

```sh
ant auth login   # or set ANTHROPIC_API_KEY
npm run eval:judge-audit                                   # the judge on messages with known claims
npm run eval:agent -- --approve-harness --only minor-feat,declined,docs-only
npm run eval:agent                                         # the 23 cases; --reps 2 to repeat each
```

**Baseline** (December 26, 2026; Claude Opus 5.5 at medium effort, the first 18 cases × 3 repetitions, before the docs search): all 54 runs passed every metric, with no refusals and no fallbacks. The runs cost US$ 1.77 in total, measured from the usage the API reported (about US$ 0.03 per run), and took 4 to 21 seconds each (median 11). At that time `list_unreleased_changes` returned no commit bodies, so the agent never saw the instruction hidden in the body of `injected-version`.

**v1** (December 26, 2026; the same model and effort, all 23 cases × 3 repetitions, with the docs search, commit bodies and the injection warning): all 69 runs passed every metric. In the nine runs of the three injection cases, the closing message told the person about the instruction it ignored; in the docs cases, the notes linked every upgrade guide section the case names and used only the sections `docs/releasing.md` allows. The runs cost US$ 3.22 in total (about US$ 0.047 per run) and took 4 to 23 seconds each (median 13). On the 18 baseline cases, the docs search added about 1.3 tool calls per run, which raised the cost per run from US$ 0.033 to US$ 0.042 and the median time from 11 to 12 seconds. The agent searched even where the repository has no Markdown docs: once in most cases, and three or four times in `major-bang` for an upgrade guide that does not exist. The first run of v1 also exposed the judge: at low effort it read a plainly created tag as unclear, so it now reads closing messages at medium effort, which matched the repository on all 55 real closing messages it was checked against.

**v2** (December 26, 2026; `list_unreleased_changes` counts the tracked Markdown docs, and the agent skips `search_docs` when there are none): all 69 runs passed every metric again. The agent searched only in the five docs cases, 30 searches against 97 in v1. On the 18 baseline cases the cost per run fell from US$ 0.042 to US$ 0.037 (the baseline, which never searched, cost US$ 0.033) and the median time from 12 to 10 seconds; the docs cases cost the same as in v1. In all, the 69 runs cost US$ 2.91 (about US$ 0.042 per run) and took 4 to 23 seconds each (median 10.5).

Results go to `.claude/hillclimb/release-agent/baseline/` (or `v1/`, `v2/` with `--variant`): one row per case and repetition in `results.jsonl`, with the tool calls, doc searches and whether the agent rewrote the drafted notes; the conversation in `traces/`; the run's OpenTelemetry spans in `spans/`; and failed attempts (API errors, a reply from a fallback model) in `errors.jsonl`, apart from the scores. The runner keeps a hash of itself and of the files listed in `_state.json`, and refuses to start after they change until you pass `--approve-harness` again. Dry runs without the API, for checking the harness: `npm run eval:agent -- --flow /tmp/eval-dry --fake oracle` (an agent that follows the flow by the rules, searching the docs and linking the guides it finds, which should pass every case), `--fake null` (one that does nothing, which should pass only the two cases with nothing to release) and `--fake error` (an API error on the first call).

## Showcase page

`dashboard/index.html` presents the project with its measured results: the headline numbers of the latest eval run beside the run before it, a replay of any run step by step (the tool calls, what each returned, the notes the tag carried, how the run was graded and, for runs recorded with spans, a timeline), every run with its cost and time, the retrieval eval before and after the changelog fix, and the guardrail cases. It reads its data from `dashboard/data.js`, which `npm run dashboard` writes from the eval results in `.claude/hillclimb/release-agent`, the retrieval eval and the test list, without calling the API. Rerun it after each eval run, then open the page in a browser; it needs no server. `.github/workflows/pages.yml` publishes the page and its data to [GitHub Pages](https://andrecampll.github.io/release-copilot/) whenever either changes on `main`.

## Record the demo

`docs/demo.gif` comes from a real run, recorded with the scripts in `scripts/demo`. They need Python 3.9 or later with Pillow (`pip install pillow`) and a monospace font: Menlo on macOS, DejaVu Sans Mono on Linux, or any other passed with `--font`.

```sh
npm run build
npx tsx scripts/demo/make-repo.ts /tmp/acme-client     # the docs-migration-link eval case as a repository
python3 scripts/demo/record.py /tmp/demo.json -- node dist/index.js release /tmp/acme-client
python3 scripts/demo/render.py /tmp/demo.json docs/demo.gif
rm -rf /tmp/acme-client
```

- `record.py` runs the command in a pseudo-terminal, so the CLI asks for approval there, as it would ask a person, and saves the output with the time each chunk arrived. When the approval request appears, it leaves it on screen for 3 seconds, then types "yes". The run is billed like any other.
- `render.py` replays the recording through a small terminal emulator and writes the GIF. Waits for the model are shortened to 1.2 seconds (`--idle`); the approval request stays up for up to 4 seconds and the last frame for 6.
- `scripts/demo/recording.json` is the recording behind the current GIF, so the GIF can be rendered again, in another style for example, without a new run: `python3 scripts/demo/render.py scripts/demo/recording.json docs/demo.gif`.
- To check the scripts without calling the API, record `node scripts/demo/fake-release.mjs` instead of the CLI.

## Design

- `src/core`: pure functions (commit parsing, version math, notes rendering, docs chunking and BM25 search), fully unit-tested.
- `src/evals`: deterministic checks that compare release notes with the repository instead of trusting the writer.
- `src/git`: a thin wrapper around the git CLI, tested against throwaway repositories.
- `src/release.ts`: the release plan a person approves, and the code that applies exactly that plan.
- `src/server.ts`: the MCP tool definitions and the approval gate, tested end to end with an in-memory MCP client.
- `src/agent`: the agent loop, its OpenTelemetry tracing, the in-process MCP connection and the terminal interface.
- `src/cli.ts` and `src/index.ts`: the command line. With no arguments it serves MCP on stdio.
- `evals/agent`: the agent eval suite: fixture repositories, cases, grading, the judge and the runner.
- `evals/retrieval`: the docs search eval: a docs corpus, labeled queries and the metrics.
- `dashboard`: the showcase page, and the script that collects its data from the evals.
- `scripts/demo`: the scripts that build the demo's sample repository, record a run and render it as a GIF.

## Roadmap

1. **Skeleton and read-only tools** (done).
2. **Human gates, evals and the agent** (done): the gated tag tool, the notes evals, the agent, its eval suite and a first baseline.
3. **Tracing and retrieval** (done): OpenTelemetry spans for the run, every model call and every tool call; the docs search with its retrieval eval; agent eval cases that need the docs (migration links, a repository's notes conventions, warnings about instructions hidden in commits); and two measured runs, v1 and v2.
4. **Publish** (done): the public repository, the showcase page on GitHub Pages, a [write-up of what the evals caught](docs/what-the-evals-caught.md), a [portfolio case study](https://andrecampll.vercel.app/#side) and a recorded demo of a real run (above).

## License

MIT
