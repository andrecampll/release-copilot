# Releasing

This page is for maintainers who publish new versions of Lumen.

## Versioning

Lumen follows semantic versioning. Breaking changes bump the major version, new features the minor version, and fixes and performance changes the patch version.

## Release notes

Write release notes for the people who use the client, not for the team.

- Start with `## <version>`, then use these sections in this order: `### Breaking changes`, `### Added`, `### Fixed`, `### Performance`.
- One line per change, in the past tense, citing the pull request and the short commit SHA.
- Every breaking change links the section of the upgrade guide that explains what users must do.
- Leave out chores, CI and test changes.

## Publishing

After the tag is pushed, CI builds the package and publishes it to npm with provenance. Check the npm page and the GitHub release before you announce the version.
