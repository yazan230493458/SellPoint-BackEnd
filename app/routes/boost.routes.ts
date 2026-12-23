import { Router } from "express";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import {
  BOOST_DURATION_DAYS,
  BOOST_PERCENT,
  countMonthlyBoosts,
  getUserEntitlements,
  monthStartUtc,
} from "../../lib/entitlements.js";
import authMiddleware from "../middleware/auth.middleware.js";

const router = Router();

router.get("/boosts/usage", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const entitlements = await getUserEntitlements(req.userId);
  const used = await countMonthlyBoosts(req.userId);
  res.status(200).json({
    used,
    limit: entitlements.boostLimit,
    remaining: Math.max(entitlements.boostLimit - used, 0),
    boostPercent: BOOST_PERCENT,
    family: entitlements.family,
  });
}));

router.post("/ads/:id/boost", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid ad ID");

  const entitlements = await getUserEntitlements(req.userId);
  if (entitlements.boostLimit <= 0) {
    throw new HttpError(403, "Boosted posts require a Premium or Business plan.");
  }

  const ad = await prisma.ads.findFirst({
    where: { id, userId: req.userId, isDeleted: false, isActive: true },
  });
  if (!ad) throw new HttpError(404, "Ad not found");

  const endsAt = new Date(Date.now() + BOOST_DURATION_DAYS * 24 * 60 * 60 * 1000);
  const { boost, updated, used } = await prisma.$transaction(async (tx) => {
    const usedCount = await tx.adBoost.count({
      where: { userId: req.userId!, createdAt: { gte: monthStartUtc() } },
    });
    if (usedCount >= entitlements.boostLimit) {
      throw new HttpError(403, "You have reached this month's boost limit.");
    }
    const created = await tx.adBoost.create({
      data: {
        userId: req.userId!,
        adId: ad.id,
        boostPercent: BOOST_PERCENT,
        endsAt,
      },
    });
    const boostedAd = await tx.ads.update({
      where: { id: ad.id },
      data: { boostedUntil: endsAt, boostPercent: BOOST_PERCENT },
    });
    return { boost: created, updated: boostedAd, used: usedCount };
  });

  res.status(201).json({
    message: "Ad boosted successfully",
    boost: {
      id: boost.id,
      adId: boost.adId,
      boostPercent: boost.boostPercent,
      startsAt: boost.startsAt,
      endsAt: boost.endsAt,
    },
    ad: {
      id: updated.id,
      boostedUntil: updated.boostedUntil,
      boostPercent: updated.boostPercent,
    },
    remaining: entitlements.boostLimit - used - 1,
  });
}));

export default router;
