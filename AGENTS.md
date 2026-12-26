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

- Tools stay read-only until stage 2 adds human approval gates. Do not add a tool that tags, pushes, merges or writes files without a gate.
- Run git with `execFile` and an argument array, never through a shell.
- No secrets, tokens or company data in code, tests or fixtures.
