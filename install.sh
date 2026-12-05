#!/usr/bin/env bash
set -euo pipefail

# Override via first CLI arg or env var:
#   ./install.sh "git+https://github.com/OWNER/nutcracker.git"
#   ./install.sh "https://github.com/OWNER/nutcracker/raw/main/dist/nutcracker-0.1.0-py3-none-any.whl"
NUTCRACKER_SOURCE="${1:-${NUTCRACKER_SOURCE:-git+https://github.com/OWNER/nutcracker.git}}"
OPENCODE_PORT="${OPENCODE_PORT:-4096}"
OPENCODE_URL="http://127.0.0.1:${OPENCODE_PORT}"

export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"

echo "==> [1/6] Checking base dependencies (curl, git, uv/uvx)..."
for cmd in curl git; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: '$cmd' is required. Install it first (e.g., sudo apt update && sudo apt install -y curl git)." >&2
    exit 1
  fi
done

if ! command -v uvx >/dev/null 2>&1; then
  echo "    Installing uv / uvx..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

echo "==> [2/6] Installing OpenCode CLI..."
if ! command -v opencode >/dev/null 2>&1; then
  curl -fsSL https://opencode.ai/install | bash
  export PATH="$HOME/.opencode/bin:$PATH"
else
  echo "    OpenCode already installed at $(command -v opencode)"
fi

echo "==> [3/6] Writing ~/.config/opencode/opencode.json..."
mkdir -p "$HOME/.config/opencode"
if [ -f "$HOME/.config/opencode/opencode.json" ]; then
  cp "$HOME/.config/opencode/opencode.json" "$HOME/.config/opencode/opencode.json.bak.$(date +%s)"
fi

cat << EOF > "$HOME/.config/opencode/opencode.json"
{
  "\$schema": "https://opencode.ai/config.json",
  "theme": "tokyonight",
  "tui": {
    "diff_style": "auto"
  },
  "default_agent": "orchestrator",
  "permission": {
    "edit": "ask",
    "bash": {
      "*": "ask",
      "git status": "allow",
      "git diff*": "allow",
      "git log*": "allow"
    }
  },
  "mcp": {
    "nutcracker": {
      "type": "local",
      "command": [
        "uvx",
        "--from",
        "${NUTCRACKER_SOURCE}",
        "nutcracker-mcp"
      ],
      "enabled": true
    }
  },
  "tools": {
    "nutcracker_*": false
  },
  "agent": {
    "orchestrator": {
      "description": "Mandatory coordinator. Never edits files directly; delegates every task to scout, coder, and reviewer.",
      "mode": "primary",
      "model": "anthropic/claude-opus-4-5",
      "permission": {
        "edit": "deny",
        "bash": "deny",
        "task": {
          "*": "allow"
        }
      }
    },
    "scout": {
      "description": "Read-only codebase researcher using nutcracker MCP tools to minimize token usage.",
      "mode": "subagent",
      "model": "google/gemini-2.5-flash",
      "tools": {
        "nutcracker_*": true
      },
      "permission": {
        "edit": "deny",
        "bash": "deny"
      }
    },
    "coder": {
      "description": "Implements code changes and runs verification tests with human approval.",
      "mode": "subagent",
      "model": "anthropic/claude-sonnet-4-5",
      "permission": {
        "edit": "ask",
        "bash": "ask"
      }
    },
    "reviewer": {
      "description": "Audits diffs against previous versions and reviews new files for bugs and security risks.",
      "mode": "subagent",
      "model": "openai/o3",
      "permission": {
        "edit": "deny",
        "bash": "deny"
      }
    }
  }
}
EOF

echo "==> [4/6] Writing global ~/.config/opencode/AGENTS.md..."
if [ -f "$HOME/.config/opencode/AGENTS.md" ]; then
  cp "$HOME/.config/opencode/AGENTS.md" "$HOME/.config/opencode/AGENTS.md.bak.$(date +%s)"
fi

cat << 'EOF' > "$HOME/.config/opencode/AGENTS.md"
# Mandatory Multi-Agent & Review Protocol

When acting as `orchestrator`, you MUST execute every user request by delegating to subagents via the `task` tool. Never answer codebase or implementation prompts alone.

## 1. Execution Pipeline
1. **Research (`scout`):** Always invoke `scout` first to map relevant files and retrieve context via `nutcracker` MCP tools.
2. **Implement (`coder`):** When creating or modifying code, pass `scout`'s findings to `coder` to apply changes and run verification tests.
3. **Audit (`reviewer`):** Before delivering the final answer, always invoke `reviewer` to inspect the diff or new files for edge cases, regressions, and security issues.
4. **Synthesize:** Combine all subagent reports into one clear final response.

## 2. Token & Context Discipline
- Always query `nutcracker` MCP tools to inspect code structure and context before falling back to full-file `read` calls.
- Only read full files when preparing targeted edits.

## 3. Code Reading, Diff Comparison & New-File Review
- **Existing files:** Always compare changes against the previous version (`git diff`), explain what changed and why, and pause for visual diff approval before writing.
- **New files:** Always present the target file path, architectural purpose, and full file content so the user can inspect the entire file before approving creation.
- **Git safety:** Never run `git commit` or `git push` automatically; leave changes for manual review.
EOF

echo "==> [5/6] Configuring systemd background server & desktop autostart..."
mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user" "$HOME/.config/autostart" "$HOME/.local/share/applications"

cat << EOF > "$HOME/.local/bin/opencode-desktop-launch"
#!/usr/bin/env bash
URL="${OPENCODE_URL}"

for _ in \$(seq 1 40); do
  if curl -sf "\$URL" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

for browser in google-chrome chromium chromium-browser brave-browser microsoft-edge; do
  if command -v "\$browser" >/dev/null 2>&1; then
    exec "\$browser" --app="\$URL" --class=OpenCode
  fi
done

exec xdg-open "\$URL"
EOF
chmod +x "$HOME/.local/bin/opencode-desktop-launch"

cat << EOF > "$HOME/.config/systemd/user/opencode.service"
[Unit]
Description=OpenCode Background Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
Environment="PATH=%h/.opencode/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
WorkingDirectory=%h
ExecStart=%h/.opencode/bin/opencode serve --hostname 127.0.0.1 --port ${OPENCODE_PORT}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

if systemctl --user daemon-reload >/dev/null 2>&1; then
  systemctl --user enable --now opencode.service
  echo "    systemd user service 'opencode.service' enabled and started."
else
  echo "    Note: systemd user session not active in this shell; start manually with 'opencode serve'."
fi

cat << EOF > "$HOME/.config/autostart/opencode.desktop"
[Desktop Entry]
Type=Application
Name=OpenCode
Comment=Autonomous AI Coding Workspace
Exec=$HOME/.local/bin/opencode-desktop-launch
Icon=utilities-terminal
Terminal=false
Categories=Development;IDE;
StartupWMClass=OpenCode
X-GNOME-Autostart-enabled=true
EOF

cp "$HOME/.config/autostart/opencode.desktop" "$HOME/.local/share/applications/opencode.desktop"

echo "==> [6/6] Adding 'oc' shortcut and PATH exports to ~/.bashrc..."
touch "$HOME/.bashrc"
if ! grep -q "# >>> opencode-setup >>>" "$HOME/.bashrc"; then
  cat << EOF >> "$HOME/.bashrc"

# >>> opencode-setup >>>
export PATH="\$HOME/.opencode/bin:\$HOME/.local/bin:\$PATH"
oc() {
  "\$HOME/.local/bin/opencode-desktop-launch" >/dev/null 2>&1 &
}
# <<< opencode-setup <<<
EOF
fi

echo ""
echo "Setup complete!"
echo "Next steps on this machine:"
echo "  1. Reload shell:     source ~/.bashrc"
echo "  2. Connect API keys: opencode auth"
echo "  3. Verify MCP:       opencode mcp list"
echo "  4. Open Desktop UI:  oc   (will also open automatically on every desktop login)"