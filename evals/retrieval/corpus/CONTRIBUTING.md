# Contributing

Thanks for helping. This guide covers the workflow for code changes.

## Development setup

Install the dependencies with `npm install` and run `npm run build` once.

## Running the tests

Run `npm test` before you open a pull request. The integration tests need `LUMEN_API_KEY` set to a sandbox key.

## Commit messages

We use Conventional Commits: `type(scope): subject`, such as `fix(orders): keep the cursor between pages`. Mark a breaking change with `!` after the type or a `BREAKING CHANGE:` footer. The release tooling reads these messages to pick the next version.

## Pull requests

Keep each pull request to one change, link the issue it closes, and add a test for every bug fix.
