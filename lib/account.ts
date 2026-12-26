import {
  EmailAuthProvider,
  applyActionCode,
  browserPopupRedirectResolver,
  checkActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  deleteUser,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
  GoogleAuthProvider,
  signInWithCredential,
  type ActionCodeSettings,
  type Auth,
  type User,
} from "firebase/auth"
import { renewStaleToken, type FirebaseAuthServices } from "@/lib/firebase"
import { authErrorCode } from "@/lib/auth-errors"
import { SITE_URL } from "@/lib/site"

// everything that needs the auth sdk loads this file, or each importer would download its own copy
export {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onIdTokenChanged,
} from "firebase/auth"
export { GoogleAuthProvider, browserPopupRedirectResolver }

// where the link in an email leads once it has done its job
function afterEmail(): ActionCodeSettings {
  // the desktop app and local builds have no address the account service would accept
  const origin = window.location.protocol === "https:" ? window.location.origin : SITE_URL
  return { url: `${origin}/projects/` }
}

function current(auth: Auth): User {
  if (!auth.currentUser) throw new Error("Not signed in")
  return auth.currentUser
}

export async function signInWithGoogle({ auth, googleProvider }: FirebaseAuthServices) {
  await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver)
}

export async function signInWithGoogleToken(auth: Auth, idToken: string) {
  await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
}

export async function signInWithEmail(auth: Auth, email: string, password: string) {
  await signInWithEmailAndPassword(auth, email, password)
}

// the account works without the email, so false only says that none was sent
export async function signUpWithEmail(
  auth: Auth,
  email: string,
  password: string
): Promise<boolean> {
  const { user } = await createUserWithEmailAndPassword(auth, email, password)
  return sendEmailVerification(user, afterEmail()).then(
    () => true,
    () => false
  )
}

export async function requestPasswordReset(auth: Auth, email: string) {
  try {
    await sendPasswordResetEmail(auth, email, afterEmail())
  } catch (error) {
    // saying so would tell a stranger which addresses have accounts
    if (authErrorCode(error) !== "user-not-found") throw error
  }
}

export async function sendVerification(auth: Auth) {
  await sendEmailVerification(current(auth), afterEmail())
}

// picks up a link opened in another tab or on another device
export async function reloadUser(auth: Auth) {
  const user = current(auth)
  await user.reload()
  await renewStaleToken(user)
}

// a code from an emailed link; whoever is signed in here is brought up to date with it
export async function applyEmailCode(auth: Auth, code: string) {
  await applyActionCode(auth, code)
  await auth.authStateReady()
  if (auth.currentUser) await reloadUser(auth).catch(() => {})
}

// an address change being undone: the address it goes back to, and the one it replaces
export async function readEmailCode(auth: Auth, code: string) {
  const { data } = await checkActionCode(auth, code)
  return { email: data.email ?? "", previousEmail: data.previousEmail ?? "" }
}

export async function readResetCode(auth: Auth, code: string): Promise<string> {
  return verifyPasswordResetCode(auth, code)
}

export async function finishPasswordReset(auth: Auth, code: string, password: string) {
  await confirmPasswordReset(auth, code, password)
}

export async function changeName(auth: Auth, name: string) {
  await updateProfile(current(auth), { displayName: name.trim() || null })
}

// a password when the account has one, the google window otherwise
export async function confirmIdentity(services: FirebaseAuthServices, password: string | null) {
  const user = current(services.auth)
  if (password === null) {
    await reauthenticateWithPopup(user, services.googleProvider, browserPopupRedirectResolver)
  } else {
    const credential = EmailAuthProvider.credential(user.email ?? "", password)
    await reauthenticateWithCredential(user, credential)
  }
}

// the address changes only after its owner opens the link sent there
export async function requestEmailChange(auth: Auth, email: string) {
  await verifyBeforeUpdateEmail(current(auth), email.trim(), afterEmail())
}

export async function setPassword(auth: Auth, password: string, hasPassword: boolean) {
  const user = current(auth)
  if (hasPassword) await updatePassword(user, password)
  else await linkWithCredential(user, EmailAuthProvider.credential(user.email ?? "", password))
}

export async function removeUser(auth: Auth) {
  await deleteUser(current(auth))
}
