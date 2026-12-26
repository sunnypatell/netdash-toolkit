export type Hash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"

export interface SignatureAlgorithm {
  oid: string
  name: string
  scheme: "rsa" | "rsa-pss" | "ecdsa" | "ed25519" | "other"
  hash?: Hash
  // pss only
  saltLength?: number
  // collisions are practical, so nobody should trust a signature made with it
  broken?: boolean
}

const SIGNATURES: Record<string, Omit<SignatureAlgorithm, "oid">> = {
  "1.2.840.113549.1.1.2": { name: "MD2 with RSA", scheme: "other", broken: true },
  "1.2.840.113549.1.1.4": { name: "MD5 with RSA", scheme: "other", broken: true },
  "1.2.840.113549.1.1.5": {
    name: "SHA-1 with RSA",
    scheme: "rsa",
    hash: "SHA-1",
    broken: true,
  },
  "1.3.14.3.2.29": { name: "SHA-1 with RSA", scheme: "rsa", hash: "SHA-1", broken: true },
  "1.2.840.113549.1.1.14": { name: "SHA-224 with RSA", scheme: "other" },
  "1.2.840.113549.1.1.11": { name: "SHA-256 with RSA", scheme: "rsa", hash: "SHA-256" },
  "1.2.840.113549.1.1.12": { name: "SHA-384 with RSA", scheme: "rsa", hash: "SHA-384" },
  "1.2.840.113549.1.1.13": { name: "SHA-512 with RSA", scheme: "rsa", hash: "SHA-512" },
  "1.2.840.113549.1.1.10": { name: "RSA-PSS", scheme: "rsa-pss", hash: "SHA-1", saltLength: 20 },
  "1.2.840.10040.4.3": { name: "SHA-1 with DSA", scheme: "other", broken: true },
  "2.16.840.1.101.3.4.3.2": { name: "SHA-256 with DSA", scheme: "other" },
  "1.2.840.10045.4.1": {
    name: "SHA-1 with ECDSA",
    scheme: "ecdsa",
    hash: "SHA-1",
    broken: true,
  },
  "1.2.840.10045.4.3.1": { name: "SHA-224 with ECDSA", scheme: "other" },
  "1.2.840.10045.4.3.2": { name: "SHA-256 with ECDSA", scheme: "ecdsa", hash: "SHA-256" },
  "1.2.840.10045.4.3.3": { name: "SHA-384 with ECDSA", scheme: "ecdsa", hash: "SHA-384" },
  "1.2.840.10045.4.3.4": { name: "SHA-512 with ECDSA", scheme: "ecdsa", hash: "SHA-512" },
  "1.3.101.112": { name: "Ed25519", scheme: "ed25519" },
  "1.3.101.113": { name: "Ed448", scheme: "other" },
  "2.16.840.1.101.3.4.3.17": { name: "ML-DSA-44", scheme: "other" },
  "2.16.840.1.101.3.4.3.18": { name: "ML-DSA-65", scheme: "other" },
  "2.16.840.1.101.3.4.3.19": { name: "ML-DSA-87", scheme: "other" },
}

export function signatureAlgorithm(oid: string): SignatureAlgorithm {
  return { oid, ...(SIGNATURES[oid] ?? { name: oid, scheme: "other" }) }
}

export const HASH_OIDS: Record<string, Hash> = {
  "1.3.14.3.2.26": "SHA-1",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
}

export interface Curve {
  name: string
  bits: number
  // set when webcrypto can use it
  subtle?: "P-256" | "P-384" | "P-521"
}

export const CURVES: Record<string, Curve> = {
  "1.2.840.10045.3.1.1": { name: "P-192", bits: 192 },
  "1.3.132.0.33": { name: "P-224", bits: 224 },
  "1.2.840.10045.3.1.7": { name: "P-256", bits: 256, subtle: "P-256" },
  "1.3.132.0.34": { name: "P-384", bits: 384, subtle: "P-384" },
  "1.3.132.0.35": { name: "P-521", bits: 521, subtle: "P-521" },
  "1.3.132.0.10": { name: "secp256k1", bits: 256 },
  "1.3.36.3.3.2.8.1.1.7": { name: "brainpoolP256r1", bits: 256 },
  "1.3.36.3.3.2.8.1.1.11": { name: "brainpoolP384r1", bits: 384 },
  "1.3.36.3.3.2.8.1.1.13": { name: "brainpoolP512r1", bits: 512 },
}

export const KEY_OIDS = {
  rsa: "1.2.840.113549.1.1.1",
  rsaPss: "1.2.840.113549.1.1.10",
  dsa: "1.2.840.10040.4.1",
  ec: "1.2.840.10045.2.1",
  ed25519: "1.3.101.112",
} as const

export const OTHER_KEYS: Record<string, { name: string; bits: number | null }> = {
  "1.3.101.110": { name: "X25519", bits: 256 },
  "1.3.101.111": { name: "X448", bits: 448 },
  "1.3.101.112": { name: "Ed25519", bits: 256 },
  "1.3.101.113": { name: "Ed448", bits: 456 },
  "2.16.840.1.101.3.4.3.17": { name: "ML-DSA-44", bits: null },
  "2.16.840.1.101.3.4.3.18": { name: "ML-DSA-65", bits: null },
  "2.16.840.1.101.3.4.3.19": { name: "ML-DSA-87", bits: null },
}

export const NAME_ATTRIBUTES: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.4": "SN",
  "2.5.4.5": "serialNumber",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "street",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.12": "title",
  "2.5.4.15": "businessCategory",
  "2.5.4.17": "postalCode",
  "2.5.4.42": "GN",
  "2.5.4.46": "dnQualifier",
  "2.5.4.97": "organizationIdentifier",
  "0.9.2342.19200300.100.1.1": "UID",
  "0.9.2342.19200300.100.1.25": "DC",
  "1.2.840.113549.1.9.1": "emailAddress",
  "1.3.6.1.4.1.311.60.2.1.1": "jurisdictionL",
  "1.3.6.1.4.1.311.60.2.1.2": "jurisdictionST",
  "1.3.6.1.4.1.311.60.2.1.3": "jurisdictionC",
}

export const EXTENSIONS: Record<string, string> = {
  "2.5.29.9": "Subject directory attributes",
  "2.5.29.14": "Subject key ID",
  "2.5.29.15": "Key usage",
  "2.5.29.16": "Private key usage period",
  "2.5.29.17": "Subject alternative names",
  "2.5.29.18": "Issuer alternative names",
  "2.5.29.19": "Basic constraints",
  "2.5.29.30": "Name constraints",
  "2.5.29.31": "CRL distribution points",
  "2.5.29.32": "Certificate policies",
  "2.5.29.33": "Policy mappings",
  "2.5.29.35": "Authority key ID",
  "2.5.29.36": "Policy constraints",
  "2.5.29.37": "Extended key usage",
  "2.5.29.46": "Freshest CRL",
  "2.5.29.54": "Inhibit any policy",
  "1.3.6.1.5.5.7.1.1": "Authority information access",
  "1.3.6.1.5.5.7.1.3": "Qualified certificate statements",
  "1.3.6.1.5.5.7.1.11": "Subject information access",
  "1.3.6.1.5.5.7.1.24": "TLS feature",
  "1.3.6.1.4.1.11129.2.4.2": "Certificate transparency timestamps",
  "1.3.6.1.4.1.11129.2.4.3": "Certificate transparency poison",
  "1.3.6.1.4.1.311.20.2": "Microsoft certificate template name",
  "1.3.6.1.4.1.311.21.7": "Microsoft certificate template",
  "1.3.6.1.4.1.311.21.10": "Microsoft application policies",
  "2.16.840.1.113730.1.1": "Netscape certificate type",
  "2.16.840.1.113730.1.13": "Netscape comment",
}

export const KEY_PURPOSES: Record<string, string> = {
  "2.5.29.37.0": "Any purpose",
  "1.3.6.1.5.5.7.3.1": "TLS server",
  "1.3.6.1.5.5.7.3.2": "TLS client",
  "1.3.6.1.5.5.7.3.3": "Code signing",
  "1.3.6.1.5.5.7.3.4": "Email protection",
  "1.3.6.1.5.5.7.3.8": "Time stamping",
  "1.3.6.1.5.5.7.3.9": "OCSP signing",
  "1.3.6.1.5.5.7.3.17": "IPsec IKE",
  "1.3.6.1.4.1.311.10.3.4": "Encrypting file system",
  "1.3.6.1.4.1.311.10.3.12": "Document signing",
  "1.3.6.1.4.1.311.20.2.2": "Smart card logon",
  "1.3.6.1.4.1.311.54.1.2": "Remote desktop",
}

// ca/browser forum validation levels, which is what the policy list is usually read for
export const POLICIES: Record<string, string> = {
  "2.5.29.32.0": "Any policy",
  "2.23.140.1.1": "Extended validation",
  "2.23.140.1.2.1": "Domain validated",
  "2.23.140.1.2.2": "Organization validated",
  "2.23.140.1.2.3": "Individual validated",
}

export const KEY_USAGES = [
  "Digital signature",
  "Non-repudiation",
  "Key encipherment",
  "Data encipherment",
  "Key agreement",
  "Certificate signing",
  "CRL signing",
  "Encipher only",
  "Decipher only",
]
