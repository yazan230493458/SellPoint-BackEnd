import assert from "node:assert/strict";
import test from "node:test";
import { hashVisitorKey, normalizeCookiePreferences, POLICY_VERSION } from "../lib/legal.js";
import { HttpError } from "../lib/http.js";

test("cookie preferences always keep necessary cookies enabled", () => {
  assert.deepEqual(normalizeCookiePreferences({ analytics: false, marketing: false }), {
    necessary: true,
    analytics: false,
    marketing: false,
  });
  assert.deepEqual(normalizeCookiePreferences({ analytics: true, marketing: true }), {
    necessary: true,
    analytics: true,
    marketing: true,
  });
});

test("visitor keys are hashed and invalid keys are rejected", () => {
  const hash = hashVisitorKey("a".repeat(32));
  assert.equal(hash.length, 64);
  assert.notEqual(hash, "a".repeat(32));
  assert.throws(() => hashVisitorKey("short"), (error: unknown) => error instanceof HttpError && error.status === 400);
});

test("current policy version is dated and stable", () => {
  assert.equal(POLICY_VERSION, "2026-12-22");
});
