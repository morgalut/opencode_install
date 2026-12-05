# OpenCode Multi-Agent & Desktop Setup

A single-file, idempotent Linux installer (`https://github.com/morgalut/opencode_install.git`) that provisions **OpenCode** with a 4-model orchestration pipeline, token-saving **Nutcracker MCP** integration, strict human-in-the-loop diff/new-file approvals, and automatic background desktop startup.

---

## What Gets Installed & Configured

1. **Core Binaries:** Installs `uv`/`uvx` and the official `opencode` CLI (`~/.opencode/bin/opencode`) if not already present.
2. **4-Model Orchestration Pipeline (`~/.config/opencode/opencode.json`):**
   - **`orchestrator` (`anthropic/claude-opus-4-5` — Primary):** Plans tasks, delegates every request to subagents, and synthesizes the final response (`edit: deny`, `bash: deny`).
   - **`scout` (`google/gemini-2.5-flash` — Subagent):** Read-only codebase researcher with exclusive access to `nutcracker_*` MCP tools to minimize prompt token usage.
   - **`coder` (`anthropic/claude-sonnet-4-5` — Subagent):** Implements code edits and runs tests (`edit: ask`, `bash: ask`).
   - **`reviewer` (`openai/o3` — Subagent):** Read-only auditor that inspects diffs against previous Git versions and reviews new files for edge cases and security issues.
3. **Visual Diff & Human Approval Rules (`~/.config/opencode/AGENTS.md`):**
   - Enforces side-by-side/unified diff inspection (`tui.diff_style: auto`) before modifying existing files.
   - Requires full content preview and explicit user approval (`ask`) before creating new files or running shell commands.
   - Blocks automatic `git commit` and `git push` actions.
4. **Zero-Touch Desktop Autostart (`systemd` + XDG Autostart):**
   - Registers and starts `opencode.service` (`systemd --user`) on `http://127.0.0.1:4096`.
   - Adds `~/.config/autostart/opencode.desktop` so OpenCode launches automatically in a standalone desktop window upon login.
   - Adds an `oc` shell helper to `~/.bashrc` to open the desktop window on demand.

---

## Quick Install (Fresh Linux Machine)

### Option A: One-Line Remote Install
Run the installer directly from GitHub while passing the `nutcracker` Git repository URL as the first argument:

```bash
curl -fsSL [https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh](https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh) | bash -s -- "git+[https://github.com/morgalut/nutcracker.git](https://github.com/morgalut/nutcracker.git)"