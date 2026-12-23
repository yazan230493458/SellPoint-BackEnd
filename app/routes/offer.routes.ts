import { Router } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import { getUserEntitlements } from "../../lib/entitlements.js";
import { createNotification } from "../../lib/notify.js";
import authMiddleware from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";

const router = Router();

const createOfferSchema = z.object({
  adId: z.number().int().positive(),
  amount: z.coerce.number().finite().positive().max(1000000000),
  message: z.string().trim().max(500).optional().default(""),
});

const presentOffer = (offer: {
  id: number;
  adId: number;
  buyerId: number;
  sellerId: number;
  amount: { toString(): string };
  message: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  ad?: { adName: string };
}) => ({
  id: offer.id,
  adId: offer.adId,
  buyerId: offer.buyerId,
  sellerId: offer.sellerId,
  amount: offer.amount.toString(),
  message: offer.message,
  status: offer.status,
  adName: offer.ad?.adName ?? null,
  createdAt: offer.createdAt,
  updatedAt: offer.updatedAt,
});

router.get("/offers", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const [made, received] = await Promise.all([
    prisma.offer.findMany({
      where: { buyerId: req.userId },
      include: { ad: { select: { adName: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.offer.findMany({
      where: { sellerId: req.userId },
      include: { ad: { select: { adName: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  res.status(200).json({
    made: made.map(presentOffer),
    received: received.map(presentOffer),
  });
}));

router.post("/offers", authMiddleware, validate({ body: createOfferSchema }), asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const body = req.input?.body as z.infer<typeof createOfferSchema>;
  const ad = await prisma.ads.findFirst({
    where: { id: body.adId, isActive: true, isDeleted: false },
  });
  if (!ad) throw new HttpError(404, "Ad not found");
  if (ad.userId === req.userId) throw new HttpError(400, "You cannot make an offer on your own ad.");

  const entitlements = await getUserEntitlements(req.userId);
  const offer = await prisma.$transaction(async (tx) => {
    if (entitlements.offerLimit >= 0) {
      const openOffers = await tx.offer.count({
        where: { buyerId: req.userId!, status: "PENDING" },
      });
      if (openOffers >= entitlements.offerLimit) {
        throw new HttpError(403, "You have reached the maximum number of offers.");
      }
    }
    return tx.offer.create({
      data: {
        adId: ad.id,
        buyerId: req.userId!,
        sellerId: ad.userId,
        amount: body.amount,
        message: body.message ?? "",
      },
      include: { ad: { select: { adName: true } } },
    });
  });

  await createNotification({
    userId: ad.userId,
    title: "New offer",
    message: `You received an offer on ${ad.adName}.`,
    type: "AD",
    channel: "offersChannel",
    href: `/search/ad/${ad.id}`,
    dedupeKey: `offer:${offer.id}`,
  });

  res.status(201).json({ offer: presentOffer(offer) });
}));

const loadOwnedOffer = async (offerId: number, userId: number, role: "buyer" | "seller") => {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    include: { ad: { select: { adName: true } } },
  });
  if (!offer) throw new HttpError(404, "Offer not found");
  if (role === "buyer" && offer.buyerId !== userId) throw new HttpError(403, "Forbidden");
  if (role === "seller" && offer.sellerId !== userId) throw new HttpError(403, "Forbidden");
  if (offer.status !== "PENDING") throw new HttpError(400, "This offer is no longer pending.");
  return offer;
};

router.post("/offers/:id/accept", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid offer ID");
  await loadOwnedOffer(id, req.userId, "seller");
  const offer = await prisma.offer.update({
    where: { id },
    data: { status: "ACCEPTED" },
    include: { ad: { select: { adName: true } } },
  });
  res.status(200).json({ offer: presentOffer(offer) });
}));

router.post("/offers/:id/reject", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid offer ID");
  await loadOwnedOffer(id, req.userId, "seller");
  const offer = await prisma.offer.update({
    where: { id },
    data: { status: "REJECTED" },
    include: { ad: { select: { adName: true } } },
  });
  res.status(200).json({ offer: presentOffer(offer) });
}));

router.post("/offers/:id/withdraw", authMiddleware, asyncHandler(async (req, res) => {
  if (!req.userId) throw new HttpError(401, "Unauthorized");
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid offer ID");
  await loadOwnedOffer(id, req.userId, "buyer");
  const offer = await prisma.offer.update({
    where: { id },
    data: { status: "WITHDRAWN" },
    include: { ad: { select: { adName: true } } },
  });
  res.status(200).json({ offer: presentOffer(offer) });
}));

export default router;
