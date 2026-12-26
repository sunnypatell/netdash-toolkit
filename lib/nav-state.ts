// the sidebar's memory: hidden or not, and which groups were opened
const HIDDEN_KEY = "netdash-nav-hidden"
const OPEN_KEY = "netdash-nav-open"

export interface NavState {
  hidden: boolean
  open: readonly string[]
}

export const NAV_DEFAULT: NavState = { hidden: false, open: [] }
export const NAV_BOOT_STYLE = "netdash-nav-boot"

let state: NavState | null = null
const listeners = new Set<() => void>()

function read(): NavState {
  try {
    const open: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]")
    return {
      hidden: localStorage.getItem(HIDDEN_KEY) === "1",
      open: Array.isArray(open) ? open.filter((id): id is string => typeof id === "string") : [],
    }
  } catch {
    return NAV_DEFAULT
  }
}

export const navState = (): NavState => (state ??= read())

function update(next: NavState) {
  state = next
  try {
    localStorage.setItem(HIDDEN_KEY, next.hidden ? "1" : "0")
    localStorage.setItem(OPEN_KEY, JSON.stringify(next.open))
  } catch {
    // blocked storage only costs the memory, never the click
  }
  for (const listener of listeners) listener()
}

export const setNavHidden = (hidden: boolean) => update({ ...navState(), hidden })

export function setGroupOpen(id: string, open: boolean) {
  const rest = navState().open.filter((other) => other !== id)
  update({ ...navState(), open: open ? [...rest, id] : rest })
}

export function subscribeNav(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// runs before the first paint: the static page cannot know any of this, and the sidebar must not jump
export const NAV_BOOT = `(function(){try{var s=localStorage,c="";
if(s.getItem("${HIDDEN_KEY}")==="1")c+="[data-nav=desktop]{display:none!important}[data-brand]{display:flex!important}";
JSON.parse(s.getItem("${OPEN_KEY}")||"[]").forEach(function(id){if(/^[a-z]+$/.test(id))c+="[data-nav-group="+id+"]{display:block!important}"});
var n=JSON.parse(s.getItem("netdash-pinned-tools")||"[]").length;
if(n)c+="[data-nav-pins]{min-height:"+(2.5+2*Math.min(n,12))+"rem}";
if(c){var e=document.createElement("style");e.id="${NAV_BOOT_STYLE}";e.textContent=c;document.head.appendChild(e)}}catch(e){}})()`
