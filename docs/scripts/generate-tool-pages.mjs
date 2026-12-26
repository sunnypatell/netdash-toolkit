// writes src/content/docs/tools/ from the tool registry, so per-tool prose cannot drift
import { mkdir, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { categories, inCategory, isOffline, serviceFor, tools } from "./read-registry.mjs"

const OUT_DIR = fileURLToPath(new URL("../src/content/docs/tools", import.meta.url))
const SERVICES_LINK = "/docs/privacy/what-leaves-your-device/#every-service"

const WHEN = {
  run: "when you run it",
  link: "when you run it or open a link to a result",
  open: "as soon as the page opens",
}

const list = (items) =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format([...new Set(items)])

const toolLink = ({ slug, title }) => `[${title}](/tools/${slug}/)`

// no edit link: these files are not in the repository
const frontmatter = (title, description) =>
  `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\neditUrl: false\n---\n`

function whatLeaves({ runtime = {} }) {
  const { thirdParty = [], sends, starts = "run" } = runtime
  if (thirdParty.length === 0) return "Runs on your device. Nothing you enter is sent."
  const names = list(thirdParty.map((host) => serviceFor(host)?.name ?? host))
  return `${sends ? `Sends ${sends} to` : "Asks"} ${names} ${WHEN[starts]}.`
}

function whatDesktopAdds({ runtime = {} }) {
  if (!runtime.desktopOnly?.length) return []
  const adds = `The desktop app adds ${list(runtime.desktopOnly)}.`
  return runtime.desktopTarget ? [`${adds} That test reaches only the host you name.`] : [adds]
}

function toolSection(tool) {
  const notes = [whatLeaves(tool), ...whatDesktopAdds(tool)]
  if (tool.projectItemType) notes.push("You can save a result to a project.")
  if (tool.notInLink) notes.push(`A copied link leaves out ${tool.notInLink}.`)
  return [
    `## ${tool.title}`,
    `${tool.description}. [Open the tool](/tools/${tool.slug}/).`,
    tool.features.map((feature) => `- ${feature}`).join("\n"),
    notes.join(" "),
  ].join("\n\n")
}

function lede(offline, total) {
  if (offline === total) return "None of them sends what you enter anywhere."
  const services = `[What leaves your device](${SERVICES_LINK}) says what each service receives.`
  if (offline === 0) return `All of them ask outside services. ${services}`
  return `${offline} of them never send what you enter. The rest ask outside services. ${services}`
}

function categoryPage({ id, label, description }) {
  const inside = inCategory(id)
  return [
    frontmatter(`${label} tools`, `${description}. What each tool does and what it sends.`),
    `${description}. ${inside.length} tools. ${lede(inside.filter(isOffline).length, inside.length)}`,
    ...inside.map(toolSection),
  ].join("\n\n")
}

function overviewPage() {
  const offline = tools.filter(isOffline).length
  return [
    frontmatter("All tools", `The ${tools.length} tools in NetDash Toolkit, by category.`),
    `${tools.length} tools in ${categories.length} categories. ${offline} of them never send what you enter. The others ask outside services, and each one says which under its title.`,
    ...categories.map(({ id, label, description }) =>
      [
        `## [${label}](/docs/tools/${id}/)`,
        `${description}: ${inCategory(id).map(toolLink).join(", ")}.`,
      ].join("\n\n")
    ),
  ].join("\n\n")
}

// the pages sit inside the tree that format:check covers
async function formatter() {
  try {
    const prettier = await import("prettier")
    const config = await prettier.resolveConfig(OUT_DIR)
    return (source) => prettier.format(source, { ...config, parser: "markdown" })
  } catch {
    console.warn("[docs] prettier is not installed, so the tool pages are written as they are")
    return (source) => source
  }
}

const pages = [["index.md", overviewPage()]]
for (const category of categories) {
  if (inCategory(category.id).length === 0) {
    throw new Error(`[docs] ${category.id} has no tools, so the sidebar would link to nothing`)
  }
  pages.push([`${category.id}.md`, categoryPage(category)])
}

const format = await formatter()
await rm(OUT_DIR, { recursive: true, force: true })
await mkdir(OUT_DIR, { recursive: true })
for (const [name, source] of pages) await writeFile(path.join(OUT_DIR, name), await format(source))

console.log(`[docs] wrote ${pages.length} pages for ${tools.length} tools`)
