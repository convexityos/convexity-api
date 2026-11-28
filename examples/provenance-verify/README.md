# Offline & Zero-Payload `optera.provenance.v1` Verification

Runnable, zero-dependency quickstarts showing how to verify an exported `.optera.json` provenance bundle (from Atava Sealed Reports, Convexity Deep Research, Lightfold Sheets, or `GET /api/v1/provenance/reports/{report_id}/bundle`) in Python or TypeScript without uploading deliverable contents.

## How it works

1. **Local canonical SHA-256**: validates the `optera.provenance.v1` receipt schema, canonicalizes the receipt identically to `atava-engine` (sorted keys, compact separators, ASCII escaping, finite floats rounded to 6 decimal places via round-half-to-even), and checks `recomputed_payload_sha256 == signet_seal.payload_sha256`. Any single-byte edit to any figure, label, or source flips `hash_matches_seal` to `false`.
2. **Optional zero-payload issuer check (`--online`)**: sends only the 4 short metadata strings `(payload_sha256, determinism_digest, sealed_at, seal)` to anonymous `POST /api/verify/seal`. The receipt payload never crosses the wire.

## Run offline against the sample bundle

```sh
# Python 3.11+ (stdlib only)
python3 examples/provenance-verify/verify.py

# Or through the SDK CLI (no API key required)
PYTHONPATH=sdk/python python3 -m convexity_sdk verify-receipt examples/provenance-verify/sample.optera.json

# TypeScript / Node 22.6+ (zero dependencies)
node examples/provenance-verify/verify.ts
```

Both produce the exact cross-language canonical SHA-256 digest `e787e96f6dcaf7e9a0a4f1708a83882bbbdabf43cb61632868acaaddf903928d` over `805` canonical UTF-8 bytes. Pass `--online` on a real deployment-sealed `.optera.json` file to verify the Signet HMAC against `https://convexityos.com/api/verify/seal`.
