import { Prisma } from "../generator/prisma/client.js";
import { HttpError } from "./http.js";
import { getUserEntitlements, type PlanFamily } from "./entitlements.js";
import { toMinorUnits } from "./payments/money.js";

export const SERVICE_ORDER_TRANSITIONS: Record<string, string[]> = {
  PENDING_PAYMENT: ["PAID", "CANCELLED"],
  PAID: ["IN_PROGRESS", "CANCELLED", "DISPUTED"],
  IN_PROGRESS: ["DELIVERED", "DISPUTED", "CANCELLED"],
  DELIVERED: ["COMPLETED", "REVISION_REQUESTED", "DISPUTED"],
  REVISION_REQUESTED: ["DELIVERED", "DISPUTED"],
  COMPLETED: [],
  CANCELLED: ["REFUNDED"],
  REFUNDED: [],
  DISPUTED: ["COMPLETED", "CANCELLED", "REFUNDED"],
};

export const PROJECT_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ["PUBLISHED", "RECEIVING_PROPOSALS", "CANCELLED"],
  PUBLISHED: ["RECEIVING_PROPOSALS", "IN_PROGRESS", "CANCELLED"],
  RECEIVING_PROPOSALS: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["DELIVERED", "DISPUTED", "CANCELLED"],
  DELIVERED: ["COMPLETED", "IN_PROGRESS", "DISPUTED"],
  COMPLETED: [],
  CANCELLED: [],
  DISPUTED: ["COMPLETED", "CANCELLED", "IN_PROGRESS"],
};

export const assertTransition = (
  map: Record<string, string[]>,
  from: string,
  to: string,
) => {
  const allowed = map[from] ?? [];
  if (!allowed.includes(to)) {
    throw new HttpError(409, `Cannot change status from ${from} to ${to}`);
  }
};

export const freelanceLimitsFor = (family: PlanFamily) => ({
  serviceLimit: family === "business" ? -1 : family === "premium" ? 12 : 3,
  monthlyProposalLimit: family === "business" ? -1 : family === "premium" ? 40 : 8,
  portfolioLimit: family === "business" ? 40 : family === "premium" ? 20 : 6,
  featuredEligible: family !== "free",
  publicProfile: true,
});

export const getFreelanceLimits = async (userId: number) => {
  const entitlements = await getUserEntitlements(userId);
  return {
    family: entitlements.family,
    planName: entitlements.planName,
    ...freelanceLimitsFor(entitlements.family),
  };
};

export const commissionBps = () => {
  const raw = Number(process.env.FREELANCE_COMMISSION_BPS ?? "1000");
  if (!Number.isInteger(raw) || raw < 0 || raw > 3000) return 1000;
  return raw;
};

export const splitSarAmount = (amount: string) => {
  const minor = toMinorUnits(amount, "SAR");
  const commissionMinor = Math.round((minor * commissionBps()) / 10000);
  const sellerMinor = minor - commissionMinor;
  const format = (value: number) => `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`;
  return {
    amount: format(minor),
    commission: format(commissionMinor),
    sellerAmount: format(sellerMinor),
  };
};

export const money = (value: Prisma.Decimal | string | number) =>
  new Prisma.Decimal(value.toString()).toFixed(2);

export const monthStartUtc = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
