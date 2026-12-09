# Warren Coordinator

A Claude Code and Codex plugin with one skill, `coordinator`. It teaches a
coding-agent session to run Warren worker runs like sub-agents through the
`warren` CLI: start or resume a coordinator, brief and dispatch workers
(GateReeve-governed when it applies), wait for changes, act on questions,
failures, ready pull requests and stalled workers, steer a worker with the
human's exact words, and report what needs the human.

The coordinator never merges, releases or deploys. Only the human decides
those steps.

Install and use: [docs/coordinator-skill.md](https://github.com/TrentBrown/warren/blob/main/docs/coordinator-skill.md).

This directory is generated from `plugin-src/` in the Warren repository by
`bun run gen:plugins`. Edit the source there, not here.
