export const UNREACHABLE = "The sign-in service could not be reached. Check your connection."
export const TRY_AGAIN = "That did not work. Try again in a moment."

const MESSAGES: Record<string, string> = {
  "email-already-in-use": "This email already has an account. Sign in instead.",
  "invalid-email": "That is not an email address. Try one like you@example.com.",
  "missing-email": "Enter your email address.",
  "missing-password": "Enter your password.",
  "operation-not-allowed": "This way of signing in is turned off.",
  "weak-password": "Use at least 8 characters.",
  "password-does-not-meet-requirements": "Use a longer password with a mix of characters.",
  "user-disabled": "This account has been disabled.",
  "user-not-found": "The email or the password is wrong.",
  "wrong-password": "The email or the password is wrong.",
  "invalid-credential": "The email or the password is wrong.",
  "invalid-login-credentials": "The email or the password is wrong.",
  "too-many-requests": "Too many attempts. Wait a few minutes, then try again.",
  "quota-exceeded": "The sign-in service has reached its free limit. Try again tomorrow.",
  "network-request-failed": UNREACHABLE,
  // what the sdk says when google's script does not load
  "internal-error": UNREACHABLE,
  "popup-blocked":
    "Your browser blocked the Google window. Try once more, and allow popups for this site if it stays blocked.",
  "requires-recent-login": "For safety, sign out, sign in again, and then retry this.",
  "user-token-expired": "Your session has ended. Sign in again.",
  "user-mismatch": "That is a different Google account. Choose the one you are signed in with.",
  "credential-already-in-use": "That sign-in already belongs to another account.",
  "unauthorized-domain": "Google sign-in is not set up for this address.",
  "expired-action-code": "This link has expired.",
  "invalid-action-code": "This link was already used or is incomplete.",
}

const CANCELLED = new Set(["popup-closed-by-user", "cancelled-popup-request", "user-cancelled"])

export function authErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | undefined)?.code
  return typeof code === "string" ? code.replace("auth/", "") : ""
}

// empty when the person closed the window themselves, which needs no explaining
export function authErrorMessage(error: unknown): string {
  const code = authErrorCode(error)
  if (CANCELLED.has(code)) return ""
  // the sdk itself is a download, and losing the connection during it leaves no code
  const name = error instanceof Error ? error.name : ""
  if (!code && /^(TypeError|ChunkLoadError)$/.test(name)) return UNREACHABLE
  return MESSAGES[code] ?? TRY_AGAIN
}
