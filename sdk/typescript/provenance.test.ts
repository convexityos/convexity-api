import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  OPTERA_PROVENANCE_SCHEMA_VERSION,
  canonicalAtavaJson,
  hashOpteraProvenanceReceipt,
  verifyOpteraProvenanceBundle,
  verifyOpteraProvenanceBundleOffline,
} from "./index.ts";

const SAMPLE_URL = new URL("../../examples/provenance-verify/sample.optera.json", import.meta.url);
const GOLDEN_SHA256 = "e787e96f6dcaf7e9a0a4f1708a83882bbbdabf43cb61632868acaaddf903928d";

test("offline optera.provenance.v1 canonical hash matches cross-language golden vector", async () => {
  const bundle = JSON.parse(fs.readFileSync(SAMPLE_URL, "utf8")) as {
    receipt: Record<string, unknown>;
    signet_seal: Record<string, unknown>;
  };

  assert.equal(bundle.receipt.schema_version, OPTERA_PROVENANCE_SCHEMA_VERSION);
  assert.throws(() => canonicalAtavaJson({ bad: Number.NaN }), /NP-7/);

  const hashed = await hashOpteraProvenanceReceipt(bundle.receipt);
  assert.equal(hashed.canonicalBytes, 805);
  assert.equal(hashed.payloadSha256, GOLDEN_SHA256);

  const ok = await verifyOpteraProvenanceBundleOffline(bundle);
  assert.equal(ok.validSchema, true);
  assert.equal(ok.sealed, true);
  assert.equal(ok.hashMatchesSeal, true);
  assert.equal(ok.reason, null);
  assert.equal(ok.canonicalBytes, 805);
});

test("offline verifier detects tampering and preserves unsealed honesty", async () => {
  const bundle = JSON.parse(fs.readFileSync(SAMPLE_URL, "utf8")) as {
    receipt: { claims: Array<Record<string, unknown>> };
    signet_seal: Record<string, unknown>;
  };

  const tampered = structuredClone(bundle);
  tampered.receipt.claims[0].value = 999999;
  const bad = await verifyOpteraProvenanceBundleOffline(tampered);
  assert.equal(bad.validSchema, true);
  assert.equal(bad.sealed, true);
  assert.equal(bad.hashMatchesSeal, false);
  assert.equal(bad.reason, "payload_sha256_mismatch");

  const unsealed = await verifyOpteraProvenanceBundleOffline({
    receipt: bundle.receipt,
    signet_seal: null,
  });
  assert.equal(unsealed.validSchema, true);
  assert.equal(unsealed.sealed, false);
  assert.equal(unsealed.hashMatchesSeal, false);
  assert.equal(unsealed.reason, "unsealed");
});

test("zero-payload online verifier sends only the four Signet seal metadata strings", async () => {
  const bundle = JSON.parse(fs.readFileSync(SAMPLE_URL, "utf8")) as unknown;
  const sentBodies: Array<Record<string, unknown>> = [];

  const mockFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    assert.ok(String(input).endsWith("/api/verify/seal"));
    assert.equal(init?.method, "POST");
    sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        attested: true,
        statement: "This deployment sealed exactly this content at this time.",
        reason: null,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const verdict = await verifyOpteraProvenanceBundle(bundle, {
    baseUrl: "https://api.example.test",
    fetch: mockFetch,
  });

  assert.equal(verdict.issuerAttested, true);
  assert.equal(sentBodies.length, 1);
  assert.deepEqual(Object.keys(sentBodies[0]).sort(), [
    "determinism_digest",
    "payload_sha256",
    "seal",
    "sealed_at",
  ]);
});
