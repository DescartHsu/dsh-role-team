# Release privacy

Before committing or publishing this fork, review examples and changes for real names, client or project details, local paths, credentials and session content. Use synthetic examples. Check any screenshots, image metadata and release attachments manually. Keep private terms in the local Git directory in the optional file returned by `git rev-parse --git-path role-team-private-terms`, one per line. Never commit that file.

- Run `npm run release:check -- --staged` against the index before committing. Review outgoing commits and commit messages before pushing.
- Build and test the candidate. Place the release notes and the packed archive outside the working tree. Run `npm run release:check -- --archive <package.tgz> --notes <notes.md>` before publishing, including manual and `--ignore-scripts` releases.
- Resolve findings and rebuild if necessary. Publish only the reviewed notes and the exact verified archive. Compare the downloaded GitHub and npm archives with that archive.

The automated checks catch common patterns. They cannot identify all confidential content or redact repository history.
