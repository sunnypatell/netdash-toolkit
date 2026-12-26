"use client"

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import { useRouter } from "next/navigation"
import { useTheme } from "next-themes"
import { loadQuickAnswer, useQuickEngine } from "@/components/use-quick-answer"
import { setSlashKey, useSlashKeyOn } from "@/components/use-slash-key"
import { useProjects } from "@/contexts/project-context"
import {
  actionItem,
  searchGroups,
  type OmniGroup,
  type OmniItem,
  type OmniPage,
} from "@/lib/omnibox"
import { handOff } from "@/lib/tool-handoff"

const PAGES: readonly OmniPage[] = [
  {
    id: "page:home",
    label: "Home",
    detail: "Every tool on one page",
    href: "/",
    words: "start dashboard all tools",
  },
  {
    id: "page:projects",
    label: "Projects",
    detail: "Results and notes you saved",
    href: "/projects/",
    words: "saved history notes",
  },
  {
    id: "page:docs",
    label: "Docs",
    detail: "How each tool works and where its data comes from",
    href: "/docs/",
    external: true,
    words: "documentation help guide manual",
  },
  {
    id: "page:about",
    label: "About and changelog",
    detail: "What NetDash is and what is new",
    href: "/about/",
    words: "version release",
  },
  {
    id: "page:privacy",
    label: "Privacy",
    detail: "What each tool sends, and what an account stores",
    href: "/legal/privacy/",
    words: "data personal cookies tracking delete",
  },
  {
    id: "page:terms",
    label: "Terms and acceptable use",
    detail: "The rules, and what comes without a warranty",
    href: "/legal/",
    words: "legal conditions disclaimer student project",
  },
  {
    id: "page:credits",
    label: "Credits and licences",
    detail: "The data and software NetDash is built on",
    href: "/legal/credits/",
    words: "attribution open source license mit",
  },
]

const THEMES = [
  ["light", "Light theme", "day bright mode appearance"],
  ["dark", "Dark theme", "night mode appearance"],
  ["system", "System theme", "auto mode appearance light dark"],
] as const

export function usePages(): OmniPage[] {
  const { setTheme } = useTheme()
  const slash = useSlashKeyOn()
  return useMemo(
    () => [
      ...PAGES,
      ...THEMES.map(([theme, label, words]) => ({
        id: `theme:${theme}`,
        label,
        detail: "Change how NetDash looks",
        words,
        run: () => setTheme(theme),
      })),
      {
        id: "slash",
        label: slash ? "Turn off the / shortcut" : "Turn on the / shortcut",
        detail: slash ? "Ctrl K and Cmd K keep working" : "Press / on any page to search",
        words: "keyboard slash hotkey key",
        run: () => setSlashKey(!slash),
      },
    ],
    [setTheme, slash]
  )
}

const PAGE_STEP = 8
const NONE: OmniGroup[] = []

interface OmniboxOptions {
  // stands in the field until something is typed
  initial?: string
  // listed before anything is typed
  idle?: OmniGroup[]
  onLeave?: () => void
}

export type Omnibox = ReturnType<typeof useOmnibox>

export function useOmnibox({ initial = "", idle = NONE, onLeave }: OmniboxOptions = {}) {
  const router = useRouter()
  const listId = useId()
  const [edited, setEdited] = useState<string | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const { projects, sharedProjects } = useProjects()
  const pages = usePages()

  const typed = edited ?? initial
  const query = (held ?? typed).trim()
  const engine = useQuickEngine(query !== "")
  const answer = useMemo(
    () => (engine && query ? engine.quickAnswer(query) : null),
    [engine, query]
  )
  const problem = useMemo(
    () => (engine && query && !answer ? engine.whyNot(query) : null),
    [engine, query, answer]
  )
  const groups = useMemo(
    () =>
      query
        ? searchGroups(query, { answer, projects: [...projects, ...sharedProjects], pages })
        : idle,
    [query, answer, projects, sharedProjects, pages, idle]
  )
  const hint = useMemo(
    () => (engine && query && !problem && groups.length === 0 ? engine.unfinished(query) : null),
    [engine, query, problem, groups]
  )
  const items = useMemo(() => groups.flatMap((group) => group.items), [groups])
  const active = items.find((item) => item.id === chosen) ?? items[0] ?? null

  const asking = useRef<string | null>(null)
  useEffect(() => {
    asking.current = query
    return () => {
      asking.current = null
    }
  }, [query])

  const optionId = (item: OmniItem) => `${listId}-${item.id}`

  const setText = (text: string) => {
    setEdited(text)
    setHeld(null)
    setChosen(null)
  }
  const clear = () => setText("")

  const move = (step: number, wrap: boolean) => {
    if (items.length === 0) return
    const at = active ? items.indexOf(active) : -1
    const to = wrap
      ? (at + step + items.length) % items.length
      : Math.min(items.length - 1, Math.max(0, at + step))
    setChosen(items[to].id)
    document.getElementById(optionId(items[to]))?.scrollIntoView({ block: "nearest" })
  }

  const open = (item: OmniItem, newTab = false) => {
    if (item.paste) handOff(item.paste.slug, item.paste.text)
    // pasted text only exists in this tab
    if (newTab && item.href && !item.paste) {
      window.open(item.href, "_blank", "noopener")
      return
    }
    onLeave?.()
    if (item.run) item.run()
    else if (item.external && item.href) window.location.assign(item.href)
    else if (item.href) router.push(item.href)
  }

  const submit = async (newTab = false) => {
    if (query && !engine) {
      // enter can beat the recognisers on a slow connection, and a name match is not what an address wants
      const late = await loadQuickAnswer().then(
        (module) => module.quickAnswer(query),
        () => null
      )
      // the text changed or the box closed while they loaded
      if (asking.current !== query) return
      if (late) {
        open(actionItem(late.actions[0], "answer:0"), newTab)
        return
      }
    }
    if (active) open(active, newTab)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown") move(1, true)
    else if (event.key === "ArrowUp") move(-1, true)
    else if (event.key === "PageDown") move(PAGE_STEP, false)
    else if (event.key === "PageUp") move(-PAGE_STEP, false)
    else if (event.key === "Enter") void submit(event.ctrlKey || event.metaKey)
    else if (event.key === "Backspace" && held !== null) clear()
    else return
    event.preventDefault()
  }

  const hold = (text: string) => {
    setEdited("")
    setHeld(text)
    setChosen(null)
  }

  const onOptionClick = (item: OmniItem) => (event: MouseEvent) => {
    const elsewhere = event.ctrlKey || event.metaKey || event.shiftKey
    if (elsewhere && !item.paste) return
    event.preventDefault()
    open(item)
  }

  // what a screen reader hears once the typing stops
  const count = items.length === 1 ? "1 result" : `${items.length} results`
  const spoken = query ? [answer?.title ?? problem ?? hint, count].filter(Boolean).join(". ") : ""

  return {
    listId,
    typed,
    held,
    query,
    answer,
    problem,
    hint,
    groups,
    active,
    optionId,
    setText,
    clear,
    submit,
    onKeyDown,
    hold,
    onOptionClick,
    spoken,
  }
}
