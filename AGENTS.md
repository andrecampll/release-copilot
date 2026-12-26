# Notes for coding agents

## Commands

- Install: `npm install`
- Test: `npm test` (Vitest; the git, server and agent tests create throwaway repositories in the system temp folder)
- Type check: `npm run typecheck`
- Build: `npm run build` (outputs `dist/`)

Run the tests and the type check before you call a change done.

## Conventions

- TypeScript, ES modules. Relative imports end in `.js`.
- Write the failing test first, then the code.
- Keep `src/core` free of I/O. Everything that touches git goes through `src/git`.
- Every tool returns text plus structured content that matches its output schema. Failures return `isError: true` with a readable message instead of throwing.
- Commit messages follow Conventional Commits. This repository releases itself with its own tools.
- Tests never call the Claude API: drive the agent with the scripted model in `test/helpers/model.ts`, and the eval harness with the fakes in `evals/agent/fakes.ts`.
- Eval cases live in `evals/agent/cases.ts`. After changing them, run `npx tsx evals/agent/write-cases-md.ts`; a test fails while `cases.md` is out of date.
- The docs cases read their files from `evals/retrieval/corpus`, so editing the corpus changes both evals: rerun `npm run eval:retrieval` and the oracle test. Mark a case `injection: true` exactly when it plants an instruction for AI tools; a test checks it.
- `npm run eval:retrieval` measures the docs search offline. After changing `src/core/docs.ts`, run it; `test/retrieval-evals.test.ts` keeps the measured numbers. Raise them when the search improves, and never lower them without saying why.
- `dashboard/data.js` is generated: refresh it with `npm run dashboard` after an eval run instead of editing it. The page shows only measured numbers, and `dashboard/collect.ts` strips local paths from the transcripts; keep both true.
- `npm run eval:agent` and `npm run eval:judge-audit` call the Claude API and are billed: run them only when the person asks. Passing `--approve-harness` is the person's decision, not the agent's.

## Safety rules

- `create_release_tag` is the only tool that writes, and it must keep its approval gate: ask through elicitation, fail closed, and tag exactly the commit that was shown. Any new tool that tags, pushes, merges or writes files needs the same gate.
- Pushing stays with the person. Do not add a tool that pushes to a remote.
- The agent reaches the tools only through MCP, and approval requests go to the person, never to the model. Do not add a way for the agent to approve its own tag, such as an auto-approve option.
- Run git with `execFile` and an argument array, never through a shell.
- Spans carry no prompt, notes, repository path or tool content. Keep it that way: a trace must be safe to share without the repository.
- No secrets, tokens or company data in code, tests or fixtures.
