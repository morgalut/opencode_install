// Stand-in for code_review.py. Behavior comes from the FAKE_VIEWER env var (JSON), so tests never open a window.
//   { decision, comments, sha256Override, captureInsights:"/path", mutateFile:{path,content}, mutatePatch:"text", marker:"/path", exit:N, garbage:true }
import { createHash } from "node:crypto"
import fs from "node:fs"

const args = process.argv.slice(2)
const patchFile = args.at(-1)
const options = JSON.parse(process.env.FAKE_VIEWER ?? "{}")
const insightsAt = args.indexOf("--insights")
const insightsPath = insightsAt >= 0 ? args[insightsAt + 1] : undefined
if (options.marker) fs.appendFileSync(options.marker, JSON.stringify({ args, insightsMode: insightsPath ? fs.statSync(insightsPath).mode & 0o777 : undefined }) + "\n")
if (insightsPath && options.captureInsights) fs.copyFileSync(insightsPath, options.captureInsights)
const digest = createHash("sha256").update(fs.readFileSync(patchFile)).digest("hex")
if (options.mutateFile) fs.writeFileSync(options.mutateFile.path, options.mutateFile.content)
if (options.mutatePatch) fs.writeFileSync(options.originalPatch, options.mutatePatch)
if (options.exit) process.exit(options.exit)
if (options.garbage) {
  console.log("not json")
  process.exit(0)
}
const result = { decision: options.decision ?? "declined", sha256: options.sha256Override ?? digest }
if (options.comments) result.comments = options.comments
console.log(JSON.stringify(result))
