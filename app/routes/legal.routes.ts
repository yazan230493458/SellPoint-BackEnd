import { Router } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import authMiddleware, { optionalAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { legalRateLimit } from "../middleware/rate-limit.middleware.js";
import {
  LEGAL_DOCUMENTS,
  POLICY_UPDATED_AT,
  POLICY_VERSION,
  consentStatusForUser,
  hashVisitorKey,
  latestUserConsent,
  normalizeCookiePreferences,
  recordAccountConsent,
  recordCookiePreferences,
} from "../../lib/legal.js";

const router = Router();

const acceptSchema = z.object({
  acceptTerms: z.literal(true, { message: "You must accept the terms and conditions" }),
  privacyNoticeAcknowledged: z.literal(true, {
    message: "You must acknowledge the privacy notice",
  }),
  marketingConsent: z.boolean().optional().default(false),
  policyVersion: z.literal(POLICY_VERSION),
  source: z.enum(["oauth", "renewal", "settings"]).optional().default("renewal"),
});

const marketingSchema = z.object({
  marketingConsent: z.boolean(),
  policyVersion: z.literal(POLICY_VERSION),
});

const cookieSchema = z.object({
  analytics: z.boolean(),
  marketing: z.boolean(),
  policyVersion: z.literal(POLICY_VERSION),
  visitorKey: z.string().trim().min(32).max(128).optional(),
  source: z.enum(["cookie-banner", "settings"]).optional().default("cookie-banner"),
});

router.get("/legal/documents", asyncHandler(async (_req, res) => {
  res.status(200).json({
    version: POLICY_VERSION,
    updatedAt: POLICY_UPDATED_AT,
    documents: LEGAL_DOCUMENTS,
  });
}));

router.get("/legal/me", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  res.status(200).json(await consentStatusForUser(req.userId));
}));

router.get("/legal/history", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const records = await prisma.consentRecord.findMany({
    where: { userId: req.userId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      consentType: true,
      status: true,
      policySlug: true,
      policyVersion: true,
      preferences: true,
      source: true,
      createdAt: true,
    },
  });
  res.status(200).json({ records });
}));

router.post(
  "/legal/accept",
  authMiddleware,
  legalRateLimit,
  validate({ body: acceptSchema }),
  asyncHandler(async (req, res) => {
    if (!req.userId) throw new HttpError(401, "Unauthorized");
    const body = req.input?.body as z.infer<typeof acceptSchema>;
    await recordAccountConsent({
      userId: req.userId,
      source: body.source,
      marketingConsent: body.marketingConsent,
    });
    res.status(200).json(await consentStatusForUser(req.userId));
  }),
);

router.post(
  "/legal/marketing",
  authMiddleware,
  legalRateLimit,
  validate({ body: marketingSchema }),
  asyncHandler(async (req, res) => {
    if (!req.userId) throw new HttpError(401, "Unauthorized");
    const body = req.input?.body as z.infer<typeof marketingSchema>;
    await prisma.consentRecord.create({
      data: {
        userId: req.userId,
        consentType: "MARKETING",
        status: body.marketingConsent ? "ACCEPTED" : "WITHDRAWN",
        policySlug: "privacy",
        policyVersion: POLICY_VERSION,
        source: "settings",
      },
    });
    res.status(200).json(await consentStatusForUser(req.userId));
  }),
);

router.get("/legal/cookies", optionalAuth, asyncHandler(async (req, res) => {
  if (req.userId) {
    const latest = await latestUserConsent(req.userId, "COOKIE_PREFERENCES");
    res.status(200).json({
      policyVersion: POLICY_VERSION,
      preferences: latest?.policyVersion === POLICY_VERSION ? latest.preferences : null,
    });
    return;
  }

  const visitorKey = typeof req.query.visitorKey === "string" ? req.query.visitorKey : "";
  if (!visitorKey) {
    res.status(200).json({ policyVersion: POLICY_VERSION, preferences: null });
    return;
  }

  const latest = await prisma.consentRecord.findFirst({
    where: {
      visitorKeyHash: hashVisitorKey(visitorKey),
      consentType: "COOKIE_PREFERENCES",
      userId: null,
    },
    orderBy: { createdAt: "desc" },
  });
  res.status(200).json({
    policyVersion: POLICY_VERSION,
    preferences: latest?.policyVersion === POLICY_VERSION ? latest.preferences : null,
  });
}));

router.post(
  "/legal/cookies",
  optionalAuth,
  legalRateLimit,
  validate({ body: cookieSchema }),
  asyncHandler(async (req, res) => {
    const body = req.input?.body as z.infer<typeof cookieSchema>;
    const preferences = normalizeCookiePreferences(body);
    const visitorKeyHash = body.visitorKey ? hashVisitorKey(body.visitorKey) : undefined;

    if (!req.userId && !visitorKeyHash) {
      throw new HttpError(400, "A consent visitor key is required");
    }

    await recordCookiePreferences({
      ...(req.userId ? { userId: req.userId } : {}),
      ...(visitorKeyHash ? { visitorKeyHash } : {}),
      preferences,
      source: body.source,
    });

    res.status(200).json({
      policyVersion: POLICY_VERSION,
      preferences,
    });
  }),
);

export default router;
