/**
 * Zero-dependency Node 22+ TypeScript quickstart: verify an optera.provenance.v1
 * .optera.json bundle offline (and optionally cross-check the 4-string Signet
 * seal tuple against anonymous POST /api/verify/seal without uploading the payload).
 *
 * Usage:
 *   node examples/provenance-verify/verify.ts [path/to/file.optera.json] [--online]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyOpteraProvenanceBundle,
  verifyOpteraProvenanceBundleOffline,
} from "../../sdk/typescript/provenance.ts";

const args = process.argv.slice(2);
const online = args.includes("--online");
const positional = args.filter((a) => !a.startsWith("-"));
const here = path.dirname(fileURLToPath(import.meta.url));
const target = positional[0] ? path.resolve(positional[0]) : path.join(here, "sample.optera.json");

const bundle = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;

if (online) {
  const verdict = await verifyOpteraProvenanceBundle(bundle);
  console.log(JSON.stringify(verdict, null, 2));
  process.exit(verdict.validSchema && verdict.hashMatchesSeal && Boolean(verdict.issuerAttested) ? 0 : 1);
} else {
  const verdict = await verifyOpteraProvenanceBundleOffline(bundle);
  console.log(JSON.stringify(verdict, null, 2));
  process.exit(verdict.validSchema && (verdict.sealed ? verdict.hashMatchesSeal : true) ? 0 : 1);
}
