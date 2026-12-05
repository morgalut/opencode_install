# OpenCode Multi-Agent & Desktop Setup

A single-file, idempotent Linux installer (`https://github.com/morgalut/opencode_install.git`) that provisions **OpenCode** with a 4-model orchestration pipeline, token-saving **Nutcracker MCP** integration, strict human-in-the-loop diff/new-file approvals, and automatic background desktop startup.

---

## What Gets Installed & Configured

1. **Core Binaries:** Installs `uv`/`uvx` and the official `opencode` CLI (`~/.opencode/bin/opencode`) if not already present.
2. **4-Model Orchestration Pipeline (`~/.config/opencode/opencode.json`):**
   - **`orchestrator` (`anthropic/claude-opus-4-5` — Primary):** Plans tasks, delegates every request to subagents, and synthesizes the final response (no `edit`, no `shell`, no `reviewed_write`).
   - **`scout` (`google/gemini-2.5-flash` — Subagent):** Read-only codebase researcher with exclusive access to `nutcracker_*` MCP tools to minimize prompt token usage.
   - **`coder` (`anthropic/claude-sonnet-4-5` — Subagent):** Stages patches under the staging directory and applies them only through the `reviewed_write` tool after desktop approval. It has no `edit` and, by default, no `shell` (see [Reviewed writes](#reviewed-writes)); the built-in `build` agent gets the same two exceptions.
   - **`reviewer` (`openai/o3` — Subagent):** Read-only auditor that inspects diffs against previous Git versions and reviews new files for edge cases and security issues.
3. **Visual Diff & Human Approval Rules (`~/.config/opencode/AGENTS.md`):**
   - Enforces side-by-side/unified diff inspection (`tui.diff_style: auto`) before modifying existing files.
   - Requires full content preview and explicit user approval before creating new files. The installer enforces this for built-in file tools through OpenCode `permissions`, `policies` and the `reviewed_write` plugin tool, not only through instructions; see [Reviewed writes](#reviewed-writes).
   - Opens a VS Code Dark+ desktop patch review with syntax highlighting and inline line notes. Requesting changes or closing the window does not authorize a write. Requires Python 3 with Tk and Pygments.
   - Blocks automatic `git commit` and `git push` actions.
4. **Zero-Touch Desktop Autostart & Smart Launcher (`systemd` + XDG Autostart):**
   - Registers and starts `opencode.service` (`systemd --user`) on `http://127.0.0.1:4096`.
   - Adds `~/.config/autostart/opencode.desktop` so OpenCode launches automatically in a standalone desktop window upon login.
   - Configures both `opencode` and `oc` in `~/.bashrc` to auto-start the server if needed and open the standalone desktop app window while preserving all CLI subcommands.

---

## Quick Install (Fresh Linux Machine)

Run this Linux installer as your normal desktop user, without sudo. It checks writable installation directories; macOS and native Windows stop before any changes. No kernel permissions are required. At completion it checks the CLI, viewer imports, `/code` command, configuration and, when started, the user service.

### Option A: One-Line Remote Install (Default Git Repo)
Install directly from GitHub using the default `morgalut/nutcracker` repository:

```bash
curl -fsSL [https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh](https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh) | bash
```

### Option B: Install from a Pre-Built `.whl` File or Custom URL
Pass a `.whl` URL or custom Git source as the first argument:

```bash
curl -fsSL [https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh](https://raw.githubusercontent.com/morgalut/opencode_install/main/install.sh) | bash -s -- "[https://github.com/morgalut/nutcracker/raw/main/dist/nutcracker-0.1.0-py3-none-any.whl](https://github.com/morgalut/nutcracker/raw/main/dist/nutcracker-0.1.0-py3-none-any.whl)"
```

### Option C: Clone & Run Locally

```bash
git clone [https://github.com/morgalut/opencode_install.git](https://github.com/morgalut/opencode_install.git)
cd opencode_install
chmod +x install.sh
./install.sh
```

---

## Start reviewing code

In OpenCode, enter `/code README.md` to view and annotate a file (the `code_view` tool), or `/code fix the startup message` to propose a change (`coder` stages a patch and calls `reviewed_write`). Click a row and type your note, then click another row to add another. Switch the patch between **Inline (overlay)** and **Side by side** with the *Layout* buttons (see below). Use **Request changes** to send patch feedback; only **Approve exact patch** authorizes writing.

## Reviewed writes

The installer connects `code_review.py` to OpenCode so that file changes made by agents go through the desktop review. It uses three documented OpenCode V2 mechanisms; the instructions in `AGENTS.md` remain, but are no longer the only layer.

| Layer | What it does | Where |
| :--- | :--- | :--- |
| `permissions` | Denies the `edit` action (covers `edit`, `write` and `patch`) and `shell` for every agent, denies `reviewed_write` globally, then allows `reviewed_write` and edits under the staging directory for `coder` and `build` only. | `opencode.json` |
| `policies` | `tool.use` statements `edit:*` and (default) `shell:*` hard-deny. A policy turns `allow`/`ask` into `deny`, so a later agent rule, a project `opencode.json`, or a saved "Allow always" cannot re-enable them. Only the staging directory is excepted. | `opencode.json` |
| `reviewed_write` tool | A plugin tool registered with `ctx.tool.transform`. The agent passes the path of a staged unified diff. The tool validates every target, dry-runs the patch on a private copy, **consults the reviewer agent's model about the diff (advisory, see below)**, **starts `code_review.py` itself** on a private copy of the exact bytes, and writes only if the viewer returns `approved` for that SHA-256 and every target is still byte-identical to what was checked. Declined, closed window, no display, crash, changed target, or digest mismatch all write nothing. | `~/.config/opencode/plugins/reviewed-write/` |
| `code_view` tool | Opens the read-only viewer for `/code path` and returns your row notes. It cannot write. | same plugin |

### Review layouts

The desktop review shows a patch in one of two layouts; choose with the *Layout* buttons, any time, without losing your notes:

| Layout | What you see |
| :--- | :--- |
| **Inline (overlay)** (default) | The classic unified diff: one column, removed and added lines interleaved, `+`/`-`/`@@` backgrounds. |
| **Side by side** | Two panes with line numbers: original (context and removed lines) on the left, new (context and added lines) on the right. A run of removals is paired with the additions that follow it; the shorter side is padded. File and hunk headers span the panes. Panes scroll together vertically. |

Both layouts highlight syntax per file (the language comes from each file's `+++` header, so multi-file patches work) and use the same notes: click any row, including a padded cell (it selects the row on the other side), and type. Notes are always reported as **patch line numbers** (`{"line": 7, "text": ...}`), whichever layout you used, so a note made in one layout means the same thing in the other. Context rows exist on both sides, and their note is shown on the right; notes on removed lines show on the left. `--view` (read-only file viewer for `/code path`) has no old/new sides, so it always uses the single-column layout and shows no layout buttons.

To start in side-by-side, run the viewer directly (`python3 ~/.config/opencode/code_review.py --layout side-by-side proposal.diff`); the plugin always starts it in the default layout.

### Reviewer consultation (advisory, fail closed)

Before the review window opens, `reviewed_write` asks the **`reviewer` agent's configured model** (`openai/o3` in the default configuration) to look at the proposed diff. The answer appears in the window as **insights grouped by file** in a panel that is **collapsed by default** (click its heading to expand it, then click a file heading to jump to it in the diff). The note box and the Decline / Request changes / Approve buttons are anchored to the bottom of the window and stay visible on small screens; only the diff pane shrinks. The panel opens by itself only when the insights are unusable, to show why Approve is disabled.

- **Privacy: the diff is sent to that model's provider.** The installer prints this as a notice before it installs anything. The prompt is fixed, generic instruction text plus the exact proposed unified diff, and nothing else: no other file contents, project path, session history or your name, and **not the reviewer agent's own system prompt** (the agent only decides *which model* is asked). A diff contains its changed lines and a few lines of context; a new or deleted file is a diff containing the whole file, so that content is sent. Make sure the provider is acceptable for the code you review. Diffs over 200 KiB are not sent (the consultation then fails, see below).
- **Advisory only.** Insights cannot approve, reject, or change anything. Approval is still only the exact-hash decision from the window: the viewer must return `approved` for the SHA-256 of the patch bytes it was started with, and every target must be unchanged. Insights are not part of that digest. They are stored with the patch SHA-256 they were generated for; the window shows the first 16 hex characters of that digest and refuses insights made for any other patch.
- **Fail closed.** If the reviewer agent does not exist or has no model, the model call fails, times out (2 minutes), returns something that is not the expected JSON, or the diff is too large, the tool returns `consultation_failed`: **no window opens and nothing is written.** If the window receives insights it cannot use (unreadable, or for a different patch), **Approve is disabled**; you can still decline or request changes.
- **Not an agent power.** The model call is made by the plugin, not by `code_review.py` (which has no network or model code), and the tool takes no parameter to skip or redirect it. Agents with `shell` denied cannot start the viewer. Insights are passed as a private `0600` JSON file in the same temporary directory as the private patch copy, via `--insights`; they are not returned to the calling agent.
- **Model output is untrusted text.** It is validated (only files of the patch, bounded counts and lengths, control characters removed) and displayed as plain text; it is never run or rendered as markup.

Plugin options (`reviewerConsultation`: `"required"` default, or `"off"`; `reviewerAgent`, default `reviewer`; `consultTimeoutMs`; `maxConsultBytes`) are read from the plugin's `options` in `opencode.json` using OpenCode's object form for `plugins` entries. Any value of `reviewerConsultation` other than the exact string `"off"` means required. Agents cannot change these options (edits to the OpenCode configuration directory are refused). Because `reviewed_write` is the only write route, a reviewer model that is not configured or not reachable blocks writes until you fix it or turn the consultation off.

The consultation uses OpenCode V2's `ctx.agent.get({ agentID }, { signal })` to read the reviewer's model (the documented signature takes optional request options, which carry an `AbortSignal`) and `ctx.experimental.generate.text({ model, prompt })` for a single stateless generation (no session, tools or history). The documented `generate.text` signature takes only that one argument, so no signal is passed to it; the plugin enforces the timeout and cancellation itself by racing the call and ignoring a late result. These signatures and the response shapes (`{ data: ... }` is unwrapped when present) were checked against the published V2 plugin docs and OpenAPI schema, **not against a running OpenCode**: the tests use a mock context. That generation API is documented as **experimental and may change**; if a future OpenCode changes or removes it, `reviewed_write` fails closed with `consultation_failed` rather than writing without the consultation.

Agents cannot start the viewer or choose its answer: with `shell` denied they cannot run `code_review.py`, and the tool takes no viewer, decision or digest parameter.

### What this does not guarantee

This is enforcement for OpenCode's built-in file tools, not a sandbox. Be clear about the boundary:

- **MCP servers and other plugins.** Their tools run in separate processes or code with their own file access. OpenCode permissions can only allow or deny calling them (the installer denies `nutcracker_*` except for `scout`); they cannot constrain what a connected server does with the files it can reach. Review every MCP server you add and deny its actions (`<server>_*`) where needed.
- **Other built-in tools that are not covered by `edit`/`shell`.** The tool registry also contains `opencode_worktree_*` (creates and removes git worktrees), `generate_image`/`generate_video`, `automation_*` and browser tools. They are not blocked by this installer. Add `permissions` rules for their actions if you do not want agents to use them.
- **`OPENCODE_SHELL_MODE=ask`.** A shell command can write any file you can, so approving one bypasses the reviewer. Use it only if you read each command. The default `deny` also blocks verification commands such as running tests; run those yourself in a terminal.
- **Anything outside OpenCode.** Other users, your own terminal, editors, the OpenCode HTTP API (OpenCode 2.4.5 lists an experimental `/api/experimental/fs/write` route; API clients are not agents and are not subject to agent permissions), and a plugin or config file you edit yourself are not restricted. The installer binds `opencode serve` to `127.0.0.1`; keep it that way and treat access to that port as access to your files.
- **Races.** Between the final digest check and the rename another process can still change a file. The window is small, not zero. Writes are atomic per file, not across files; if one write fails the tool attempts a rollback.
- **Fail closed, not fail safe for work.** If the plugin does not load, agents lose their only write path and cannot edit at all. Nothing silently falls back to unreviewed writes.
- **Refused by design:** binary files, symlinks and submodules, mode changes, `.git`, the OpenCode config directory (so an agent cannot rewrite its own gate), paths that resolve outside the project (including through symlinks), and patches over 1 MiB or 200 files. Edit those by hand.
- **Staging directory.** Agents can create files under `REVIEW_STAGING_DIR` (default `/tmp/opencode`) without the reviewer; that is where proposals are staged. Do not keep projects inside it. The installer refuses a staging directory that contains your home directory.

### Verifying the setup

The installer's last step checks these and exits non-zero on failure:

1. `opencode.json` uses the V2 `permissions`/`policies` lists and none of the V1 keys (`permission`, `tools`, `agent`, `plugin`) that could re-enable edits.
2. For every agent, the effective result of the rules is as intended (edit denied, `reviewed_write` only for `coder`/`build`, staging only for those two, `shell` denied or, in `ask` mode, `ask` for those two). This is checked in the file and again against OpenCode's own merged rules from `opencode debug agents --standalone`.
3. The three plugin files are present, pass `node --check` when Node is installed, and OpenCode logged loading `reviewed-write` without a warning or error.

To re-check later: `opencode debug agents --standalone` shows each agent's merged rules (later rules win), and `opencode debug config --standalone` shows the configuration sources including `policies`. Config changes apply live; no restart is needed.

### Running the tests

```bash
node --test tests/*.test.mjs   # Node 20.11+ (run on 22), git, python3 with Tk and Pygments; no network, no window, no real config
```

The tests extract the plugin from `install.sh` and run it against a fake viewer, install into a throwaway `HOME`, and confirm the verifier fails when edits or shell are re-enabled. They also cover the reviewer consultation (prompt contents and privacy, fail-closed cases, digest binding, the plugin glue against a mock V2 context) and extract `code_review.py` to test patch parsing, the side-by-side layout, note mapping and insights handling, plus a smoke run of the window code against stand-ins for Tk (including a check that the approval controls are packed bottom-first and the insights panel starts collapsed). No real window is opened and no model is called.

## Startup After Install (One-Time Activation)

API keys are never stored in this repository. Right after `install.sh` finishes on a new machine, run these four steps once:

1. **Reload your shell environment** so `opencode`, `uvx`, and the `oc` launcher are active:
   ```bash
   source ~/.bashrc
   ```
2. **Add your API keys** for Anthropic, Google, and OpenAI:
   ```bash
   opencode auth
   ```
3. **Verify `nutcracker` MCP and restart the background service** so the daemon loads your new credentials:
   ```bash
   opencode mcp list && systemctl --user restart opencode.service
   ```
4. **Launch the OpenCode Desktop window and initialize your project:**
   ```bash
   opencode
   ```
   Inside the window, select your repository folder from the top bar and run `/init` once to generate a project-level `AGENTS.md`.

### Verify Everything Is Running

```bash
# Confirm the background server is active
systemctl --user status opencode.service

# Confirm opencode.json parses cleanly and nutcracker MCP connects
opencode mcp list

# Confirm all 4 configured models are available
opencode models
```

---

## Everyday Startup & Command Reference

- **Automatic on login:** Whenever you reboot or log into your desktop, `opencode.service` and the OpenCode desktop window launch automatically with zero manual commands.
- **Opening on demand:** Type `opencode` or `oc` in any terminal, or click **OpenCode** in your desktop application menu.

| Command | Action |
| :--- | :--- |
| `opencode` | Auto-starts server if needed and opens the standalone desktop app window |
| `oc` | Same as `opencode` — opens the standalone desktop app window |
| `opencode desktop` | Opens the standalone desktop app window |
| `opencode tui` or `opencode .` | Starts the interactive terminal TUI in the current folder |
| `opencode auth` | Manage Anthropic, Google, and OpenAI API keys |
| `opencode mcp list` | Verify MCP server connection status (`nutcracker`) |
| `opencode run "<prompt>"` | Execute a headless one-shot prompt through the 4-model pipeline |

---

## Configuration Options

Override defaults via environment variables when running `install.sh`:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NUTCRACKER_SOURCE` | `git+https://github.com/morgalut/nutcracker.git` | Git URL, `.whl` URL, or local path passed to `uvx --from` |
| `OPENCODE_PORT` | `4096` | Localhost port used by `opencode.service` and the desktop launcher |
| `OPENCODE_SHELL_MODE` | `deny` | `deny` blocks `shell` for every agent, by permission and by policy. `ask` lets only `coder` and `build` request shell commands with a prompt; weaker, see [Reviewed writes](#reviewed-writes) |
| `REVIEW_STAGING_DIR` | `/tmp/opencode` | Only place agents may create files without the reviewer (patch staging). Absolute, no spaces or `..`, must not contain your home directory |

Example with custom port and source:

```bash
OPENCODE_PORT=4097 NUTCRACKER_SOURCE="git+[https://github.com/morgalut/nutcracker.git](https://github.com/morgalut/nutcracker.git)" ./install.sh
```

---

## Installed File Locations

| Path | Purpose |
| :--- | :--- |
| `~/.config/opencode/opencode.json` | Global theme, V2 `permissions` and `policies`, MCP server, and 4-agent model routing (previous file kept as `opencode.json.bak.<timestamp>`) |
| `~/.config/opencode/AGENTS.md` | Mandatory delegation, token-discipline, and diff/new-file review rules |
| `~/.config/opencode/code_review.py` | Desktop patch reviewer and read-only viewer (started by the plugin, never by agents) |
| `~/.config/opencode/plugins/reviewed-write/` | `package.json`, `core.js`, `index.js`: the `reviewed_write` and `code_view` tools. Auto-discovered; no `plugins` entry needed |
| `~/.config/opencode/backups/` | Previous copies of plugin files the installer replaced. Kept outside `plugins/`, which OpenCode loads |
| `$REVIEW_STAGING_DIR` (default `/tmp/opencode`) | Where agents stage proposed patches |
| `~/.config/systemd/user/opencode.service` | Auto-restarting user daemon running `opencode serve` |
| `~/.local/bin/opencode-desktop-launch` | Auto-starts server if needed and opens standalone `--app` window |
| `~/.config/autostart/opencode.desktop` | Triggers automatic desktop window launch upon graphical login |
| `~/.local/share/applications/opencode.desktop` | Application menu launcher entry |

---

## Useful Management Commands

- **Open Desktop Window Manually:** `opencode` or `oc`
- **View Background Server Logs:** `journalctl --user -u opencode.service -f`
- **Restart Background Server:** `systemctl --user restart opencode.service`
- **Disable Login Autostart:** `rm ~/.config/autostart/opencode.desktop`