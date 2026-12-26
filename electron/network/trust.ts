import {
  createSecureContext,
  getCACertificates,
  type SecureContext,
  type SecureVersion,
  type TLSSocket,
} from "tls"

let trusted: SecureContext | null = null
const empty = new Map<SecureVersion, SecureContext>()

// what this device trusts, so a company root installed here counts as it does in the browser
export function trustStore(): SecureContext {
  trusted ??= createSecureContext({
    ca: [...new Set([...getCACertificates("default"), ...getCACertificates("system")])],
    minVersion: "TLSv1",
  })
  return trusted
}

// trusts nothing, so the chain read from it is only what the server sent
export function emptyStore(version: SecureVersion): SecureContext {
  const ready = empty.get(version)
  if (ready) return ready
  const context = createSecureContext({ ca: [], minVersion: version, maxVersion: version })
  empty.set(version, context)
  return context
}

// node types this as an error but fills it with openssl's code
export function trustError(socket: TLSSocket): string | undefined {
  const reason = socket.authorizationError as Error | string | null | undefined
  if (!reason) return undefined
  return typeof reason === "string"
    ? reason
    : ((reason as { code?: string }).code ?? reason.message)
}
