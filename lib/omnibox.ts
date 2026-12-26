import { itemKind } from "@/lib/projects/item-kind"
import { openLink, reportHref } from "@/lib/projects/item-link"
import type { Project } from "@/lib/projects/model"
import type { QuickAction, QuickAnswer } from "@/lib/quick-answer/shared"
import { getToolBySlug, searchTools, type ToolDefinition } from "@/lib/tool-registry"
import { askedWords, isNamedBy, startsEvery } from "@/lib/tool-search"

export interface OmniItem {
  id: string
  label: string
  detail?: string
  href?: string
  // the docs are a separate static site and github is another one, so the router cannot open them
  external?: boolean
  // text for the tool's own field, handed over in memory
  paste?: { slug: string; text: string }
  run?: () => void
}

export const isOffSite = (item: OmniItem) => item.href?.startsWith("https:") ?? false

export interface OmniGroup {
  id: string
  label: string
  items: OmniItem[]
}

export interface OmniPage extends OmniItem {
  // what else people call it
  words: string
  // phrases that mean this page, although a tool has the same words
  means?: readonly string[]
}

interface Sources {
  answer: QuickAnswer | null
  projects: readonly Project[]
  pages: readonly OmniPage[]
}

const TOOLS_MAX = 20
const TOOLS_BESIDE_ANSWER = 6
const PROJECTS_MAX = 5
// nothing longer is the name of anything
const NAME_MAX = 100

export const toolItem = (tool: ToolDefinition, group = "tool"): OmniItem => ({
  id: `${group}:${tool.slug}`,
  label: tool.title,
  detail: tool.description,
  href: `/tools/${tool.slug}/`,
})

export const actionItem = (action: QuickAction, id: string): OmniItem => ({
  id,
  label: action.label,
  detail: getToolBySlug(action.slug)?.title,
  href: action.href,
  paste: action.paste === undefined ? undefined : { slug: action.slug, text: action.paste },
})

function projectItems(query: string, projects: readonly Project[]): OmniItem[] {
  const has = (text: string | undefined) => text?.toLowerCase().includes(query) ?? false
  const named = projects
    .filter((p) => has(p.name) || has(p.description) || p.tags.some(has))
    .slice(0, PROJECTS_MAX)
    .map((p) => ({
      id: `project:${p.id}`,
      label: p.name,
      detail: `Project, ${p.items.length} saved`,
      href: `/projects/?project=${encodeURIComponent(p.id)}`,
    }))
  const saved = projects
    .flatMap((p) => p.items.map((item) => ({ item, project: p })))
    .filter(({ item }) => has(item.name) || has(item.notes))
    .slice(0, PROJECTS_MAX)
    .flatMap(({ item, project }) => {
      const link =
        item.type === "report"
          ? { href: reportHref(project.id, item.id), tool: itemKind(item).tool }
          : openLink(project.id, item)
      if (!link) return []
      return [
        {
          id: `item:${project.id}:${item.id}`,
          label: item.name,
          detail: `${link.tool?.title ?? "Report"}, saved in ${project.name}`,
          href: link.href,
        },
      ]
    })
  return [...named, ...saved]
}

function pageItems(query: string, pages: readonly OmniPage[]): OmniPage[] {
  const words = askedWords(query)
  if (query.length < 2 || words.length === 0) return []
  return pages.filter((page) => startsEvery(`${page.label} ${page.words}`, words))
}

const isMeant = (query: string, page: OmniPage) =>
  (query.length >= 3 && page.label.toLowerCase().startsWith(query)) ||
  (page.means ?? []).some((phrase) => ` ${query} `.includes(` ${phrase} `))

// what was typed, answered as places to go: tools that take it, tools named like it, saved work, pages
export function searchGroups(text: string, { answer, projects, pages }: Sources): OmniGroup[] {
  const query = text.trim().toLowerCase()
  const groups: OmniGroup[] = []
  if (answer) {
    groups.push(
      {
        id: "answer",
        label: "Open it in a tool",
        items: answer.actions.map((action, i) => actionItem(action, `answer:${i}`)),
      },
      {
        id: "more",
        label: "Also takes this",
        items: (answer.more ?? []).map((action, i) => actionItem(action, `more:${i}`)),
      }
    )
  }
  if (query.length > 0 && query.length <= NAME_MAX) {
    const named = pageItems(query, pages)
    const pageGroup: OmniGroup = { id: "pages", label: "Pages and settings", items: named }
    // nobody searches for a tool by mailbox or link
    const found = /@|:\/\//.test(query) ? [] : searchTools(query)
    const pagesFirst =
      named.some((page) => isMeant(query, page)) ||
      (found.length > 0 && !isNamedBy(found[0], askedWords(query)))
    if (pagesFirst) groups.push(pageGroup)
    groups.push(
      {
        id: "tools",
        label: "Tools",
        items: found
          .slice(0, answer ? TOOLS_BESIDE_ANSWER : TOOLS_MAX)
          .map((tool) => toolItem(tool)),
      },
      {
        id: "projects",
        label: "Saved in projects",
        items: query.length > 1 ? projectItems(query, projects) : [],
      }
    )
    if (!pagesFirst) groups.push(pageGroup)
  }
  return groups.filter((group) => group.items.length > 0)
}
