import { useEffect } from "react"

// a plain #link starts a history entry the router did not write, and going back to it would change only the address
export function useJumpLinks() {
  useEffect(() => {
    let before = { path: "", state: null as unknown }
    const onClick = () => {
      before = { path: window.location.pathname, state: window.history.state }
    }
    const onJump = () => {
      if (window.history.state === null && before.path === window.location.pathname) {
        window.history.replaceState(before.state, "")
      }
    }
    window.addEventListener("click", onClick, true)
    window.addEventListener("hashchange", onJump)
    return () => {
      window.removeEventListener("click", onClick, true)
      window.removeEventListener("hashchange", onJump)
    }
  }, [])
}
