"""Unit tests for zero-dependency optera.provenance.v1 verification in convexity_sdk."""

from __future__ import annotations

import copy
import io
import json
import pathlib
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest import mock

SDK_ROOT = pathlib.Path(__file__).resolve().parents[1]
REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
if str(SDK_ROOT) not in sys.path:
    sys.path.insert(0, str(SDK_ROOT))

from convexity_sdk import (  # noqa: E402
    OPTERA_PROVENANCE_SCHEMA_VERSION,
    canonical_atava_json,
    hash_optera_provenance_receipt,
    verify_optera_provenance_bundle,
    verify_optera_provenance_bundle_offline,
)
from convexity_sdk.cli import main as cli_main  # noqa: E402

SAMPLE_PATH = REPO_ROOT / "examples" / "provenance-verify" / "sample.optera.json"
GOLDEN_SHA256 = "e787e96f6dcaf7e9a0a4f1708a83882bbbdabf43cb61632868acaaddf903928d"


class TestProvenanceVerifier(unittest.TestCase):
    def test_golden_vector_matches_cross_language_canonical_hash_and_bytes(self) -> None:
        bundle = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
        self.assertEqual(bundle["receipt"]["schema_version"], OPTERA_PROVENANCE_SCHEMA_VERSION)

        sha, n_bytes, _ = hash_optera_provenance_receipt(bundle["receipt"])
        self.assertEqual(n_bytes, 805)
        self.assertEqual(sha, GOLDEN_SHA256)

        with self.assertRaisesRegex(ValueError, "NP-7"):
            canonical_atava_json({"bad": float("nan")})

        ok = verify_optera_provenance_bundle_offline(bundle)
        self.assertTrue(ok.valid_schema)
        self.assertTrue(ok.sealed)
        self.assertTrue(ok.hash_matches_seal)
        self.assertIsNone(ok.reason)
        self.assertEqual(ok.canonical_bytes, 805)

    def test_tampering_and_unsealed_honesty(self) -> None:
        bundle = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))

        tampered = copy.deepcopy(bundle)
        tampered["receipt"]["claims"][0]["value"] = 999999
        bad = verify_optera_provenance_bundle_offline(tampered)
        self.assertTrue(bad.valid_schema)
        self.assertTrue(bad.sealed)
        self.assertFalse(bad.hash_matches_seal)
        self.assertEqual(bad.reason, "payload_sha256_mismatch")

        unsealed = verify_optera_provenance_bundle_offline(
            {"receipt": bundle["receipt"], "signet_seal": None}
        )
        self.assertTrue(unsealed.valid_schema)
        self.assertFalse(unsealed.sealed)
        self.assertFalse(unsealed.hash_matches_seal)
        self.assertEqual(unsealed.reason, "unsealed")

    def test_zero_payload_remote_verify_sends_only_four_seal_fields(self) -> None:
        bundle = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
        sent_bodies: list[dict[str, object]] = []

        class _FakeResponse:
            status = 200

            def __enter__(self) -> "_FakeResponse":
                return self

            def __exit__(self, *args: object) -> None:
                return None

            def read(self) -> bytes:
                return json.dumps(
                    {
                        "attested": True,
                        "statement": "This deployment sealed exactly this content at this time.",
                        "reason": None,
                    }
                ).encode("utf-8")

        def _fake_urlopen(req: object, timeout: float = 15.0) -> _FakeResponse:
            self.assertTrue(getattr(req, "full_url").endswith("/api/verify/seal"))
            sent_bodies.append(json.loads(getattr(req, "data").decode("utf-8")))
            return _FakeResponse()

        with mock.patch("urllib.request.urlopen", side_effect=_fake_urlopen):
            verdict = verify_optera_provenance_bundle(
                bundle, base_url="https://api.example.test"
            )

        self.assertTrue(verdict.issuer_attested)
        self.assertEqual(len(sent_bodies), 1)
        self.assertEqual(
            sorted(sent_bodies[0].keys()),
            ["determinism_digest", "payload_sha256", "seal", "sealed_at"],
        )

    def test_cli_verify_receipt_runs_without_api_key_and_flags_tamper(self) -> None:
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc_ok = cli_main(["verify-receipt", str(SAMPLE_PATH)])
        self.assertEqual(rc_ok, 0)
        parsed = json.loads(buf.getvalue())
        self.assertTrue(parsed["hash_matches_seal"])
        self.assertEqual(parsed["recomputed_payload_sha256"], GOLDEN_SHA256)

        bundle = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
        bundle["receipt"]["claims"][0]["value"] = 1
        with tempfile.NamedTemporaryFile("w", suffix=".optera.json", delete=False) as tmp:
            json.dump(bundle, tmp)
            tmp_path = pathlib.Path(tmp.name)
        try:
            buf_bad = io.StringIO()
            with redirect_stdout(buf_bad):
                rc_bad = cli_main(["verify-receipt", str(tmp_path)])
            self.assertEqual(rc_bad, 1)
            self.assertEqual(json.loads(buf_bad.getvalue())["reason"], "payload_sha256_mismatch")
        finally:
            tmp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()
