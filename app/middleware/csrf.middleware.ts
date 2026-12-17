import type { NextFunction, Request, Response } from "express";
import { readCookie } from "../../lib/cookies.js";
import { parseTrustedOrigins } from "../../lib/cors.js";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  isWebhookPath,
  requestOriginAllowed,
  tokensMatch,
} from "../../lib/csrf.js";
import { sendLocalized } from "../../lib/i18n/respond.js";

const unsafe = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const trustedOrigins = parseTrustedOrigins(process.env.CORS_ORIGIN);

const submittedToken = (req: Request) => {
  const header = req.get(CSRF_HEADER)?.trim() ?? "";
  if (header) return header;
  const body = req.body;
  if (body && typeof body === "object" && typeof (body as { csrf_token?: unknown }).csrf_token === "string") {
    return (body as { csrf_token: string }).csrf_token.trim();
  }
  return "";
};

const csrfMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (!unsafe.has(req.method) || isWebhookPath(req.path)) {
    next();
    return;
  }

  if (!requestOriginAllowed(req.get("origin"), req.get("referer"), trustedOrigins, req.get("host"))) {
    sendLocalized(req, res, 403, "Cross-site request blocked");
    return;
  }

  const cookieToken = readCookie(req.headers.cookie, CSRF_COOKIE);
  if (!tokensMatch(cookieToken, submittedToken(req))) {
    sendLocalized(req, res, 403, "Cross-site request blocked");
    return;
  }

  next();
};

export default csrfMiddleware;
