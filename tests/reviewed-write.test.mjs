import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, before } from "node:test"
import { pathToFileURL } from "node:url"
import { fakeViewer, installFiles, tmp } from "./helpers.mjs"

// The plugin under test is the artifact the installer writes, not a separate copy.
let core, plugin, pluginDir
before(async () => {
  const installed = installFiles({ staging: "/tmp/opencode-test-staging" })
  assert.equal(installed.result.status, 0, installed.result.stderr)
  pluginDir = path.join(installed.config, "plugins/reviewed-write")
  core = await import(pathToFileURL(path.join(pluginDir, "core.js")).href)
  plugin = (await import(pathToFileURL(path.join(pluginDir, "index.js")).href)).default
})

const sha = (text) => createHash("sha256").update(text).digest("hex")

function project(files = { "src/app.txt": "one\ntwo\nthree\n" }) {
  const dir = fs.realpathSync(tmp("rw-proj-"))
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), content)
  }
  return dir
}

function cfgFor(dir, extra = {}) {
  return core.normalizeOptions({ viewerCommand: [process.execPath, fakeViewer], protectedDirs: [], reviewerConsultation: "off", ...extra }, { directory: dir })
}

function stage(text) {
  const dir = tmp("rw-stage-")
  const file = path.join(dir, "proposal.diff")
  fs.writeFileSync(file, text)
  return file
}

function viewer(options) {
  process.env.FAKE_VIEWER = JSON.stringify(options)
}

const MODIFY = `diff --git a/src/app.txt b/src/app.txt
--- a/src/app.txt
+++ b/src/app.txt
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
`
const CREATE = `diff --git a/docs/new.txt b/docs/new.txt
new file mode 100644
--- /dev/null
+++ b/docs/new.txt
@@ -0,0 +1,2 @@
+hello
+world
`
const DELETE = `diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
`
const RENAME = `diff --git a/old.txt b/moved.txt
similarity index 100%
rename from old.txt
rename to moved.txt
`

test("approved patch modifies, creates, deletes and renames exactly as shown", async () => {
  const dir = project({ "src/app.txt": "one\ntwo\nthree\n", "old.txt": "bye\n", "r/old.txt": "same\n" })
  const patch = MODIFY + CREATE + DELETE + `diff --git a/r/old.txt b/r/moved.txt\nsimilarity index 100%\nrename from r/old.txt\nrename to r/moved.txt\n`
  const marker = path.join(tmp(), "marker")
  viewer({ decision: "approved", marker })
  const result = await core.reviewedWrite({ patchPath: stage(patch) }, cfgFor(dir))
  assert.equal(result.status, "applied", JSON.stringify(result))
  assert.equal(fs.readFileSync(path.join(dir, "src/app.txt"), "utf8"), "one\nTWO\nthree\n")
  assert.equal(fs.readFileSync(path.join(dir, "docs/new.txt"), "utf8"), "hello\nworld\n")
  assert.equal(fs.existsSync(path.join(dir, "old.txt")), false)
  assert.equal(fs.existsSync(path.join(dir, "r/old.txt")), false)
  assert.equal(fs.readFileSync(path.join(dir, "r/moved.txt"), "utf8"), "same\n")
  assert.equal(result.sha256, sha(patch))
  assert.equal(fs.readFileSync(marker, "utf8").trim().split("\n").length, 1, "viewer opened exactly once")
})

test("the viewer receives a private copy, and editing the original patch afterwards cannot change what is written", async () => {
  const dir = project()
  const patchPath = stage(MODIFY)
  const marker = path.join(tmp(), "marker")
  viewer({ decision: "approved", marker, originalPatch: patchPath, mutatePatch: MODIFY.replace("+TWO", "+EVIL") })
  const result = await core.reviewedWrite({ patchPath }, cfgFor(dir))
  assert.equal(result.status, "applied", JSON.stringify(result))
  assert.equal(fs.readFileSync(path.join(dir, "src/app.txt"), "utf8"), "one\nTWO\nthree\n")
  const viewed = JSON.parse(fs.readFileSync(marker, "utf8")).args.at(-1)
  assert.notEqual(viewed, patchPath)
})

test("declined, changes_requested, crash, garbage and digest mismatch never write", async () => {
  const cases = [
    [{ decision: "declined" }, "declined"],
    [{ decision: "changes_requested", comments: [{ line: 4, text: "rename" }] }, "changes_requested"],
    [{ exit: 3 }, "viewer_unavailable"],
    [{ garbage: true }, "viewer_unavailable"],
    [{ decision: "approved", sha256Override: "0".repeat(64) }, "rejected"],
    [{ decision: "yes-please" }, "declined"],
  ]
  for (const [options, status] of cases) {
    const dir = project()
    viewer(options)
    const result = await core.reviewedWrite({ patchPath: stage(MODIFY) }, cfgFor(dir))
    assert.equal(result.status, status, JSON.stringify(options))
    assert.equal(fs.readFileSync(path.join(dir, "src/app.txt"), "utf8"), "one\ntwo\nthree\n", JSON.stringify(options))
    if (status === "changes_requested") assert.deepEqual(result.comments, [{ line: 4, text: "rename" }])
  }
})

test("a missing viewer executable is viewer_unavailable, not a write", async () => {
  const dir = project()
  const result = await core.reviewedWrite({ patchPath: stage(MODIFY) }, cfgFor(dir, { viewerCommand: ["/nonexistent/viewer"] }))
  assert.equal(result.status, "viewer_unavailable")
  assert.equal(fs.readFileSync(path.join(dir, "src/app.txt"), "utf8"), "one\ntwo\nthree\n")
})

test("a target edited while the review window is open is reported stale and left untouched", async () => {
  const dir = project()
  const target = path.join(dir, "src/app.txt")
  viewer({ decision: "approved", mutateFile: { path: target, content: "one\ntwo\nthree\nchanged elsewhere\n" } })
  const result = await core.reviewedWrite({ patchPath: stage(MODIFY) }, cfgFor(dir))
  assert.equal(result.status, "stale", JSON.stringify(result))
  assert.equal(fs.readFileSync(target, "utf8"), "one\ntwo\nthree\nchanged elsewhere\n")
})

test("unsafe or unsupported patches are rejected before any viewer opens", async () => {
  const marker = path.join(tmp(), "marker")
  const outside = tmp("rw-outside-")
  const dir = project({ "real.txt": "x\n" })
  fs.symlinkSync(outside, path.join(dir, "link"))
  fs.symlinkSync(path.join(dir, "real.txt"), path.join(dir, "alias.txt"))
  const plain = (name) => `diff --git a/${name} b/${name}\nnew file mode 100644\n--- /dev/null\n+++ b/${name}\n@@ -0,0 +1 @@\n+x\n`
  const cases = {
    "parent escape": plain("../escape.txt"),
    "absolute": plain("/tmp/abs.txt"),
    ".git": plain(".git/hooks/pre-commit"),
    "nested .git": plain("sub/.git/config"),
    "symlinked directory": plain("link/pwn.txt"),
    "symlinked file": `diff --git a/alias.txt b/alias.txt\n--- a/alias.txt\n+++ b/alias.txt\n@@ -1 +1 @@\n-x\n+y\n`,
    "binary": "diff --git a/b.bin b/b.bin\nnew file mode 100644\nindex 0000000..e69de29\nGIT binary patch\nliteral 1\nIcmZ\n\nliteral 0\nHcmV?d00001\n\n",
    "symlink creation": "diff --git a/l b/l\nnew file mode 120000\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc/passwd\n\\ No newline at end of file\n",
    "mode change": "diff --git a/real.txt b/real.txt\nold mode 100644\nnew mode 100755\n",
    "does not apply": MODIFY.replace("-two", "-nope"),
    "garbage": "this is not a patch\n",
    "empty": "",
  }
  for (const [label, patch] of Object.entries(cases)) {
    viewer({ decision: "approved", marker })
    const result = await core.reviewedWrite({ patchPath: stage(patch) }, cfgFor(dir))
    assert.equal(result.status, "rejected", `${label}: ${JSON.stringify(result)}`)
  }
  assert.equal(fs.existsSync(marker), false, "viewer must never open for a rejected patch")
  assert.deepEqual(fs.readdirSync(outside), [])
  assert.equal(fs.readFileSync(path.join(dir, "real.txt"), "utf8"), "x\n")
})

test("rename sources are validated like targets (numstat only reports the destination)", async () => {
  const marker = path.join(tmp(), "marker")
  const dir = project({ ".git/config": "[core]\n", "cfg/secret.txt": "s\n", "fine.txt": "f\n" })
  const rename = (from, to) => `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`
  const cases = {
    ".git source": [rename(".git/config", "stolen.txt"), cfgFor(dir)],
    "parent-escape source": [rename("../outside.txt", "in.txt"), cfgFor(dir)],
    "protected source": [rename("cfg/secret.txt", "copy.txt"), cfgFor(dir, { protectedDirs: [path.join(dir, "cfg")] })],
    "quoted source": [`diff --git "a/q\\303\\251" b/q\nsimilarity index 100%\nrename from "q\\303\\251"\nrename to q\n`, cfgFor(dir)],
  }
  for (const [label, [patch, cfg]] of Object.entries(cases)) {
    viewer({ decision: "approved", marker })
    const result = await core.reviewedWrite({ patchPath: stage(patch) }, cfg)
    assert.equal(result.status, "rejected", `${label}: ${JSON.stringify(result)}`)
  }
  assert.equal(fs.existsSync(marker), false)
  assert.equal(fs.existsSync(path.join(dir, "stolen.txt")), false)
  assert.deepEqual(core.renameSources("rename from a/b c.txt\nrename to x\n"), ["a/b c.txt"])
})

test("protected directories (the OpenCode config) and roots outside the project are refused", async () => {
  const dir = project({ "cfg/opencode.json": "{}\n" })
  const patch = `diff --git a/cfg/opencode.json b/cfg/opencode.json\n--- a/cfg/opencode.json\n+++ b/cfg/opencode.json\n@@ -1 +1 @@\n-{}\n+{"x":1}\n`
  viewer({ decision: "approved" })
  const blocked = await core.reviewedWrite({ patchPath: stage(patch) }, cfgFor(dir, { protectedDirs: [path.join(dir, "cfg")] }))
  assert.equal(blocked.status, "rejected")
  assert.match(blocked.message, /protected/)
  const elsewhere = await core.reviewedWrite({ patchPath: stage(MODIFY), root: tmp("rw-elsewhere-") }, cfgFor(dir))
  assert.equal(elsewhere.status, "rejected")
  assert.match(elsewhere.message, /outside the allowed project roots/)
  const noRoots = await core.reviewedWrite({ patchPath: stage(MODIFY) }, core.normalizeOptions({}, {}))
  assert.equal(noRoots.status, "rejected")
})

test("patchPath must be an absolute regular file", async () => {
  const dir = project()
  const link = path.join(tmp(), "link.diff")
  fs.symlinkSync(stage(MODIFY), link)
  for (const patchPath of ["relative.diff", link, tmp(), undefined]) {
    const result = await core.reviewedWrite({ patchPath }, cfgFor(dir))
    assert.equal(result.status, "rejected", String(patchPath))
  }
})

test("a permission denial from authorize propagates before the viewer opens", async () => {
  const dir = project()
  const marker = path.join(tmp(), "marker")
  viewer({ decision: "approved", marker })
  const seen = []
  await assert.rejects(
    core.reviewedWrite({ patchPath: stage(MODIFY) }, cfgFor(dir), { authorize: async (resources) => { seen.push(resources); throw new Error("denied by rule") } }),
    /denied by rule/,
  )
  assert.deepEqual(seen, [[path.join(dir, "src/app.txt")]])
  assert.equal(fs.existsSync(marker), false)
  assert.equal(fs.readFileSync(path.join(dir, "src/app.txt"), "utf8"), "one\ntwo\nthree\n")
})

test("file modes: executable bit on creation, existing mode preserved on modify", async () => {
  const dir = project({ "run.sh": "echo a\n" })
  fs.chmodSync(path.join(dir, "run.sh"), 0o755)
  const patch =
    `diff --git a/run.sh b/run.sh\n--- a/run.sh\n+++ b/run.sh\n@@ -1 +1 @@\n-echo a\n+echo b\n` +
    `diff --git a/new.sh b/new.sh\nnew file mode 100755\n--- /dev/null\n+++ b/new.sh\n@@ -0,0 +1 @@\n+echo n\n`
  viewer({ decision: "approved" })
  assert.equal((await core.reviewedWrite({ patchPath: stage(patch) }, cfgFor(dir))).status, "applied")
  assert.equal(fs.statSync(path.join(dir, "run.sh")).mode & 0o777, 0o755)
  // Created files follow git's rule (0777 minus the user's umask), so assert the executable bits, not the exact mode.
  assert.equal(fs.statSync(path.join(dir, "new.sh")).mode & 0o111, 0o111 & ~process.umask())
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith(".")), [], "no leftover temp files")
})

test("parseNumstat and checkRelative", () => {
  assert.deepEqual(core.parseNumstat(Buffer.from("1\t2\ta b.txt\0")), [{ paths: ["a b.txt"], binary: false }])
  assert.deepEqual(core.parseNumstat(Buffer.from("0\t0\t\0old\0new\0")), [{ paths: ["old", "new"], binary: false }])
  assert.equal(core.parseNumstat(Buffer.from("-\t-\timg.png\0"))[0].binary, true)
  assert.throws(() => core.parseNumstat(Buffer.from("garbage\0")))
  for (const bad of ["", "/x", "../x", "a/../../x", "a//b", "./a", ".git/x", "a/.GIT/x", "C:/x"]) assert.ok(core.checkRelative(bad), bad)
  assert.equal(core.checkRelative("src/a b/ü.txt"), undefined)
})

test("code_view returns row notes, rejects non-files, and never writes", async () => {
  const dir = project({ "a.py": "print(1)\n" })
  const marker = path.join(tmp(), "marker")
  viewer({ decision: "changes_requested", comments: [{ line: 1, text: "why" }], marker })
  const result = await core.viewFile({ path: path.join(dir, "a.py") }, cfgFor(dir))
  assert.equal(result.status, "viewed")
  assert.deepEqual(result.comments, [{ line: 1, text: "why" }])
  const args = JSON.parse(fs.readFileSync(marker, "utf8")).args
  assert.ok(args.includes("--view"))
  assert.equal(args.at(-1).endsWith("a.py"), true)
  assert.equal((await core.viewFile({ path: dir }, cfgFor(dir))).status, "rejected")
  assert.equal((await core.viewFile({ path: "rel.py" }, cfgFor(dir))).status, "rejected")
  assert.equal(fs.readFileSync(path.join(dir, "a.py"), "utf8"), "print(1)\n")
})

test("plugin glue: registers both tools, routes permission.assert, disposes cleanly", async () => {
  const dir = project()
  const registered = {}
  let disposed = false
  const asserts = []
  const ctx = {
    options: { viewerCommand: [process.execPath, fakeViewer], protectedDirs: [], reviewerConsultation: "off" },
    location: { directory: dir },
    tool: {
      transform: async (callback) => {
        callback({ add: (tool) => (registered[tool.name] = tool), namespace() {} })
        return { dispose: async () => { disposed = true } }
      },
    },
    permission: { assert: async (request) => { asserts.push(request) } },
  }
  assert.equal(plugin.id, "reviewed-write")
  const cleanup = await plugin.setup(ctx)
  assert.deepEqual(Object.keys(registered).sort(), ["code_view", "reviewed_write"])
  assert.equal(registered.reviewed_write.options.codemode, false)
  assert.deepEqual(registered.reviewed_write.input.required, ["patchPath"])
  viewer({ decision: "approved" })
  const out = await registered.reviewed_write.execute({ patchPath: stage(MODIFY) }, { sessionID: "ses_1", agent: "coder", messageID: "msg_1", id: "call_1", signal: new AbortController().signal })
  assert.equal(JSON.parse(out.content).status, "applied")
  assert.equal(asserts.length, 1)
  assert.equal(asserts[0].action, "reviewed_write")
  assert.equal(asserts[0].agent, "coder")
  assert.deepEqual(asserts[0].resources, [path.join(dir, "src/app.txt")])
  assert.deepEqual(asserts[0].source, { type: "tool", messageID: "msg_1", id: "call_1" })
  await cleanup()
  assert.equal(disposed, true)
})

test("tool input cannot choose or influence the viewer", () => {
  const registered = {}
  plugin.setup({ options: {}, location: { directory: "/x" }, tool: { transform: async (cb) => (cb({ add: (t) => (registered[t.name] = t) }), { dispose() {} }) }, permission: {} })
  return Promise.resolve().then(() => {
    for (const tool of Object.values(registered)) assert.equal(tool.input.additionalProperties, false)
    assert.deepEqual(Object.keys(registered.reviewed_write.input.properties).sort(), ["patchPath", "root"])
  })
})
