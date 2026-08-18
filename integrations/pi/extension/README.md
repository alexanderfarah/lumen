# Pi Lumen Review

A [Pi coding agent](https://github.com/earendil-works/pi) extension for reviewing working-tree changes, commits, branches, worktrees, and GitHub pull requests in Lumen.

```text
/lumen-review → choose a target → annotate in Lumen → press s → Enter
→ annotations become the agent's next user message
```

## Install

Install Lumen, then install this repository as a Pi package:

```bash
cargo install --git https://github.com/alexanderfarah/lumen --locked
pi install git:github.com/alexanderfarah/lumen
```

Run `/reload` in an existing Pi session after installation.

To use another Lumen binary or a wrapper script:

```bash
export LUMEN_BIN=/absolute/path/to/lumen
```

## Usage

Run `/lumen-review` with no arguments for an interactive target picker. It can browse:

- uncommitted changes
- latest and recent commits
- local and remote branches
- Git worktrees
- open, merged, and closed GitHub pull requests
- a custom commit, range, branch, tag, PR number, or URL

Shortcuts:

```text
/lumen-review changes
/lumen-review commit
/lumen-review commit HEAD~3
/lumen-review pr
/lumen-review main...feature
```

GitHub pull-request browsing requires an authenticated `gh` CLI.

## Safe feedback handoff

Lumen owns the terminal while its TUI is open. Pi captures stdout only so annotations can be returned when you press `s` and confirm.

The extension treats stdout as untrusted terminal output: it removes control sequences and forwards only Lumen's structured annotation blocks. Fetch progress, spinners, and TUI metadata are discarded instead of entering the agent context. Pressing `q`, or submitting no annotations, sends nothing.

## Development

```bash
npm test --prefix integrations/pi/extension
pi --no-extensions --extension integrations/pi/extension/index.ts
```
