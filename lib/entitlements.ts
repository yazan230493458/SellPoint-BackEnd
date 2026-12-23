import { HttpError } from "./http.js";
import { getActiveSubscription } from "./premium.js";
import prisma from "./prisma.js";

export type PlanFamily = "free" | "premium" | "business";

export type PlanEntitlements = {
  family: PlanFamily;
  planName: string;
  adLimit: number;
  offerLimit: number;
  boostLimit: number;
  analytics: boolean;
  inventory: boolean;
  orders: boolean;
  salesReports: boolean;
  badge: "premium" | "business" | null;
};

const FREE_AD_LIMIT = 15;
const FREE_OFFER_LIMIT = 5;
const PREMIUM_BOOST_LIMIT = 10;
const BUSINESS_BOOST_LIMIT = 15;
export const BOOST_PERCENT = 100;
export const BOOST_DURATION_DAYS = 7;

export const planFamilyFromName = (name?: string | null): PlanFamily => {
  if (name === "Business" || name === "Business Yearly") return "business";
  if (name === "Premium" || name === "Premium Yearly") return "premium";
  return "free";
};

export const entitlementsForFamily = (
  family: PlanFamily,
  planName = family === "free" ? "Free" : family === "business" ? "Business" : "Premium",
  adLimit = family === "free" ? FREE_AD_LIMIT : -1,
): PlanEntitlements => ({
  family,
  planName,
  adLimit,
  offerLimit: family === "free" ? FREE_OFFER_LIMIT : -1,
  boostLimit:
    family === "business" ? BUSINESS_BOOST_LIMIT : family === "premium" ? PREMIUM_BOOST_LIMIT : 0,
  analytics: family !== "free",
  inventory: family === "business",
  orders: family === "business",
  salesReports: family === "business",
  badge: family === "free" ? null : family,
});

export const getUserEntitlements = async (userId: number): Promise<PlanEntitlements> => {
  const subscription = await getActiveSubscription(userId);
  if (!subscription) return entitlementsForFamily("free");
  const family = planFamilyFromName(subscription.plan.name);
  return entitlementsForFamily(family, subscription.plan.name, subscription.plan.adLimit);
};

export const monthStartUtc = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));

export const countMonthlyBoosts = async (userId: number, now = new Date()) =>
  prisma.adBoost.count({
    where: { userId, createdAt: { gte: monthStartUtc(now) } },
  });

export const requirePaidAnalytics = async (userId: number) => {
  const entitlements = await getUserEntitlements(userId);
  if (!entitlements.analytics) {
    throw new HttpError(403, "Ad analytics require a Premium or Business plan.");
  }
  return entitlements;
};

export const requireBusinessFeature = async (
  userId: number,
  feature: "inventory" | "orders" | "salesReports",
) => {
  const entitlements = await getUserEntitlements(userId);
  if (!entitlements[feature]) {
    throw new HttpError(403, "This feature requires a Business plan.");
  }
  return entitlements;
};

export const isAdBoostActive = (ad: { boostedUntil: Date | null; boostPercent: number }, now = new Date()) =>
  Boolean(ad.boostedUntil && ad.boostedUntil > now && ad.boostPercent > 0);
