import prisma from "./prisma.js";
import { HttpError } from "./http.js";
import { sha256 } from "./crypto.js";

export const POLICY_VERSION = "2026-12-22";
export const POLICY_UPDATED_AT = "2026-12-22";

export const LEGAL_DOCUMENTS = [
  { slug: "terms", version: POLICY_VERSION, requiresReacceptance: true },
  { slug: "privacy", version: POLICY_VERSION, requiresReacceptance: true },
  { slug: "cookies", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "acceptable-use", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "advertising", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "buyer-seller", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "subscriptions", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "intellectual-property", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "suspension", version: POLICY_VERSION, requiresReacceptance: false },
  { slug: "disclaimer", version: POLICY_VERSION, requiresReacceptance: false },
] as const;

export type LegalSlug = (typeof LEGAL_DOCUMENTS)[number]["slug"];

export const CONSENT_SOURCES = [
  "registration",
  "oauth",
  "renewal",
  "settings",
  "cookie-banner",
] as const;

export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export type CookiePreferences = {
  necessary: true;
  analytics: boolean;
  marketing: boolean;
};

const visitorKeyPattern = /^[A-Za-z0-9_-]{32,128}$/;

export const hashVisitorKey = (visitorKey: string) => {
  if (!visitorKeyPattern.test(visitorKey)) {
    throw new HttpError(400, "Invalid consent visitor key");
  }
  return sha256(visitorKey);
};

export const normalizeCookiePreferences = (input: {
  analytics?: boolean;
  marketing?: boolean;
}): CookiePreferences => ({
  necessary: true,
  analytics: Boolean(input.analytics),
  marketing: Boolean(input.marketing),
});

export const latestUserConsent = async (
  userId: number,
  consentType: "TERMS" | "PRIVACY_NOTICE" | "MARKETING" | "COOKIE_PREFERENCES",
) =>
  prisma.consentRecord.findFirst({
    where: { userId, consentType },
    orderBy: { createdAt: "desc" },
  });

export const hasCurrentAcceptance = async (
  userId: number,
  consentType: "TERMS" | "PRIVACY_NOTICE",
  expectedStatus: "ACCEPTED" | "ACKNOWLEDGED",
) => {
  const latest = await latestUserConsent(userId, consentType);
  return Boolean(
    latest &&
      latest.status === expectedStatus &&
      latest.policyVersion === POLICY_VERSION,
  );
};

export const consentStatusForUser = async (userId: number) => {
  const [termsAccepted, privacyAcknowledged, marketing, cookies] = await Promise.all([
    hasCurrentAcceptance(userId, "TERMS", "ACCEPTED"),
    hasCurrentAcceptance(userId, "PRIVACY_NOTICE", "ACKNOWLEDGED"),
    latestUserConsent(userId, "MARKETING"),
    latestUserConsent(userId, "COOKIE_PREFERENCES"),
  ]);

  return {
    policyVersion: POLICY_VERSION,
    updatedAt: POLICY_UPDATED_AT,
    termsAccepted,
    privacyAcknowledged,
    needsAcceptance: !termsAccepted || !privacyAcknowledged,
    marketingConsent: marketing?.status === "ACCEPTED" && marketing.policyVersion === POLICY_VERSION,
    cookiePreferences:
      cookies?.policyVersion === POLICY_VERSION && cookies.preferences
        ? cookies.preferences
        : null,
    documents: LEGAL_DOCUMENTS,
  };
};

export const assertCurrentAccountConsent = async (userId: number) => {
  const status = await consentStatusForUser(userId);
  if (status.needsAcceptance) {
    throw new HttpError(403, "You must accept the current Terms and Conditions and acknowledge the Privacy Policy");
  }
};

export const recordAccountConsent = async (input: {
  userId: number;
  source: ConsentSource;
  marketingConsent: boolean;
  cookiePreferences?: CookiePreferences;
}) => {
  const rows = [
    {
      userId: input.userId,
      consentType: "TERMS" as const,
      status: "ACCEPTED" as const,
      policySlug: "terms",
      policyVersion: POLICY_VERSION,
      source: input.source,
    },
    {
      userId: input.userId,
      consentType: "PRIVACY_NOTICE" as const,
      status: "ACKNOWLEDGED" as const,
      policySlug: "privacy",
      policyVersion: POLICY_VERSION,
      source: input.source,
    },
    {
      userId: input.userId,
      consentType: "MARKETING" as const,
      status: input.marketingConsent ? ("ACCEPTED" as const) : ("REJECTED" as const),
      policySlug: "privacy",
      policyVersion: POLICY_VERSION,
      source: input.source,
    },
  ];

  await prisma.$transaction([
    prisma.consentRecord.createMany({ data: rows }),
    prisma.users.update({
      where: { id: input.userId },
      data: { acceptTerms: true },
    }),
    ...(input.cookiePreferences
      ? [
          prisma.consentRecord.create({
            data: {
              userId: input.userId,
              consentType: "COOKIE_PREFERENCES",
              status: "ACCEPTED",
              policySlug: "cookies",
              policyVersion: POLICY_VERSION,
              preferences: input.cookiePreferences,
              source: input.source,
            },
          }),
        ]
      : []),
  ]);
};

export const recordCookiePreferences = async (input: {
  userId?: number;
  visitorKeyHash?: string;
  preferences: CookiePreferences;
  source: ConsentSource;
}) => {
  if (!input.userId && !input.visitorKeyHash) {
    throw new HttpError(400, "A consent subject is required");
  }

  await prisma.consentRecord.createMany({
    data: [
      {
        ...(input.userId ? { userId: input.userId } : {}),
        ...(input.visitorKeyHash ? { visitorKeyHash: input.visitorKeyHash } : {}),
        consentType: "COOKIE_ANALYTICS",
        status: input.preferences.analytics ? "ACCEPTED" : "REJECTED",
        policySlug: "cookies",
        policyVersion: POLICY_VERSION,
        source: input.source,
      },
      {
        ...(input.userId ? { userId: input.userId } : {}),
        ...(input.visitorKeyHash ? { visitorKeyHash: input.visitorKeyHash } : {}),
        consentType: "COOKIE_MARKETING",
        status: input.preferences.marketing ? "ACCEPTED" : "REJECTED",
        policySlug: "cookies",
        policyVersion: POLICY_VERSION,
        source: input.source,
      },
      {
        ...(input.userId ? { userId: input.userId } : {}),
        ...(input.visitorKeyHash ? { visitorKeyHash: input.visitorKeyHash } : {}),
        consentType: "COOKIE_PREFERENCES",
        status: "ACCEPTED",
        policySlug: "cookies",
        policyVersion: POLICY_VERSION,
        preferences: input.preferences,
        source: input.source,
      },
    ],
  });
};
