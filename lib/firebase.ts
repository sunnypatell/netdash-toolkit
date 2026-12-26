// every tool works signed out, so the sdk is never imported statically here; types erase
import type { FirebaseApp } from "firebase/app"
import type { Auth, GoogleAuthProvider, User } from "firebase/auth"
import type { Firestore } from "firebase/firestore/lite"

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
}

export const isFirebaseConfigured = (): boolean => {
  return !!(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId)
}

export interface FirebaseAuthServices {
  auth: Auth
  googleProvider: GoogleAuthProvider
}

let appPromise: Promise<FirebaseApp> | null = null
let authPromise: Promise<FirebaseAuthServices> | null = null
let firestorePromise: Promise<Firestore> | null = null

// `??=` caches a rejected promise, so one flaky chunk fetch would break sign-in for the session
function retryable<T>(load: () => Promise<T>, clear: () => void): Promise<T> {
  return load().catch((error: unknown) => {
    clear()
    throw error
  })
}

function ensureApp(): Promise<FirebaseApp> {
  appPromise ??= retryable(
    () =>
      import("firebase/app").then(({ initializeApp, getApps, getApp }) =>
        getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)
      ),
    () => {
      appPromise = null
    }
  )
  return appPromise
}

// resolves null when the app ships without credentials, the default for a local clone
export function ensureAuth(): Promise<FirebaseAuthServices | null> {
  if (!isFirebaseConfigured()) return Promise.resolve(null)
  authPromise ??= retryable(loadAuth, () => {
    authPromise = null
  })
  return authPromise
}

async function loadAuth(): Promise<FirebaseAuthServices> {
  const [app, mod, signedIn] = await Promise.all([
    ensureApp(),
    import("@/lib/account"),
    hasStoredSession(),
  ])
  const googleProvider = new mod.GoogleAuthProvider()
  googleProvider.setCustomParameters({ prompt: "select_account" })
  // the resolver loads google's script early on phones and safari, which block a window that opens late.
  // someone already signed in needs neither
  const auth = mod.initializeAuth(app, {
    persistence: [
      mod.indexedDBLocalPersistence,
      mod.browserLocalPersistence,
      mod.browserSessionPersistence,
    ],
    popupRedirectResolver: signedIn ? undefined : mod.browserPopupRedirectResolver,
  })
  return { auth, googleProvider }
}

// firestore goes by the token, and one issued before the address was verified lasts another hour
export async function renewStaleToken(user: User): Promise<void> {
  if (!user.emailVerified) return
  const { claims } = await user.getIdTokenResult()
  if (claims.email_verified !== true) await user.getIdToken(true)
}

// a token outlives a deleted account by up to an hour; asking for a new one finds that out
export async function confirmSession(uid: string): Promise<void> {
  const user = (await ensureAuth())?.auth.currentUser
  if (user?.uid === uid) await user.getIdToken(true)
}

// lite: plain requests, no live channel, and a third of the size; loaded only when something syncs
export function ensureFirestore(): Promise<Firestore | null> {
  if (!isFirebaseConfigured()) return Promise.resolve(null)
  firestorePromise ??= retryable(loadFirestore, () => {
    firestorePromise = null
  })
  return firestorePromise
}

async function loadFirestore(): Promise<Firestore> {
  const [app, { initializeFirestore }] = await Promise.all([
    ensureApp(),
    import("@/lib/projects/sync"),
  ])
  // firestore throws on undefined, which any unset optional field would be
  return initializeFirestore(app, { ignoreUndefinedProperties: true })
}

const SESSION_HINT_KEY = "netdash-auth-session"
// firebase auth's own persistence, probed by name only when our hint is missing
const FIREBASE_AUTH_DB = "firebaseLocalStorageDb"

// lets the next load answer "signed in?" without the sdk
export function writeSessionHint(signedIn: boolean): void {
  try {
    localStorage.setItem(SESSION_HINT_KEY, signedIn ? "1" : "0")
  } catch {
    // private mode or a full disk must not break sign-in
  }
}

function readSessionHint(): "signed-in" | "signed-out" | "unknown" {
  try {
    const value = localStorage.getItem(SESSION_HINT_KEY)
    if (value === "1") return "signed-in"
    if (value === "0") return "signed-out"
  } catch {
    // fall through to the probe
  }
  return "unknown"
}

// sessions predating the hint leave no marker, so ask indexeddb instead; self-heals on next load
async function hasLegacyAuthDatabase(): Promise<boolean> {
  try {
    // the guard must be inside the try: reading the global throws when storage is
    // blocked, which used to reject and hang the auth provider
    if (typeof indexedDB === "undefined") return false
    if (typeof indexedDB.databases === "function") {
      const databases = await indexedDB.databases()
      return databases.some((entry) => entry.name === FIREBASE_AUTH_DB)
    }
  } catch {
    // fall through
  }
  // cannot tell: load the sdk rather than show a signed-in user as signed out
  return true
}

// answered without loading the sdk; decides whether a fresh page load pays for firebase at all
export async function hasStoredSession(): Promise<boolean> {
  if (!isFirebaseConfigured()) return false
  const hint = readSessionHint()
  if (hint !== "unknown") return hint === "signed-in"

  const legacy = await hasLegacyAuthDatabase()
  // record the answer so the next load is a plain localStorage read
  if (!legacy) writeSessionHint(false)
  return legacy
}
