#!/usr/bin/env bash
set -euo pipefail

# Override via first CLI arg or env var:
#   ./install.sh
#   ./install.sh "https://github.com/morgalut/nutcracker/raw/main/dist/nutcracker-0.1.0-py3-none-any.whl"
NUTCRACKER_SOURCE="${1:-${NUTCRACKER_SOURCE:-git+https://github.com/morgalut/nutcracker.git}}"
OPENCODE_PORT="${OPENCODE_PORT:-4096}"

export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"

case "$(uname -s)" in
  Linux) ;;
  Darwin) echo "This Linux/systemd installer does not configure macOS. Do not grant kernel extensions or Full Disk Access." >&2; exit 2 ;;
  MINGW*|MSYS*|CYGWIN*|Windows_NT) echo "This installer does not configure native Windows. Use a Linux user environment with systemd; administrator or driver access is not required." >&2; exit 2 ;;
  *) echo "Unsupported operating system: $(uname -s)" >&2; exit 2 ;;
esac
if (( EUID == 0 )); then
  echo "Run as the desktop user, without sudo. No kernel or system-wide privileges are needed." >&2
  exit 2
fi
for target in "$HOME/.config/opencode" "$HOME/.config/systemd/user" "$HOME/.local/bin" "$HOME/.opencode/bin"; do
  parent=$target
  while [[ ! -e $parent ]]; do parent=$(dirname "$parent"); done
  if [[ ! -d $parent || ! -w $parent || ! -x $parent ]]; then
    echo "Cannot install as this user: $parent must be a writable, accessible directory." >&2
    exit 1
  fi
done

echo "==> [1/6] Checking base dependencies (curl, git, uv/uvx)..."
if ! python3 -c "import tkinter, pygments" 2>/dev/null; then
  echo "Desktop review requires Python 3, Tk and Pygments (Debian/Ubuntu: sudo apt install python3-tk python3-pygments)." >&2
  exit 1
fi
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

## Desktop approval before code writes (all projects and agents)
- Before modifying, creating, renaming or deleting code or configuration, prepare a proposal in a temporary directory only. Include target paths and purpose, an exact unified diff for existing files, and the complete content of each new file. Subagents may stage proposals but must not change the targets before approval.
- Use the VS Code Dark+ palette with language-aware syntax colors and editable notes beside each selected patch line.
- Open the desktop review automatically for the user: `python3 ~/.config/opencode/code_review.py /absolute/path/to/proposal.diff`. Do not substitute a chat snippet, terminal pager, or general instruction to proceed for the desktop decision.
- Apply only after the viewer returns `approved` for the SHA-256 of the exact patch shown and the original target contents still match. A comment requests revision: show the revised patch in the desktop UI again. Decline, close, failure to open the UI, or missing decision means do not write. Do not ask twice once the exact patch is approved.
EOF

cat <<'REVIEW_PY' > "$HOME/.config/opencode/code_review.py"
"""Show one proposed patch and report the user's decision. Never apply a patch."""
import hashlib
import json
from pygments.lexers import get_lexer_for_filename, TextLexer
from pygments.token import Token
from pygments.util import ClassNotFound
from pathlib import Path
import sys
import tkinter as tk
from tkinter import ttk


def review(path, browse=False):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    root = tk.Tk()
    # VS Code Dark+ palette: editor, sidebar, input, text, and focus accent.
    root.configure(background="#252526")
    style = ttk.Style(root)
    style.theme_use("clam")
    style.configure(".", background="#252526", foreground="#d4d4d4",
                    bordercolor="#454545", focuscolor="#007acc")
    style.configure("TEntry", fieldbackground="#3c3c3c", foreground="#ffffff",
                    insertcolor="#ffffff")
    style.configure("TButton", background="#3c3c3c", foreground="#ffffff")
    style.map("TButton", background=[("disabled", "#2d2d2d"), ("active", "#505050")],
              foreground=[("disabled", "#999999")])
    style.configure("Approve.TButton", background="#0e639c", foreground="#ffffff")
    style.map("Approve.TButton", background=[("disabled", "#2d2d2d"), ("active", "#1177bb")])
    style.configure("TScrollbar", background="#535353", troughcolor="#1e1e1e",
                    arrowcolor="#cccccc")
    root.title("OpenCode · Review proposed changes")
    root.geometry(f"{min(1150, root.winfo_screenwidth()*9//10)}x"
                  f"{min(850, root.winfo_screenheight()*8//10)}")
    frame = ttk.Frame(root, padding=14)
    frame.pack(fill="both", expand=True)
    ttk.Label(frame, text=(f"View code · {path.name}" if browse else "Review proposed changes"), font=("TkDefaultFont", 16, "bold")).pack(anchor="w")
    ttk.Label(frame, text="1. Click a row.   2. Type your note below.   3. Click another row for another note.   4. Send all notes together.").pack(anchor="w", pady=(2, 8))
    pane = ttk.Frame(frame)
    pane.pack(fill="both", expand=True)
    pane.rowconfigure(0, weight=1)
    pane.columnconfigure(0, weight=1)
    view = tk.Text(pane, wrap="none", font="TkFixedFont", padx=8, pady=6,
                   background="#1e1e1e", foreground="#d4d4d4", insertbackground="#ffffff",
                   selectbackground="#264f78", selectforeground="#ffffff", highlightthickness=0)
    view.grid(row=0, column=0, sticky="nsew")
    for axis, orient in (("x", "horizontal"), ("y", "vertical")):
        bar = ttk.Scrollbar(pane, orient=orient, command=getattr(view, axis+"view"))
        bar.grid(row=int(axis=="x"), column=int(axis=="y"), sticky="ew" if axis=="x" else "ns")
        view.configure(**{axis+"scrollcommand": bar.set})
    for tag, color in [("+", "#24432b"), ("-", "#512b2e"), ("@", "#203952")]:
        view.tag_configure(tag, background=color, foreground="#e0e0e0")
    for tag, color in {"keyword": "#c586c0", "string": "#ce9178", "comment": "#8dc27c",
                       "number": "#b5cea8", "function": "#dcdcaa", "type": "#4ec9b0",
                       "header": "#9cdcfe"}.items():
        view.tag_configure(tag, foreground=color)
    palette = [(Token.Comment, "comment"), (Token.Keyword, "keyword"), (Token.String, "string"),
               (Token.Number, "number"), (Token.Name.Function, "function"), (Token.Name.Class, "type"),
               (Token.Name.Builtin, "type"), (Token.Generic.Heading, "header"), (Token.Name, "header")]
    view.tag_configure("annotation", background="#343149", foreground="#d4bfff")
    lines = data.decode("utf-8").splitlines()
    lexer = TextLexer()
    if browse:
        try:
            lexer = get_lexer_for_filename(path.name)
        except ClassNotFound:
            pass
    for row, line in enumerate(lines, 1):
        view.insert("end", line+"\n", () if browse else (line[:1],))
        if not browse and line.startswith(("+++ ", "--- ")):
            filename = line[4:].split("\t")[0]
            if filename != "/dev/null":
                try:
                    lexer = get_lexer_for_filename(filename)
                except ClassNotFound:
                    lexer = TextLexer()
            view.tag_add("header", f"{row}.0", f"{row}.end")
        elif browse or line.startswith(("+", "-", " ")):
            prefix = 0 if browse else 1
            for offset, kind, value in lexer.get_tokens_unprocessed(line[prefix:]):
                tag = next((color for category, color in palette if kind in category), None)
                if tag:
                    view.tag_add(tag, f"{row}.{prefix+offset}", f"{row}.{prefix+offset+len(value)}")
    view.configure(state="disabled")
    location = tk.StringVar(value="Note for row 1:")
    notes = {}
    selected = 1
    def select_line(event):
        nonlocal selected
        number = view.index(f"@{event.x},{event.y}").split(".")[0]
        selected = min(int(number), len(lines))
        location.set(f"Note for row {selected}:")
        note.set(notes.get(selected, ""))
        box.focus_set()
    view.bind("<ButtonRelease-1>", select_line)
    ttk.Label(frame, textvariable=location).pack(anchor="w", pady=(8, 0))
    note = tk.StringVar()
    box = ttk.Entry(frame, textvariable=note)
    box.pack(fill="x", pady=4)
    actions = ttk.Frame(frame)
    actions.pack(fill="x")
    result = {"decision": "declined", "sha256": digest}
    def finish(decision):
        result.update(decision=decision)
        if decision == "changes_requested":
            result["comments"] = [{"line": row, "text": text} for row, text in sorted(notes.items())]
        root.destroy()
    ttk.Button(actions, text="Close" if browse else "Decline", command=lambda: finish("declined")).pack(side="left")
    approve = ttk.Button(actions, text="Approve exact patch", style="Approve.TButton",
                         command=lambda: finish("approved"))
    if not browse:
        approve.pack(side="right")
    revise = ttk.Button(actions, text="Request changes", command=lambda: finish("changes_requested"))
    revise.pack(side="right", padx=8)
    def update(*_):
        text = note.get().strip()
        if text:
            notes[selected] = text
        else:
            notes.pop(selected, None)
        if lines:
            view.configure(state="normal")
            end = f"{selected}.0 + {len(lines[selected-1])} chars"
            view.delete(end, f"{selected}.end")
            if text:
                view.insert(end, "    ◆ "+text, ("annotation",))
            view.configure(state="disabled")
        revise.configure(text=f"Send notes ({len(notes)})" if browse else f"Request changes ({len(notes)})")
        pending = bool(notes)
        approve.state(["disabled" if pending else "!disabled"])
        revise.state(["!disabled" if pending else "disabled"])
    note.trace_add("write", update)
    update()
    root.mainloop()
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="OpenCode desktop code viewer")
    parser.add_argument("--view", action="store_true", help="Read and annotate a source file; no approval action")
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    review(args.file, args.view)
REVIEW_PY

mkdir -p "$HOME/.config/opencode/commands"
cat <<'CODE_COMMAND' > "$HOME/.config/opencode/commands/code.md"
---
description: Open the desktop code viewer or start a reviewed code change
---
Use the OpenCode desktop review workflow. User request or file path: $ARGUMENTS

If empty, explain: `/code path/to/file.py` opens a file, or `/code fix …` starts a reviewed change.
For a file, resolve the supplied path as data, then open `python3 ~/.config/opencode/code_review.py --view FILE` with the path as a single quoted argument. Show returned row notes. Viewing or commenting does not authorize writes.
For a coding request, stage the proposed changes and open the exact patch in the desktop reviewer as required by the global instructions. Only apply a patch after explicit approval for its digest.
CODE_COMMAND

echo "==> [5/6] Configuring systemd background server & desktop autostart..."
mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user" "$HOME/.config/autostart" "$HOME/.local/share/applications"

cat << 'EOF' > "$HOME/.local/bin/opencode-desktop-launch"
#!/usr/bin/env bash
PORT="${OPENCODE_PORT:-4096}"
URL="http://127.0.0.1:${PORT}"

if ! curl -sf "$URL" >/dev/null 2>&1; then
  if command -v systemctl >/dev/null 2>&1 && systemctl --user is-enabled opencode.service >/dev/null 2>&1; then
    systemctl --user start opencode.service >/dev/null 2>&1 || true
  fi
fi

if ! curl -sf "$URL" >/dev/null 2>&1; then
  export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"
  nohup opencode serve --hostname 127.0.0.1 --port "$PORT" >/tmp/opencode-serve.log 2>&1 &
fi

for _ in $(seq 1 40); do
  if curl -sf "$URL" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

if command -v opencode-desktop >/dev/null 2>&1; then
  exec opencode-desktop
fi

for browser in google-chrome chromium chromium-browser brave-browser microsoft-edge; do
  if command -v "$browser" >/dev/null 2>&1; then
    exec "$browser" --app="$URL" --class=OpenCode
  fi
done

exec xdg-open "$URL"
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
ExecStart="$(command -v opencode)" serve --hostname 127.0.0.1 --port ${OPENCODE_PORT}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

service_started=false
if systemctl --user daemon-reload >/dev/null 2>&1; then
  systemctl --user enable --now opencode.service
  service_started=true
fi

echo "==> [6/6] Verifying the per-user installation..."
opencode --version
uvx --version
python3 - "$HOME/.config/opencode" <<'VERIFY_PY'
import json
import sys
from pathlib import Path
from runpy import run_path

config = Path(sys.argv[1])
settings = json.loads((config / "opencode.json").read_text())
if "nutcracker" not in settings.get("mcp", {}):
    sys.exit("Verification failed: Nutcracker configuration missing.")
viewer = run_path(str(config / "code_review.py"))
if not callable(viewer.get("review")):
    sys.exit("Verification failed: desktop review entry point missing.")
if "code_review.py --view" not in (config / "commands/code.md").read_text():
    sys.exit("Verification failed: /code command missing viewer integration.")
if "Desktop approval before code writes" not in (config / "AGENTS.md").read_text():
    sys.exit("Verification failed: global approval rule missing.")
VERIFY_PY
test -x "$HOME/.local/bin/opencode-desktop-launch"
if [[ $service_started == true ]]; then
  systemctl --user is-active --quiet opencode.service || { echo "OpenCode service failed to stay active." >&2; exit 1; }
  echo "Verified installation files, CLI and active user service."
else
  echo "Verified installation files and CLI. User systemd is unavailable; background service not verified." >&2
fi
printf '%s\n' "Open OpenCode and type /code to get started."
