// Test helpers: run the installer's own config/plugin steps in a throwaway HOME (no network, no service, no real config).
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const root = path.resolve(import.meta.dirname, "..")
export const installer = path.join(root, "install.sh")
export const installerText = fs.readFileSync(installer, "utf8")
export const fakeViewer = path.join(import.meta.dirname, "fake-viewer.mjs")

export function tmp(prefix = "rw-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function heredoc(name) {
  const match = new RegExp(`<<'${name}'[^\\n]*\\n([\\s\\S]*?)\\n${name}\\n`).exec(installerText)
  if (!match) throw new Error(`heredoc ${name} not found`)
  return match[1] + "\n"
}

export function region(start, end) {
  const i = installerText.indexOf(start)
  const j = installerText.indexOf(end, i)
  if (i < 0 || j < 0) throw new Error(`region ${start}..${end} not found`)
  return installerText.slice(i, j)
}

/** Runs installer steps 3 and 4 (config, instructions, viewer, /code command, plugin) against a fresh HOME. */
export function installFiles({ home = tmp("rw-home-"), mode = "deny", staging = "/tmp/opencode-test-staging", source = "git+https://example.invalid/nutcracker.git" } = {}) {
  const script = [
    "set -euo pipefail",
    `NUTCRACKER_SOURCE='${source}'`,
    `OPENCODE_SHELL_MODE='${mode}'`,
    `REVIEW_STAGING_DIR='${staging}'`,
    region('echo "==> [3/6]', 'echo "==> [5/6]'),
  ].join("\n")
  const result = spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" })
  return { home, config: path.join(home, ".config/opencode"), staging, result }
}

export function runVerify(config, mode, staging, extra = []) {
  const python = heredoc("VERIFY_PY")
  return spawnSync("python3", ["-I", "-", config, mode, staging, ...extra], { input: python, encoding: "utf8", env: { PATH: process.env.PATH, HOME: path.dirname(path.dirname(config)) } })
}
