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

In OpenCode, enter `/code README.md` to view and annotate a file, or `/code fix the startup message` to propose a change. Click a row and type your note, then click another row to add another. Use **Request changes** to send patch feedback; only **Approve exact patch** authorizes writing.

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

Example with custom port and source:

```bash
OPENCODE_PORT=4097 NUTCRACKER_SOURCE="git+[https://github.com/morgalut/nutcracker.git](https://github.com/morgalut/nutcracker.git)" ./install.sh
```

---

## Installed File Locations

| Path | Purpose |
| :--- | :--- |
| `~/.config/opencode/opencode.json` | Global theme, permissions, MCP server, and 4-agent model routing |
| `~/.config/opencode/AGENTS.md` | Mandatory delegation, token-discipline, and diff/new-file review rules |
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