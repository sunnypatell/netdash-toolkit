// the same policy as vercel.json; here 'self' is app://netdash
export type CspDirectives = Record<string, string[]>

export const CSP_DIRECTIVES: CspDirectives = {
  "default-src": ["'self'"],
  // a static export has no nonces, and the docs search needs wasm
  "script-src": [
    "'self'",
    "'unsafe-inline'",
    "'wasm-unsafe-eval'",
    "https://apis.google.com",
    "https://accounts.google.com",
  ],
  // the google sign-in prompt brings its own stylesheet
  "style-src": ["'self'", "'unsafe-inline'", "https://accounts.google.com"],
  // a signed-in user's picture can live on any host
  "img-src": ["'self'", "data:", "https:"],
  "font-src": ["'self'", "data:"],
  // not a list of hosts: several tools fetch an address the user types
  "connect-src": ["'self'", "https:", "http:"],
  // firebase auth's helper frame and the google sign-in frame
  "frame-src": ["https://*.firebaseapp.com", "https://accounts.google.com"],
  // the regex tester runs patterns in a blob worker it can stop
  "worker-src": ["'self'", "blob:"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
}

export function serializeCsp(directives: CspDirectives): string {
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ")
}

export const CONTENT_SECURITY_POLICY = serializeCsp(CSP_DIRECTIVES)
