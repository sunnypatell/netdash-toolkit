// vercel's ignoreCommand: exit 0 skips the build, exit 1 runs it
import { spawnSync } from "node:child_process"

const NOT_ON_THE_SITE = [
  ".github",
  ".husky",
  ".vscode",
  "Casks",
  "electron",
  "electron-builder.json",
  "firebase.json",
  "firestore.indexes.json",
  "firestore.rules",
  "tests",
  ":(glob)*.md",
]

const previous = process.env.VERCEL_GIT_PREVIOUS_SHA
if (!previous) process.exit(1)

const exclude = NOT_ON_THE_SITE.map((path) =>
  path.startsWith(":(") ? path.replace(":(", ":(exclude,") : `:(exclude)${path}`
)
// a commit outside vercel's shallow clone makes git fail, which counts as changed
const diff = spawnSync("git", ["diff", "--quiet", previous, "HEAD", "--", ".", ...exclude])
process.exit(diff.status === 0 ? 0 : 1)
