import assert from "node:assert/strict";
import test from "node:test";
import { parseTrustedOrigins, isTrustedOrigin } from "../lib/cors.js";
import { hstsEnabled, permissionsPolicyValue } from "../lib/security-headers.js";
import {
  isWebhookPath,
  originFromReferer,
  requestOriginAllowed,
  tokensMatch,
} from "../lib/csrf.js";

test("parseTrustedOrigins rejects wildcard origins", () => {
  assert.throws(() => parseTrustedOrigins("*"), /must not be '\*'/);
  assert.throws(() => parseTrustedOrigins("https://a.example,*"), /must not be '\*'/);
});

test("parseTrustedOrigins accepts a comma-separated allowlist of bare origins", () => {
  const origins = parseTrustedOrigins(
    "https://sellpoint-pn8k.onrender.com, https://sellpoint-pn8k.onrender.com/",
  );
  assert.deepEqual(origins, ["https://sellpoint-pn8k.onrender.com"]);
  assert.equal(isTrustedOrigin("https://sellpoint-pn8k.onrender.com", origins), true);
  assert.equal(isTrustedOrigin("https://evil.example", origins), false);
});

test("parseTrustedOrigins rejects paths and invalid URLs", () => {
  assert.throws(() => parseTrustedOrigins("https://example.com/app"), /bare origins/);
  assert.throws(() => parseTrustedOrigins("not-a-url"), /Invalid CORS_ORIGIN/);
});

test("permissions policy disables powerful browser features by default", () => {
  assert.match(permissionsPolicyValue, /camera=\(\)/);
  assert.match(permissionsPolicyValue, /geolocation=\(\)/);
});

test("HSTS is enabled in production unless explicitly disabled", () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousDisableHsts = process.env.DISABLE_HSTS;
  try {
    process.env.NODE_ENV = "development";
    delete process.env.DISABLE_HSTS;
    assert.equal(hstsEnabled(), false);

    process.env.NODE_ENV = "production";
    delete process.env.DISABLE_HSTS;
    assert.equal(hstsEnabled(), true);

    process.env.DISABLE_HSTS = "1";
    assert.equal(hstsEnabled(), false);
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    if (previousDisableHsts === undefined) delete process.env.DISABLE_HSTS;
    else process.env.DISABLE_HSTS = previousDisableHsts;
  }
});

test("CSRF origin checks require a trusted Origin or Referer", () => {
  const trusted = ["https://sellpoint-pn8k.onrender.com"];
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    assert.equal(
      requestOriginAllowed("https://sellpoint-pn8k.onrender.com", undefined, trusted),
      true,
    );
    assert.equal(requestOriginAllowed("https://evil.example", undefined, trusted), false);
    assert.equal(requestOriginAllowed(undefined, undefined, trusted), false);
    assert.equal(
      requestOriginAllowed(
        undefined,
        "https://sellpoint-pn8k.onrender.com/en/log-in",
        trusted,
      ),
      true,
    );
    assert.equal(originFromReferer("not a url"), "");
    assert.equal(
      requestOriginAllowed("http://localhost:3000", undefined, trusted, "localhost:1000"),
      true,
    );
    assert.equal(
      requestOriginAllowed(
        "http://localhost:3000",
        undefined,
        trusted,
        "sellpoint-backend-86i1.onrender.com",
      ),
      false,
    );
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test("CSRF tokens must match exactly", () => {
  assert.equal(tokensMatch("abc", "abc"), true);
  assert.equal(tokensMatch("abc", "abd"), false);
  assert.equal(tokensMatch("", "abc"), false);
});

test("payment webhooks stay exempt from browser CSRF checks", () => {
  assert.equal(isWebhookPath("/api/payments/webhooks/moyasar"), true);
  assert.equal(isWebhookPath("/api/log-in"), false);
});
