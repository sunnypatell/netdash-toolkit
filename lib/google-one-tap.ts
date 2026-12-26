const SCRIPT = "https://accounts.google.com/gsi/client"

let loading: Promise<void> | null = null

function loadScript(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = SCRIPT
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      loading = null
      reject(new Error("Google sign-in script failed to load"))
    }
    document.head.appendChild(script)
  })
  return loading
}

// needs https and a registered domain, so local builds and the desktop app never load it
export function oneTapClientId(): string | null {
  if (typeof window === "undefined" || window.location.protocol !== "https:") return null
  return process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || null
}

// called when the sign-in dialog opens, never on a page load; returns what closes the prompt
export function offerOneTap(
  clientId: string,
  parentId: string,
  onToken: (idToken: string) => void
): () => void {
  let cancelled = false
  loadScript()
    .then(() => {
      const google = window.google?.accounts?.id
      if (cancelled || !google) return
      google.initialize({
        client_id: clientId,
        callback: ({ credential }) => onToken(credential),
        cancel_on_tap_outside: false,
        // inside the dialog: a modal blocks clicks on everything else on the page
        prompt_parent_id: parentId,
        use_fedcm_for_prompt: true,
      })
      google.prompt()
    })
    // the button beside it does the same job
    .catch(() => {})
  return () => {
    cancelled = true
    window.google?.accounts?.id?.cancel()
  }
}
