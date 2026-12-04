# Bharat AthletiQ release checks

For every major push or release, read [the release skill](skills/bharat-athletiq-release/SKILL.md). Review its coverage against the change, update affected cases and steps, and run the full release check before pushing. Major changes include changes to scout ranking, prompts, providers, verification, intake, publication, storage, public data contracts, browser workflows, and runtime dependencies.

Group related edits into small, working checkpoints. After each batch, review the diff for private files and credentials, run the checks appropriate to the change, then commit and push to the configured upstream. Verify the remote branch contains the commit.
