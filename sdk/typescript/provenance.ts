/**
 * Zero-dependency offline canonicalization and verification for
 * `optera.provenance.v1` receipts and Signet-sealed `.optera.json` bundles.
 *
 * Byte-compatible with Python `atava_engine.canonical.canonical` (digest
 * schema v1, DIGEST_DP = 6, ASCII-escaped compact JSON, NP-7 non-finite float
 * refusal) and runs identically in Node 22+ and browsers via Web Crypto.
 */

export const OPTERA_PROVENANCE_SCHEMA_VERSION = "optera.provenance.v1" as const;
export const ATAVA_DIGEST_SCHEMA_V1 = 1 as const;
export const ATAVA_DIGEST_DP = 6 as const;
export const ATAVA_SEAL_SCHEMA = 1 as const;

const HEX64_RE = /^[0-9a-f]{64}$/;

export type ProvenanceFetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface SignetSealTuple {
  payload_sha256: string;
  determinism_digest: string;
  sealed_at: string;
  seal: string;
}

export interface OpteraSignetSealBlock extends SignetSealTuple {
  schema_version?: number;
  canonical_bytes?: number | null;
}

export interface OpteraProvenanceReceiptPayload {
  schema_version: string;
  subject_kind: string;
  subject_id: string;
  determinism_digest?: string | null;
  freshness: Record<string, unknown>;
  claims: unknown[];
  sources: unknown[];
  claim_count?: number;
  source_count?: number;
  discrepancy_count?: number;
  [key: string]: unknown;
}

export interface OpteraProvenanceBundlePayload {
  receipt: OpteraProvenanceReceiptPayload;
  signet_seal?: OpteraSignetSealBlock | null;
}

export interface OpteraOfflineBundleVerdict {
  validSchema: boolean;
  hashMatchesSeal: boolean;
  sealed: boolean;
  recomputedPayloadSha256: string | null;
  claimedPayloadSha256: string | null;
  determinismDigest: string | null;
  sealedAt: string | null;
  canonicalBytes: number | null;
  subjectKind: string | null;
  subjectId: string | null;
  claimCount: number;
  sourceCount: number;
  sealTuple: SignetSealTuple | null;
  reason: string | null;
  errors: string[];
}

export interface OpteraFullBundleVerdict extends OpteraOfflineBundleVerdict {
  issuerAttested: boolean | null;
  issuerStatement: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function escapeAsciiJsonString(raw: string): string {
  const escaped = JSON.stringify(raw);
  let out = "";
  for (let i = 0; i < escaped.length; i += 1) {
    const code = escaped.charCodeAt(i);
    if (code > 0x7f) {
      out += "\\u" + code.toString(16).padStart(4, "0");
    } else {
      out += escaped[i];
    }
  }
  return out;
}

function roundHalfToEven(value: number, dp: number): number {
  const factor = 10 ** dp;
  const scaled = value * factor;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  const eps = 1e-12;
  let rounded: number;
  if (Math.abs(diff - 0.5) <= eps) {
    rounded = floor % 2 === 0 ? floor : floor + 1;
  } else {
    rounded = Math.round(scaled);
  }
  return rounded / factor;
}

function serializeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(
      `Cannot canonicalize non-finite float ${String(value)} (numeric policy NP-7).`,
    );
  }
  if (Object.is(value, -0)) {
    return "-0.0";
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  const quantized = roundHalfToEven(value, ATAVA_DIGEST_DP);
  if (Object.is(quantized, -0)) {
    return "-0.0";
  }
  if (Number.isInteger(quantized)) {
    return `${quantized}.0`;
  }
  return String(quantized);
}

/**
 * Serialize a JSON-compatible value identically to Python
 * `atava_engine.canonical.canonical(obj, schema=1)`:
 * sorted object keys, compact separators, ASCII-escaped strings, finite-only
 * floats quantized to 6 decimal places.
 */
export function canonicalAtavaJson(
  value: unknown,
  schema: number = ATAVA_DIGEST_SCHEMA_V1,
): string {
  if (schema !== ATAVA_DIGEST_SCHEMA_V1) {
    throw new Error(`Unknown digest schema version: ${String(schema)}`);
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return serializeNumber(value);
  }
  if (typeof value === "string") {
    return escapeAsciiJsonString(value);
  }
  if (value instanceof Date) {
    return escapeAsciiJsonString(value.toISOString());
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalAtavaJson(item, schema)).join(",") + "]";
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = value[key];
      if (entry === undefined) continue;
      parts.push(`${escapeAsciiJsonString(key)}:${canonicalAtavaJson(entry, schema)}`);
    }
    return "{" + parts.join(",") + "}";
  }
  throw new Error(
    `Cannot canonicalize value of type ${typeof value} (numeric policy NP-9).`,
  );
}

function getWebCryptoSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is unavailable in this environment.");
  }
  return subtle;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Validate structural invariants of an `optera.provenance.v1` receipt.
 * Returns an empty array when valid.
 */
export function validateOpteraProvenanceReceipt(receipt: unknown): string[] {
  const errors: string[] = [];
  if (!isPlainRecord(receipt)) {
    return ["receipt must be a JSON object."];
  }
  if (receipt.schema_version !== OPTERA_PROVENANCE_SCHEMA_VERSION) {
    errors.push(
      `schema_version must be ${JSON.stringify(OPTERA_PROVENANCE_SCHEMA_VERSION)}, got ${JSON.stringify(receipt.schema_version)}.`,
    );
  }
  if (typeof receipt.subject_kind !== "string" || !receipt.subject_kind.trim()) {
    errors.push("subject_kind must be a non-empty string.");
  }
  if (typeof receipt.subject_id !== "string" || !receipt.subject_id.trim()) {
    errors.push("subject_id must be a non-empty string.");
  }
  if (
    receipt.determinism_digest !== undefined &&
    receipt.determinism_digest !== null &&
    typeof receipt.determinism_digest !== "string"
  ) {
    errors.push("determinism_digest must be a string or null.");
  }
  if (!isPlainRecord(receipt.freshness)) {
    errors.push("freshness must be an object.");
  }
  if (!Array.isArray(receipt.claims)) {
    errors.push("claims must be a list.");
  } else if (
    receipt.claim_count !== undefined &&
    receipt.claim_count !== receipt.claims.length
  ) {
    errors.push(
      `claim_count (${String(receipt.claim_count)}) does not match claims.length (${receipt.claims.length}).`,
    );
  }
  if (!Array.isArray(receipt.sources)) {
    errors.push("sources must be a list.");
  } else if (
    receipt.source_count !== undefined &&
    receipt.source_count !== receipt.sources.length
  ) {
    errors.push(
      `source_count (${String(receipt.source_count)}) does not match sources.length (${receipt.sources.length}).`,
    );
  }
  return errors;
}

/**
 * Compute canonical UTF-8 JSON SHA-256 hex digest and byte length for a receipt
 * locally via Web Crypto.
 */
export async function hashOpteraProvenanceReceipt(
  receipt: Record<string, unknown>,
): Promise<{ payloadSha256: string; canonicalBytes: number; canonicalJson: string }> {
  const canonical = canonicalAtavaJson(receipt);
  const encoded = new TextEncoder().encode(canonical);
  const digest = await getWebCryptoSubtle().digest("SHA-256", encoded);
  return {
    payloadSha256: bytesToHex(new Uint8Array(digest)),
    canonicalBytes: encoded.byteLength,
    canonicalJson: canonical,
  };
}

/**
 * Offline local verification of a raw `optera.provenance.v1` receipt or an
 * exported `{ receipt, signet_seal }` `.optera.json` bundle. Zero bytes leave
 * the device.
 */
export async function verifyOpteraProvenanceBundleOffline(
  input: unknown,
): Promise<OpteraOfflineBundleVerdict> {
  if (!isPlainRecord(input)) {
    return {
      validSchema: false,
      hashMatchesSeal: false,
      sealed: false,
      recomputedPayloadSha256: null,
      claimedPayloadSha256: null,
      determinismDigest: null,
      sealedAt: null,
      canonicalBytes: null,
      subjectKind: null,
      subjectId: null,
      claimCount: 0,
      sourceCount: 0,
      sealTuple: null,
      reason: "invalid_bundle",
      errors: ["Input must be a JSON object."],
    };
  }

  const wrappedReceipt = isPlainRecord(input.receipt) ? input.receipt : null;
  const receipt: Record<string, unknown> = wrappedReceipt ?? input;
  const signet = wrappedReceipt ? input.signet_seal ?? null : null;

  const errors = validateOpteraProvenanceReceipt(receipt);
  if (errors.length > 0) {
    return {
      validSchema: false,
      hashMatchesSeal: false,
      sealed: false,
      recomputedPayloadSha256: null,
      claimedPayloadSha256: null,
      determinismDigest: null,
      sealedAt: null,
      canonicalBytes: null,
      subjectKind: typeof receipt.subject_kind === "string" ? receipt.subject_kind : null,
      subjectId: typeof receipt.subject_id === "string" ? receipt.subject_id : null,
      claimCount: Array.isArray(receipt.claims) ? receipt.claims.length : 0,
      sourceCount: Array.isArray(receipt.sources) ? receipt.sources.length : 0,
      sealTuple: null,
      reason: `invalid_receipt:${errors[0]}`,
      errors,
    };
  }

  const subjectKind = String(receipt.subject_kind);
  const subjectId = String(receipt.subject_id);
  const claimCount = (receipt.claims as unknown[]).length;
  const sourceCount = (receipt.sources as unknown[]).length;

  let hashed: { payloadSha256: string; canonicalBytes: number; canonicalJson: string };
  try {
    hashed = await hashOpteraProvenanceReceipt(receipt);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      validSchema: false,
      hashMatchesSeal: false,
      sealed: false,
      recomputedPayloadSha256: null,
      claimedPayloadSha256: null,
      determinismDigest: null,
      sealedAt: null,
      canonicalBytes: null,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: `non_canonical_receipt:${msg}`,
      errors: [msg],
    };
  }

  if (signet === null) {
    return {
      validSchema: true,
      hashMatchesSeal: false,
      sealed: false,
      recomputedPayloadSha256: hashed.payloadSha256,
      claimedPayloadSha256: null,
      determinismDigest:
        typeof receipt.determinism_digest === "string" ? receipt.determinism_digest : null,
      sealedAt: null,
      canonicalBytes: hashed.canonicalBytes,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: "unsealed",
      errors: [],
    };
  }

  if (!isPlainRecord(signet)) {
    return {
      validSchema: true,
      hashMatchesSeal: false,
      sealed: true,
      recomputedPayloadSha256: hashed.payloadSha256,
      claimedPayloadSha256: null,
      determinismDigest: null,
      sealedAt: null,
      canonicalBytes: hashed.canonicalBytes,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: "invalid_signet_seal",
      errors: ["signet_seal must be an object or null."],
    };
  }

  const sealSchema = signet.schema_version ?? ATAVA_SEAL_SCHEMA;
  const claimedSha = String(signet.payload_sha256 ?? "").trim().toLowerCase();
  const claimedDigest = String(signet.determinism_digest ?? "").trim().toLowerCase();
  const claimedAt = String(signet.sealed_at ?? "").trim();
  const claimedSeal = String(signet.seal ?? "").trim().toLowerCase();

  if (sealSchema !== ATAVA_SEAL_SCHEMA) {
    return {
      validSchema: true,
      hashMatchesSeal: false,
      sealed: true,
      recomputedPayloadSha256: hashed.payloadSha256,
      claimedPayloadSha256: claimedSha || null,
      determinismDigest: claimedDigest || null,
      sealedAt: claimedAt || null,
      canonicalBytes: hashed.canonicalBytes,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: "unsupported_seal_schema",
      errors: [`Unsupported Signet seal schema_version ${String(sealSchema)}.`],
    };
  }

  if (
    !HEX64_RE.test(claimedSha) ||
    !HEX64_RE.test(claimedDigest) ||
    !HEX64_RE.test(claimedSeal) ||
    claimedAt.length < 4 ||
    claimedAt.length > 40
  ) {
    return {
      validSchema: true,
      hashMatchesSeal: false,
      sealed: true,
      recomputedPayloadSha256: hashed.payloadSha256,
      claimedPayloadSha256: claimedSha || null,
      determinismDigest: claimedDigest || null,
      sealedAt: claimedAt || null,
      canonicalBytes: hashed.canonicalBytes,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: "invalid_seal_fields",
      errors: ["signet_seal fields must carry 64-char hex digests and a valid sealed_at timestamp."],
    };
  }

  if (hashed.payloadSha256 !== claimedSha) {
    return {
      validSchema: true,
      hashMatchesSeal: false,
      sealed: true,
      recomputedPayloadSha256: hashed.payloadSha256,
      claimedPayloadSha256: claimedSha,
      determinismDigest: claimedDigest,
      sealedAt: claimedAt,
      canonicalBytes: hashed.canonicalBytes,
      subjectKind,
      subjectId,
      claimCount,
      sourceCount,
      sealTuple: null,
      reason: "payload_sha256_mismatch",
      errors: [
        "Recomputed canonical SHA-256 does not match signet_seal.payload_sha256 (receipt was altered after sealing).",
      ],
    };
  }

  return {
    validSchema: true,
    hashMatchesSeal: true,
    sealed: true,
    recomputedPayloadSha256: hashed.payloadSha256,
    claimedPayloadSha256: claimedSha,
    determinismDigest: claimedDigest,
    sealedAt: claimedAt,
    canonicalBytes: hashed.canonicalBytes,
    subjectKind,
    subjectId,
    claimCount,
    sourceCount,
    sealTuple: {
      payload_sha256: claimedSha,
      determinism_digest: claimedDigest,
      sealed_at: claimedAt,
      seal: claimedSeal,
    },
    reason: null,
    errors: [],
  };
}

export interface VerifyBundleOnlineOptions {
  /** Base API origin (e.g. `https://convexityos.com`) for anonymous `POST /api/verify/seal`. */
  baseUrl?: string;
  /** Custom verify function returning issuer attestation verdict. */
  verifySeal?: (
    tuple: SignetSealTuple,
  ) => Promise<{ attested: boolean; statement?: string | null; reason?: string | null }>;
  fetch?: ProvenanceFetchLike;
}

/**
 * Full zero-payload verification of an `.optera.json` bundle:
 * 1. Validates schema & recomputes canonical SHA-256 locally via Web Crypto.
 * 2. If intact and sealed, submits ONLY the 4 short seal metadata strings
 *    (never the receipt payload) to anonymous `POST /api/verify/seal` or
 *    the caller-provided `verifySeal` callback.
 */
export async function verifyOpteraProvenanceBundle(
  input: unknown,
  options: VerifyBundleOnlineOptions = {},
): Promise<OpteraFullBundleVerdict> {
  const offline = await verifyOpteraProvenanceBundleOffline(input);
  if (!offline.validSchema || !offline.hashMatchesSeal || !offline.sealTuple) {
    return {
      ...offline,
      issuerAttested: offline.sealed ? false : null,
      issuerStatement: null,
    };
  }

  if (options.verifySeal) {
    const res = await options.verifySeal(offline.sealTuple);
    return {
      ...offline,
      issuerAttested: Boolean(res.attested),
      issuerStatement: res.statement ?? null,
      reason: res.attested ? null : res.reason ?? "seal_mismatch",
      errors: res.attested ? [] : [res.statement || "Signet issuer verification failed."],
    };
  }

  const base = (options.baseUrl ?? "https://convexityos.com").replace(/\/+$/, "");
  const fetchFn: ProvenanceFetchLike = options.fetch ?? (globalThis.fetch as ProvenanceFetchLike);
  const resp = await fetchFn(`${base}/api/verify/seal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(offline.sealTuple),
  });
  if (!resp.ok) {
    return {
      ...offline,
      issuerAttested: false,
      issuerStatement: null,
      reason: `verify_http_${resp.status}`,
      errors: [`Issuer verification endpoint returned HTTP ${resp.status}.`],
    };
  }
  const body = (await resp.json()) as {
    attested?: boolean;
    statement?: string | null;
    reason?: string | null;
  };
  const attested = Boolean(body.attested);
  return {
    ...offline,
    issuerAttested: attested,
    issuerStatement: body.statement ?? null,
    reason: attested ? null : body.reason ?? "seal_mismatch",
    errors: attested ? [] : [body.statement || "Signet issuer verification failed."],
  };
}
