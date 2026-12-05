import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { heredoc, tmp } from "./helpers.mjs"

// code_review.py is the artifact the installer writes (heredoc REVIEW_PY). No Tk window is created here: the Python
// tests import the module and exercise its pure helpers only.
const dir = tmp("cr-test-")
const viewer = path.join(dir, "code_review.py")
fs.writeFileSync(viewer, heredoc("REVIEW_PY"))
const python = (args, options = {}) => spawnSync("python3", ["-I", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir }, ...options })

test("code_review.py compiles", () => {
  const result = python(["-m", "py_compile", viewer])
  assert.equal(result.status, 0, result.stderr)
})

test("patch parsing, side-by-side layout, inline lines and insights helpers (no display)", () => {
  const result = python([path.join(import.meta.dirname, "code_review_helpers.py"), viewer], { env: { PATH: process.env.PATH, HOME: dir } })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stderr, /OK/)
})

test("the viewer never calls a model, the network or a subprocess", () => {
  const source = fs.readFileSync(viewer, "utf8")
  for (const forbidden of ["urllib", "http.client", "socket", "subprocess", "requests", "os.system", "openai", "anthropic"])
    assert.equal(source.includes(forbidden), false, forbidden)
})

test("the module exposes the original entry point and keeps inline as the default layout", () => {
  const script = `
import importlib.util, inspect, sys
spec = importlib.util.spec_from_file_location("cr", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
p = inspect.signature(m.review).parameters
assert list(p)[:2] == ["path", "browse"], list(p)
assert p["layout"].default == "inline" and p["insights_path"].default is None
`
  const result = python(["-c", script, viewer])
  assert.equal(result.status, 0, result.stderr)
})
