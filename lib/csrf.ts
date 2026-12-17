import { timingSafeEqual } from "node:crypto";
import { isTrustedOrigin } from "./cors.js";

export const CSRF_COOKIE = "sp_csrf";
export const CSRF_HEADER = "x-csrf-token";

export const originFromReferer = (referer: string | undefined) => {
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
};

const hostnameOf = (host: string | undefined) => {
  if (!host) return "";
  const value = host.split(",")[0]?.trim() ?? "";
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end > 0 ? value.slice(1, end) : value;
  }
  return value.split(":")[0] ?? "";
};

const isLoopbackHost = (host: string | undefined) => {
  const hostname = hostnameOf(host).toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
};

const isLocalBrowserOrigin = (origin: string) => {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (isLoopbackHost(url.hostname)) return true;
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(url.hostname);
  } catch {
    return false;
  }
};

const originTrusted = (
  origin: string,
  trusted: string[],
  requestHost: string | undefined,
) => {
  if (isTrustedOrigin(origin, trusted)) return true;
  // Local API processes often run with NODE_ENV=production. Allow loopback and
  // LAN browser origins only when this API itself is bound to a loopback host.
  return isLoopbackHost(requestHost) && isLocalBrowserOrigin(origin);
};

export const requestOriginAllowed = (
  origin: string | undefined,
  referer: string | undefined,
  trusted: string[],
  requestHost?: string,
) => {
  if (origin) return originTrusted(origin, trusted, requestHost);
  const fromReferer = originFromReferer(referer);
  return Boolean(fromReferer && originTrusted(fromReferer, trusted, requestHost));
};

export const tokensMatch = (left: string, right: string) => {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

export const isWebhookPath = (path: string) =>
  path.startsWith("/api/payments/webhooks/");
