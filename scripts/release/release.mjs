// pnpm release [--rc] [--dry-run]: tags the commit, waits for the build, then opens the homebrew pr
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { fail } from "./assets.mjs"

const REQUIRED = ["Quality (format, lint, types, tests)", "Build (web + electron pack)"]
const rc = process.argv.includes("--rc")
const dryRun = process.argv.includes("--dry-run")

const read = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim()
function run(command, ...args) {
  if (dryRun) return console.log(`would run: ${command} ${args.join(" ")}`)
  const { status } = spawnSync(command, args, { stdio: "inherit" })
  if (status !== 0) fail(`${command} ${args.slice(0, 2).join(" ")} failed`)
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"))
read("git", "fetch", "--quiet", "--tags", "origin", "main")
const tags = read("git", "tag", "--list", `v${version}*`).split("\n")

let tag = `v${version}`
if (tags.includes(tag)) fail(`${tag} is already tagged. Bump the version first`)
if (rc) {
  let n = 1
  while (tags.includes(`${tag}-rc.${n}`)) n++
  tag = `${tag}-rc.${n}`
}

const check = spawnSync(process.execPath, ["scripts/release/check-release.mjs", tag], {
  stdio: "inherit",
})
if (check.status !== 0) process.exit(1)

const head = read("git", "rev-parse", "HEAD")
const branch = read("git", "branch", "--show-current")
// a candidate may come from any pushed branch, a release only from main
const source = rc ? `origin/${branch}` : "origin/main"
const pushed = spawnSync("git", ["rev-parse", "--verify", "--quiet", source], { encoding: "utf8" })
if (head !== pushed.stdout.trim()) fail(`HEAD has to be the same commit as ${source}`)
if (read("git", "status", "--porcelain")) fail("Commit or discard your local changes first")

const checksUrl = `repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`
const { check_runs: checks } = JSON.parse(read("gh", "api", checksUrl))
for (const name of REQUIRED) {
  const found = checks.find((entry) => entry.name === name)
  // an auto-merged commit has no run of its own, and the release workflow repeats these gates anyway
  if (!found) console.log(`"${name}" has not run on ${head.slice(0, 7)}`)
  else if (found.conclusion !== "success") {
    fail(`"${name}" is ${found.conclusion ?? found.status} on ${head.slice(0, 7)}`)
  }
}

run("git", "tag", tag, head)
run("git", "push", "origin", tag)

function releaseRun() {
  const query = ["--workflow=release.yml", `--branch=${tag}`, "--json=databaseId"]
  return JSON.parse(read("gh", "run", "list", ...query))[0]?.databaseId
}
let id = dryRun ? "<run>" : undefined
for (let tries = 0; !id && tries < 30; tries++) {
  await sleep(4000)
  id = releaseRun()
}
if (!id) fail(`No release run started for ${tag}. Look at the Actions tab`)
run("gh", "run", "watch", String(id), "--exit-status", "--interval=30")

if (!rc) {
  // github counts checks on a pr opened by a person, not on one opened by a workflow's own token
  const caskBranch = `bot/cask-${tag}`
  const title = `chore(homebrew): updated the cask to ${tag}`
  const body = `points \`Casks/netdash.rb\` at the ${tag} dmgs, using the digests in its checksums.txt`
  run("gh", "pr", "create", "--base=main", "--head", caskBranch, "--title", title, "--body", body)
  run("gh", "pr", "merge", caskBranch, "--auto", "--squash")
}
console.log(`${tag} is ${dryRun ? "ready to release" : "released"}`)
