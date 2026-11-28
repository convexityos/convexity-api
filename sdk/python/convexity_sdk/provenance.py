"""Zero-dependency offline canonicalization and verification for
``optera.provenance.v1`` receipts and Signet-sealed ``.optera.json`` bundles.

Pure Python standard library only (zero external dependencies). Byte-identical
to standalone ``atava-engine``, ``@convexityos/sdk``, and ``optera.one/verify``
(digest schema v1, ``DIGEST_DP = 6``, ASCII-escaped compact JSON, NP-7/NP-8/NP-9
closed-set type rules).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass, is_dataclass
from datetime import date, datetime
from typing import Any, Callable, Mapping

OPTERA_PROVENANCE_SCHEMA_VERSION = "optera.provenance.v1"
ATAVA_DIGEST_SCHEMA_V1 = 1
ATAVA_DIGEST_DP = 6
ATAVA_SEAL_SCHEMA = 1

_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class OfflineBundleVerdict:
    """Result of local offline verification of a receipt or ``.optera.json`` bundle."""

    valid_schema: bool
    hash_matches_seal: bool
    sealed: bool
    recomputed_payload_sha256: str | None
    claimed_payload_sha256: str | None
    determinism_digest: str | None
    sealed_at: str | None
    canonical_bytes: int | None
    subject_kind: str | None
    subject_id: str | None
    claim_count: int
    source_count: int
    seal_tuple: dict[str, str] | None
    reason: str | None
    errors: tuple[str, ...]


@dataclass(frozen=True)
class FullBundleVerdict(OfflineBundleVerdict):
    """Offline verification combined with zero-payload issuer HMAC attestation."""

    issuer_attested: bool | None
    issuer_statement: str | None


def _canon(obj: Any, *, schema: int = ATAVA_DIGEST_SCHEMA_V1) -> Any:
    if schema != ATAVA_DIGEST_SCHEMA_V1:
        raise ValueError(f"unknown digest schema version: {schema!r}")
    if is_dataclass(obj) and not isinstance(obj, type):
        return _canon(asdict(obj), schema=schema)
    if isinstance(obj, Mapping):
        return {k: _canon(obj[k], schema=schema) for k in sorted(obj, key=str)}
    if isinstance(obj, (list, tuple)):
        return [_canon(v, schema=schema) for v in obj]
    if isinstance(obj, (set, frozenset)):
        raise ValueError(
            f"cannot canonicalize a {type(obj).__name__}: no stable order (numeric policy NP-8)."
        )
    if isinstance(obj, bool):
        return obj
    if isinstance(obj, float):
        if not math.isfinite(obj):
            raise ValueError(
                f"cannot canonicalize the non-finite float {obj!r} (numeric policy NP-7)."
            )
        return round(obj, ATAVA_DIGEST_DP)
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if obj is None or isinstance(obj, (int, str)):
        return obj
    raise ValueError(
        f"cannot canonicalize {type(obj).__name__} (numeric policy NP-9)."
    )


def canonical_atava_json(obj: Any, *, schema: int = ATAVA_DIGEST_SCHEMA_V1) -> str:
    """Serialize ``obj`` identically to ``atava_engine.canonical.canonical``."""
    return json.dumps(
        _canon(obj, schema=schema),
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )


def validate_optera_provenance_receipt(receipt: Any) -> list[str]:
    """Validate structural invariants of an ``optera.provenance.v1`` receipt."""
    errors: list[str] = []
    if not isinstance(receipt, Mapping):
        return ["receipt must be a JSON object."]

    if receipt.get("schema_version") != OPTERA_PROVENANCE_SCHEMA_VERSION:
        errors.append(
            f"schema_version must be {OPTERA_PROVENANCE_SCHEMA_VERSION!r}, "
            f"got {receipt.get('schema_version')!r}."
        )
    subject_kind = receipt.get("subject_kind")
    if not isinstance(subject_kind, str) or not subject_kind.strip():
        errors.append("subject_kind must be a non-empty string.")
    subject_id = receipt.get("subject_id")
    if not isinstance(subject_id, str) or not subject_id.strip():
        errors.append("subject_id must be a non-empty string.")
    digest = receipt.get("determinism_digest")
    if digest is not None and not isinstance(digest, str):
        errors.append("determinism_digest must be a string or null.")
    if not isinstance(receipt.get("freshness"), Mapping):
        errors.append("freshness must be an object.")
    claims = receipt.get("claims")
    if not isinstance(claims, list):
        errors.append("claims must be a list.")
    elif receipt.get("claim_count") is not None and receipt.get("claim_count") != len(claims):
        errors.append(
            f"claim_count ({receipt.get('claim_count')}) does not match len(claims) ({len(claims)})."
        )
    sources = receipt.get("sources")
    if not isinstance(sources, list):
        errors.append("sources must be a list.")
    elif receipt.get("source_count") is not None and receipt.get("source_count") != len(sources):
        errors.append(
            f"source_count ({receipt.get('source_count')}) does not match len(sources) ({len(sources)})."
        )
    return errors


def hash_optera_provenance_receipt(receipt: Mapping[str, Any]) -> tuple[str, int, str]:
    """Return ``(payload_sha256, canonical_bytes, canonical_json)`` locally."""
    text = canonical_atava_json(dict(receipt))
    encoded = text.encode("utf-8")
    return hashlib.sha256(encoded).hexdigest(), len(encoded), text


def verify_optera_provenance_bundle_offline(bundle: Any) -> OfflineBundleVerdict:
    """Offline local verification of a raw receipt or ``.optera.json`` bundle.

    Zero network calls; deliverable contents never leave the caller's machine.
    """
    if not isinstance(bundle, Mapping):
        return OfflineBundleVerdict(
            valid_schema=False,
            hash_matches_seal=False,
            sealed=False,
            recomputed_payload_sha256=None,
            claimed_payload_sha256=None,
            determinism_digest=None,
            sealed_at=None,
            canonical_bytes=None,
            subject_kind=None,
            subject_id=None,
            claim_count=0,
            source_count=0,
            seal_tuple=None,
            reason="invalid_bundle",
            errors=("Input must be a JSON object.",),
        )

    wrapped_receipt = bundle.get("receipt") if isinstance(bundle.get("receipt"), Mapping) else None
    receipt: Mapping[str, Any] = wrapped_receipt if wrapped_receipt is not None else bundle
    signet = bundle.get("signet_seal") if wrapped_receipt is not None else None

    errors = validate_optera_provenance_receipt(receipt)
    if errors:
        return OfflineBundleVerdict(
            valid_schema=False,
            hash_matches_seal=False,
            sealed=False,
            recomputed_payload_sha256=None,
            claimed_payload_sha256=None,
            determinism_digest=None,
            sealed_at=None,
            canonical_bytes=None,
            subject_kind=receipt.get("subject_kind") if isinstance(receipt.get("subject_kind"), str) else None,
            subject_id=receipt.get("subject_id") if isinstance(receipt.get("subject_id"), str) else None,
            claim_count=len(receipt["claims"]) if isinstance(receipt.get("claims"), list) else 0,
            source_count=len(receipt["sources"]) if isinstance(receipt.get("sources"), list) else 0,
            seal_tuple=None,
            reason=f"invalid_receipt:{errors[0]}",
            errors=tuple(errors),
        )

    subject_kind = str(receipt["subject_kind"])
    subject_id = str(receipt["subject_id"])
    claim_count = len(receipt["claims"])
    source_count = len(receipt["sources"])

    try:
        recomputed_sha, canonical_bytes, _ = hash_optera_provenance_receipt(receipt)
    except ValueError as exc:
        return OfflineBundleVerdict(
            valid_schema=False,
            hash_matches_seal=False,
            sealed=False,
            recomputed_payload_sha256=None,
            claimed_payload_sha256=None,
            determinism_digest=None,
            sealed_at=None,
            canonical_bytes=None,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason=f"non_canonical_receipt:{exc}",
            errors=(str(exc),),
        )

    if signet is None:
        return OfflineBundleVerdict(
            valid_schema=True,
            hash_matches_seal=False,
            sealed=False,
            recomputed_payload_sha256=recomputed_sha,
            claimed_payload_sha256=None,
            determinism_digest=receipt.get("determinism_digest") if isinstance(receipt.get("determinism_digest"), str) else None,
            sealed_at=None,
            canonical_bytes=canonical_bytes,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason="unsealed",
            errors=(),
        )

    if not isinstance(signet, Mapping):
        return OfflineBundleVerdict(
            valid_schema=True,
            hash_matches_seal=False,
            sealed=True,
            recomputed_payload_sha256=recomputed_sha,
            claimed_payload_sha256=None,
            determinism_digest=None,
            sealed_at=None,
            canonical_bytes=canonical_bytes,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason="invalid_signet_seal",
            errors=("signet_seal must be an object or null.",),
        )

    seal_schema = signet.get("schema_version", ATAVA_SEAL_SCHEMA)
    claimed_sha = str(signet.get("payload_sha256") or "").strip().lower()
    claimed_digest = str(signet.get("determinism_digest") or "").strip().lower()
    claimed_at = str(signet.get("sealed_at") or "").strip()
    claimed_seal = str(signet.get("seal") or "").strip().lower()

    if seal_schema != ATAVA_SEAL_SCHEMA:
        return OfflineBundleVerdict(
            valid_schema=True,
            hash_matches_seal=False,
            sealed=True,
            recomputed_payload_sha256=recomputed_sha,
            claimed_payload_sha256=claimed_sha or None,
            determinism_digest=claimed_digest or None,
            sealed_at=claimed_at or None,
            canonical_bytes=canonical_bytes,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason="unsupported_seal_schema",
            errors=(f"Unsupported Signet seal schema_version {seal_schema!r}.",),
        )

    if (
        not _HEX64_RE.match(claimed_sha)
        or not _HEX64_RE.match(claimed_digest)
        or not _HEX64_RE.match(claimed_seal)
        or len(claimed_at) < 4
        or len(claimed_at) > 40
    ):
        return OfflineBundleVerdict(
            valid_schema=True,
            hash_matches_seal=False,
            sealed=True,
            recomputed_payload_sha256=recomputed_sha,
            claimed_payload_sha256=claimed_sha or None,
            determinism_digest=claimed_digest or None,
            sealed_at=claimed_at or None,
            canonical_bytes=canonical_bytes,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason="invalid_seal_fields",
            errors=("signet_seal fields must carry 64-char hex digests and a valid sealed_at timestamp.",),
        )

    if recomputed_sha != claimed_sha:
        return OfflineBundleVerdict(
            valid_schema=True,
            hash_matches_seal=False,
            sealed=True,
            recomputed_payload_sha256=recomputed_sha,
            claimed_payload_sha256=claimed_sha,
            determinism_digest=claimed_digest,
            sealed_at=claimed_at,
            canonical_bytes=canonical_bytes,
            subject_kind=subject_kind,
            subject_id=subject_id,
            claim_count=claim_count,
            source_count=source_count,
            seal_tuple=None,
            reason="payload_sha256_mismatch",
            errors=(
                "Recomputed canonical SHA-256 does not match signet_seal.payload_sha256 "
                "(receipt was altered after sealing).",
            ),
        )

    return OfflineBundleVerdict(
        valid_schema=True,
        hash_matches_seal=True,
        sealed=True,
        recomputed_payload_sha256=recomputed_sha,
        claimed_payload_sha256=claimed_sha,
        determinism_digest=claimed_digest,
        sealed_at=claimed_at,
        canonical_bytes=canonical_bytes,
        subject_kind=subject_kind,
        subject_id=subject_id,
        claim_count=claim_count,
        source_count=source_count,
        seal_tuple={
            "payload_sha256": claimed_sha,
            "determinism_digest": claimed_digest,
            "sealed_at": claimed_at,
            "seal": claimed_seal,
        },
        reason=None,
        errors=(),
    )


def verify_optera_provenance_bundle(
    bundle: Any,
    *,
    base_url: str = "https://convexityos.com",
    verify_seal: Callable[[dict[str, str]], Mapping[str, Any]] | None = None,
    timeout: float = 15.0,
) -> FullBundleVerdict:
    """Zero-payload end-to-end verification of an ``.optera.json`` bundle.

    1. Validates schema and recomputes canonical SHA-256 locally.
    2. If intact and sealed, submits ONLY the 4-string seal tuple (never the
       receipt payload) to anonymous ``POST /api/verify/seal`` or ``verify_seal``.
    """
    offline = verify_optera_provenance_bundle_offline(bundle)
    base_fields = asdict(offline)
    if not offline.valid_schema or not offline.hash_matches_seal or offline.seal_tuple is None:
        return FullBundleVerdict(
            **base_fields,
            issuer_attested=False if offline.sealed else None,
            issuer_statement=None,
        )

    if verify_seal is not None:
        res = verify_seal(offline.seal_tuple)
        attested = bool(res.get("attested"))
        statement = str(res["statement"]) if res.get("statement") is not None else None
        reason = None if attested else str(res.get("reason") or "seal_mismatch")
        errors = () if attested else (statement or "Signet issuer verification failed.",)
        return FullBundleVerdict(
            **{**base_fields, "reason": reason, "errors": errors},
            issuer_attested=attested,
            issuer_statement=statement,
        )

    url = f"{base_url.rstrip('/')}/api/verify/seal"
    req = urllib.request.Request(
        url,
        data=json.dumps(offline.seal_tuple).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "convexity-api-python-sdk/0.2",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            raw_body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as err:
        return FullBundleVerdict(
            **{
                **base_fields,
                "reason": f"verify_http_{err.code}",
                "errors": (f"Issuer verification endpoint returned HTTP {err.code}.",),
            },
            issuer_attested=False,
            issuer_statement=None,
        )
    if status >= 400:
        return FullBundleVerdict(
            **{
                **base_fields,
                "reason": f"verify_http_{status}",
                "errors": (f"Issuer verification endpoint returned HTTP {status}.",),
            },
            issuer_attested=False,
            issuer_statement=None,
        )
    body = json.loads(raw_body)
    attested = bool(body.get("attested"))
    statement = str(body["statement"]) if body.get("statement") is not None else None
    reason = None if attested else str(body.get("reason") or "seal_mismatch")
    errors = () if attested else (statement or "Signet issuer verification failed.",)
    return FullBundleVerdict(
        **{**base_fields, "reason": reason, "errors": errors},
        issuer_attested=attested,
        issuer_statement=statement,
    )
