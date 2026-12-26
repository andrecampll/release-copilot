# Notes for coding agents

## Commands

- Install: `npm install`
- Test: `npm test` (Vitest; the git and server tests create throwaway repositories in the system temp folder)
- Type check: `npm run typecheck`
- Build: `npm run build` (outputs `dist/`)

Run the tests and the type check before you call a change done.

## Conventions

- TypeScript, ES modules. Relative imports end in `.js`.
- Write the failing test first, then the code.
- Keep `src/core` free of I/O. Everything that touches git goes through `src/git`.
- Every tool returns text plus structured content that matches its output schema. Failures return `isError: true` with a readable message instead of throwing.
- Commit messages follow Conventional Commits. This repository releases itself with its own tools.

## Safety rules

- `create_release_tag` is the only tool that writes, and it must keep its approval gate: ask through elicitation, fail closed, and tag exactly the commit that was shown. Any new tool that tags, pushes, merges or writes files needs the same gate.
- Pushing stays with the person. Do not add a tool that pushes to a remote.
- Run git with `execFile` and an argument array, never through a shell.
- No secrets, tokens or company data in code, tests or fixtures.
