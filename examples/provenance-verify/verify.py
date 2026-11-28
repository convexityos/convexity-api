#!/usr/bin/env python3
"""Zero-dependency Python quickstart: verify an optera.provenance.v1 .optera.json bundle.

Usage:
  python3 examples/provenance-verify/verify.py [path/to/file.optera.json] [--online]
"""

from __future__ import annotations

import json
import pathlib
import sys
from dataclasses import asdict

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "sdk" / "python"))

from convexity_sdk import (  # noqa: E402
    verify_optera_provenance_bundle,
    verify_optera_provenance_bundle_offline,
)


def main(argv: list[str]) -> int:
    online = "--online" in argv
    positional = [a for a in argv if not a.startswith("-")]
    target = pathlib.Path(positional[0]) if positional else pathlib.Path(__file__).with_name("sample.optera.json")
    bundle = json.loads(target.read_text(encoding="utf-8"))

    if online:
        verdict = verify_optera_provenance_bundle(bundle)
        ok = verdict.valid_schema and verdict.hash_matches_seal and bool(verdict.issuer_attested)
    else:
        verdict = verify_optera_provenance_bundle_offline(bundle)
        ok = verdict.valid_schema and (verdict.hash_matches_seal if verdict.sealed else True)

    print(json.dumps(asdict(verdict), indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
