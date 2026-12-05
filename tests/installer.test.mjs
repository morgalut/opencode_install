import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { heredoc, installFiles, installer, installerText, runVerify, tmp } from "./helpers.mjs"

const STAGING = "/tmp/opencode-test-staging"

test("install.sh is valid bash", () => {
  const result = spawnSync("bash", ["-n", installer], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
})

test("bad OPENCODE_SHELL_MODE or REVIEW_STAGING_DIR stop the installer before any write", () => {
  const home = tmp("rw-home-")
  for (const env of [
    { OPENCODE_SHELL_MODE: "allow" },
    { REVIEW_STAGING_DIR: "relative/dir" },
    { REVIEW_STAGING_DIR: "/tmp/../etc" },
    { REVIEW_STAGING_DIR: "/tmp/with space" },
    { REVIEW_STAGING_DIR: "/tmp/dir/" },
    { REVIEW_STAGING_DIR: "/tmp/a|b" },
    { REVIEW_STAGING_DIR: path.dirname(home) }, // contains HOME
    { REVIEW_STAGING_DIR: home }, // is HOME
  ]) {
    const result = spawnSync("bash", [installer], { env: { PATH: process.env.PATH, HOME: home, ...env }, encoding: "utf8", timeout: 20000 })
    assert.equal(result.status, 2, `${JSON.stringify(env)}: ${result.stderr}`)
    assert.match(result.stderr, /OPENCODE_SHELL_MODE|REVIEW_STAGING_DIR/)
  }
  assert.deepEqual(fs.readdirSync(home), [], "nothing is created in HOME")
})

test("deny mode writes a V2-only config whose rules deny edit and shell for every agent", () => {
  const { config, result } = installFiles({ mode: "deny", staging: STAGING })
  assert.equal(result.status, 0, result.stderr)
  const settings = JSON.parse(fs.readFileSync(path.join(config, "opencode.json"), "utf8"))
  for (const legacy of ["permission", "tools", "agent", "plugin"]) assert.equal(legacy in settings, false, legacy)
  assert.ok(settings.mcp.servers.nutcracker)
  assert.equal(settings.default_agent, "orchestrator")
  assert.deepEqual(settings.permissions.slice(0, 3).map((r) => `${r.action}:${r.effect}`), ["edit:deny", "shell:deny", "reviewed_write:deny"])
  assert.ok(settings.policies.some((p) => p.action === "tool.use" && p.resource === "shell:*" && p.effect === "deny"))
  assert.ok(settings.policies.some((p) => p.action === "tool.use" && p.resource === "edit:*" && p.effect === "deny"))
  assert.ok(settings.policies.some((p) => p.resource === `edit:${STAGING}/*` && p.effect === "allow"))
  for (const [name, agent] of Object.entries(settings.agents)) {
    assert.equal("permission" in agent || "tools" in agent, false, name)
    assert.equal((agent.permissions ?? []).some((r) => r.action === "shell" && r.effect !== "deny"), false, `${name} must not re-enable shell`)
  }
  assert.deepEqual(Object.keys(settings.agents).sort(), ["build", "coder", "orchestrator", "reviewer", "scout"])
})

test("ask mode keeps the edit gate but lets only coder/build prompt for shell, with no shell policy", () => {
  const { config, result } = installFiles({ mode: "ask", staging: STAGING })
  assert.equal(result.status, 0, result.stderr)
  const settings = JSON.parse(fs.readFileSync(path.join(config, "opencode.json"), "utf8"))
  assert.equal(settings.policies.some((p) => p.resource === "shell:*"), false)
  const asks = Object.entries(settings.agents).filter(([, a]) => (a.permissions ?? []).some((r) => r.action === "shell" && r.effect === "ask")).map(([n]) => n)
  assert.deepEqual(asks.sort(), ["build", "coder"])
  assert.ok(settings.policies.some((p) => p.resource === "edit:*" && p.effect === "deny"))
})

test("installed instructions and /code command have their staging placeholder resolved and name the tools", () => {
  const { config } = installFiles({ staging: STAGING })
  const agents = fs.readFileSync(path.join(config, "AGENTS.md"), "utf8")
  const command = fs.readFileSync(path.join(config, "commands/code.md"), "utf8")
  assert.equal(agents.includes("__STAGING_DIR__"), false)
  assert.equal(command.includes("__STAGING_DIR__"), false)
  assert.ok(agents.includes(`under \`${STAGING}\``))
  for (const text of [agents, command]) assert.ok(text.includes("reviewed_write"))
  assert.ok(command.includes("code_view"))
  assert.equal(agents.includes("python3 ~/.config/opencode/code_review.py"), false, "agents have no shell, so no manual viewer command")
  assert.ok(agents.includes("Desktop approval before code writes"))
})

test("plugin files are installed, idempotent, and replaced files are backed up outside plugins/", () => {
  const first = installFiles({ staging: STAGING })
  const dir = path.join(first.config, "plugins/reviewed-write")
  assert.deepEqual(fs.readdirSync(dir).sort(), ["core.js", "index.js", "package.json"])
  assert.equal(fs.readFileSync(path.join(dir, "core.js"), "utf8"), heredoc("REVIEWED_WRITE_CORE"))
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).type, "module")
  assert.equal(fs.existsSync(path.join(first.config, "backups")), false, "no backup when nothing differed")
  fs.writeFileSync(path.join(dir, "core.js"), "// locally edited\n")
  const second = installFiles({ home: first.home, staging: STAGING })
  assert.equal(second.result.status, 0, second.result.stderr)
  assert.equal(fs.readFileSync(path.join(dir, "core.js"), "utf8"), heredoc("REVIEWED_WRITE_CORE"))
  const backups = fs.readdirSync(path.join(first.config, "backups"))
  assert.equal(backups.length >= 1 && backups.every((b) => b.startsWith("core.js.")), true, backups.join(","))
  assert.deepEqual(fs.readdirSync(path.join(first.config, "plugins")), ["reviewed-write"], "backups must not live under plugins/")
  assert.ok((fs.statSync(STAGING).mode & 0o777) !== undefined)
})

test("staged verification passes for both modes", () => {
  for (const mode of ["deny", "ask"]) {
    const { config, result } = installFiles({ mode, staging: STAGING })
    assert.equal(result.status, 0, result.stderr)
    const verify = runVerify(config, mode, STAGING)
    assert.equal(verify.status, 0, `${mode}: ${verify.stderr}`)
    assert.match(verify.stdout, /Verified V2 permissions/)
  }
})

function tamper(mutate, mode = "deny") {
  const { config } = installFiles({ mode, staging: STAGING })
  const file = path.join(config, "opencode.json")
  const settings = JSON.parse(fs.readFileSync(file, "utf8"))
  mutate(settings, config)
  fs.writeFileSync(file, JSON.stringify(settings, null, 2))
  return runVerify(config, mode, STAGING)
}

test("verification fails when someone re-enables edits or shell", () => {
  const cases = {
    "global edit ask": (s) => (s.permissions[0].effect = "ask"),
    "V1 permission block returns": (s) => (s.permission = { edit: "allow" }),
    "V1 agent tools": (s) => (s.agents.coder.tools = { "*": true }),
    "coder edit allow everywhere (policy removed too)": (s) => {
      s.policies = s.policies.filter((p) => p.resource !== "edit:*")
      s.agents.coder.permissions.push({ action: "edit", resource: "*", effect: "allow" })
    },
    "shell policy removed": (s) => (s.policies = s.policies.filter((p) => p.resource !== "shell:*")),
    "orchestrator may write": (s) => s.agents.orchestrator.permissions.push({ action: "reviewed_write", resource: "*", effect: "allow" }),
    "reviewer may stage": (s) => s.agents.reviewer.permissions = [{ action: "edit", resource: `${STAGING}/*`, effect: "allow" }],
    "reviewed_write global allow": (s) => (s.permissions[2].effect = "allow"),
  }
  for (const [label, mutate] of Object.entries(cases)) {
    const verify = tamper(mutate)
    assert.notEqual(verify.status, 0, `${label} should fail verification`)
    assert.match(verify.stderr, /Verification failed/, label)
  }
})

test("verification fails when plugin files are missing or the staging placeholder is unresolved", () => {
  const missing = tamper((s, config) => fs.rmSync(path.join(config, "plugins/reviewed-write/core.js")))
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /plugin file missing/)
  const { config } = installFiles({ staging: STAGING })
  const agentsFile = path.join(config, "AGENTS.md")
  fs.writeFileSync(agentsFile, fs.readFileSync(agentsFile, "utf8").replaceAll(STAGING, "__STAGING_DIR__"))
  const placeholder = runVerify(config, "deny", STAGING)
  assert.notEqual(placeholder.status, 0)
  assert.match(placeholder.stderr, /placeholder/)
})

test("verification fails on a stray second reviewed-write directory (it would load as a second plugin)", () => {
  const { config } = installFiles({ staging: STAGING })
  fs.cpSync(path.join(config, "plugins/reviewed-write"), path.join(config, "plugins/reviewed-write.bak"), { recursive: true })
  const verify = runVerify(config, "deny", STAGING)
  assert.notEqual(verify.status, 0)
  assert.match(verify.stderr, /second plugin/)
})

test("installer wires step 6 to the verifier with mode and staging and never auto-commits", () => {
  assert.match(installerText, /VERIFY_PY/)
  assert.match(installerText, /"\$OPENCODE_SHELL_MODE" "\$REVIEW_STAGING_DIR" --engine/)
  assert.equal(/git (commit|push)/.test(installerText.replace(/Never run `git commit` or `git push`[^\n]*/g, "")), false)
})
