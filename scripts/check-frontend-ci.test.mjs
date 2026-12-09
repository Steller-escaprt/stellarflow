import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateStellarToml,
  validateFrontendCiConfig,
  classifyFrontendCiOutcome,
  redactSecrets,
} from "./check-frontend-ci.mjs";

test("validateStellarToml passes for repository frontend/public/.well-known/stellar.toml", () => {
  const res = validateStellarToml();
  assert.equal(res.ok, true, `Expected SEP-0001 validation to pass, failures: ${JSON.stringify(res.failures)}`);
  assert.equal(res.failures.length, 0);
  assert.equal(res.results.length, 5);
});

test("validateStellarToml fails when [[CONTRACTS]] or required currency (STX) is missing", () => {
  const tmp = mkdtempSync(join(tmpdir(), "stellarflow-toml-"));
  try {
    const wk = join(tmp, "frontend/public/.well-known");
    mkdirSync(wk, { recursive: true });
    writeFileSync(
      join(wk, "stellar.toml"),
      `VERSION="2.0.0"\n[[CURRENCIES]]\nCODE="USDC"\n[[CURRENCIES]]\nCODE="XLM"\n`
    );
    const res = validateStellarToml(tmp);
    assert.equal(res.ok, false);
    assert.ok(res.failures.some((f) => f.name.includes("[[CONTRACTS]]")));
    assert.ok(res.failures.some((f) => f.name.includes("STX")));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("validateFrontendCiConfig includes SEP-0001 checks and passes on repository", () => {
  const res = validateFrontendCiConfig();
  assert.equal(res.ok, true, `CI preflight failed: ${JSON.stringify(res.failures)}`);
  assert.ok(res.results.some((r) => r.name.includes("STX")));
});

test("classifyFrontendCiOutcome and redactSecrets handle timeouts and Stellar seeds", () => {
  assert.equal(classifyFrontendCiOutcome({ exitCode: 0 }).status, "SUCCESS");
  assert.equal(classifyFrontendCiOutcome({ exitCode: 1, stderr: "Test timed out after 30s" }).status, "TRANSIENT_TIMEOUT");
  const fakeSeed = "S" + "A".repeat(55);
  assert.equal(redactSecrets(`seed=${fakeSeed}`).includes(fakeSeed), false);
});
