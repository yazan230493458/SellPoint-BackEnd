import type { RequestHandler } from "express";

const isProduction = () => process.env.NODE_ENV === "production";

/**
 * HSTS in production by default.
 * Set DISABLE_HSTS=1 only for non-TLS staging that still uses NODE_ENV=production.
 */
export const hstsEnabled = () =>
  isProduction() && process.env.DISABLE_HSTS !== "1";

/** One year with includeSubDomains (host-only subdomains of this API origin). */
export const HSTS_MAX_AGE_SECONDS = 31_536_000;

export const permissionsPolicyValue =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";

/**
 * Extra headers not covered by helmet defaults / needing explicit values.
 * Helmet still owns CSP, frameguard, nosniff, referrer-policy, and HSTS.
 */
export const additionalSecurityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("Permissions-Policy", permissionsPolicyValue);
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
};
