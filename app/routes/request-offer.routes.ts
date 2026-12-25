import { Router } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import { assertCurrentAccountConsent } from "../../lib/legal.js";
import { createNotification } from "../../lib/notify.js";
import { presentRequestOffer } from "../../lib/requests.js";
import authMiddleware from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { requestWriteRateLimit } from "../middleware/rate-limit.middleware.js";

const router = Router();

const idParams = z.object({
  id: z.coerce.number().int().positive(),
});

const offerBodySchema = z.object({
  amount: z.coerce.number().finite().positive().max(1000000000),
  description: z.string().trim().min(10).max(1000),
  estimatedTime: z.string().trim().min(1).max(80),
});

const offerUpdateSchema = z
  .object({
    amount: z.coerce.number().finite().positive().max(1000000000).optional(),
    description: z.string().trim().min(10).max(1000).optional(),
    estimatedTime: z.string().trim().min(1).max(80).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes provided" });

const requireActor = (req: { userId?: number; username?: string }) => {
  if (!req.userId || !req.username) throw new HttpError(401, "Unauthorized");
  return { userId: req.userId, username: req.username };
};

const offerInclude = {
  seller: {
    select: {
      id: true,
      username: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
    },
  },
  request: {
    select: {
      id: true,
      title: true,
      status: true,
      userId: true,
      currency: true,
    },
  },
} as const;

router.post(
  "/requests/:id/offers",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams, body: offerBodySchema }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    await assertCurrentAccountConsent(actor.userId);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const body = req.input?.body as z.infer<typeof offerBodySchema>;

    const offer = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM marketplace_requests WHERE id = ${id} FOR UPDATE`;
      const request = await tx.marketplaceRequest.findFirst({
        where: { id, isDeleted: false },
      });
      if (!request) throw new HttpError(404, "Request not found");
      if (request.userId === actor.userId) {
        throw new HttpError(400, "You cannot submit an offer on your own request");
      }
      if (request.status !== "OPEN") {
        throw new HttpError(400, "This request is no longer accepting offers");
      }

      const existing = await tx.requestOffer.findFirst({
        where: {
          requestId: request.id,
          sellerId: actor.userId,
          status: { in: ["PENDING", "ACCEPTED"] },
        },
      });
      if (existing) {
        throw new HttpError(409, "You already have an active offer on this request");
      }

      return tx.requestOffer.create({
        data: {
          requestId: request.id,
          sellerId: actor.userId,
          amount: body.amount,
          description: body.description,
          estimatedTime: body.estimatedTime,
        },
        include: offerInclude,
      });
    });

    await createNotification({
      userId: offer.request!.userId,
      title: "New request offer",
      message: `You received an offer on "${offer.request!.title}".`,
      type: "INFO",
      channel: "offersChannel",
      href: `/requests/${offer.requestId}`,
      dedupeKey: `request-offer:${offer.id}`,
    });

    res.status(201).json({
      message: "Offer submitted successfully",
      offer: presentRequestOffer(offer),
    });
  }),
);

router.get(
  "/requests/:id/offers",
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const request = await prisma.marketplaceRequest.findFirst({
      where: { id, userId: actor.userId, isDeleted: false },
      select: { id: true },
    });
    if (!request) throw new HttpError(404, "Request not found");

    const offers = await prisma.requestOffer.findMany({
      where: { requestId: request.id },
      include: offerInclude,
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ offers: offers.map(presentRequestOffer) });
  }),
);

router.get(
  "/request-offers/mine",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const offers = await prisma.requestOffer.findMany({
      where: { sellerId: actor.userId },
      include: offerInclude,
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ offers: offers.map(presentRequestOffer) });
  }),
);

router.get(
  "/request-offers/:id",
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const offer = await prisma.requestOffer.findUnique({
      where: { id },
      include: offerInclude,
    });
    if (!offer || !offer.request) throw new HttpError(404, "Offer not found");
    if (offer.sellerId !== actor.userId && offer.request.userId !== actor.userId) {
      throw new HttpError(403, "Forbidden");
    }
    res.status(200).json({ offer: presentRequestOffer(offer) });
  }),
);

router.patch(
  "/request-offers/:id",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams, body: offerUpdateSchema }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    await assertCurrentAccountConsent(actor.userId);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const body = req.input?.body as z.infer<typeof offerUpdateSchema>;

    const offer = await prisma.requestOffer.findFirst({
      where: { id, sellerId: actor.userId },
      include: { request: true },
    });
    if (!offer) throw new HttpError(404, "Offer not found");
    if (offer.status !== "PENDING") throw new HttpError(400, "This offer can no longer be edited");
    if (offer.request.isDeleted || offer.request.status !== "OPEN") {
      throw new HttpError(400, "This request is no longer accepting offers");
    }

    const updatedCount = await prisma.requestOffer.updateMany({
      where: { id: offer.id, sellerId: actor.userId, status: "PENDING" },
      data: {
        ...(body.amount !== undefined ? { amount: body.amount } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.estimatedTime !== undefined ? { estimatedTime: body.estimatedTime } : {}),
      },
    });
    if (updatedCount.count !== 1) throw new HttpError(400, "This offer can no longer be edited");

    const updated = await prisma.requestOffer.findUniqueOrThrow({
      where: { id: offer.id },
      include: offerInclude,
    });
    res.status(200).json({
      message: "Offer updated successfully",
      offer: presentRequestOffer(updated),
    });
  }),
);

router.patch(
  "/request-offers/:id/accept",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;

    const result = await prisma.$transaction(async (tx) => {
      const offer = await tx.requestOffer.findUnique({
        where: { id },
        include: { request: true },
      });
      if (!offer) throw new HttpError(404, "Offer not found");
      if (offer.request.userId !== actor.userId || offer.request.isDeleted) {
        throw new HttpError(403, "Forbidden");
      }
      if (offer.status !== "PENDING") throw new HttpError(400, "This offer is no longer pending");
      if (offer.request.status !== "OPEN" || offer.request.acceptedOfferId) {
        throw new HttpError(400, "This request is no longer open");
      }

      const locked = await tx.marketplaceRequest.updateMany({
        where: {
          id: offer.requestId,
          userId: actor.userId,
          status: "OPEN",
          isDeleted: false,
          acceptedOfferId: null,
        },
        data: {
          status: "FULFILLED",
          acceptedOfferId: offer.id,
        },
      });
      if (locked.count !== 1) {
        throw new HttpError(409, "An offer has already been accepted for this request");
      }

      const accepted = await tx.requestOffer.updateMany({
        where: { id: offer.id, status: "PENDING" },
        data: { status: "ACCEPTED" },
      });
      if (accepted.count !== 1) {
        throw new HttpError(409, "This offer is no longer pending");
      }

      const rejected = await tx.requestOffer.findMany({
        where: {
          requestId: offer.requestId,
          id: { not: offer.id },
          status: "PENDING",
        },
        select: { id: true, sellerId: true },
      });

      await tx.requestOffer.updateMany({
        where: {
          requestId: offer.requestId,
          id: { not: offer.id },
          status: "PENDING",
        },
        data: { status: "REJECTED" },
      });

      const saved = await tx.requestOffer.findUniqueOrThrow({
        where: { id: offer.id },
        include: offerInclude,
      });

      return { offer: saved, rejected, requestTitle: offer.request.title, requestId: offer.requestId };
    });

    await createNotification({
      userId: result.offer.sellerId,
      title: "Request offer accepted",
      message: `Your offer on "${result.requestTitle}" was accepted.`,
      type: "SUCCESS",
      channel: "offersChannel",
      href: `/requests/${result.requestId}`,
      dedupeKey: `request-offer-accepted:${result.offer.id}`,
    });

    await Promise.all(
      result.rejected.map((item) =>
        createNotification({
          userId: item.sellerId,
          title: "Request offer rejected",
          message: `Your offer on "${result.requestTitle}" was not selected.`,
          type: "WARNING",
          channel: "offersChannel",
          href: `/requests/${result.requestId}`,
          dedupeKey: `request-offer-rejected:${item.id}`,
        }),
      ),
    );

    res.status(200).json({
      message: "Offer accepted successfully",
      offer: presentRequestOffer(result.offer),
    });
  }),
);

router.patch(
  "/request-offers/:id/reject",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const offer = await prisma.requestOffer.findUnique({
      where: { id },
      include: { request: true },
    });
    if (!offer) throw new HttpError(404, "Offer not found");
    if (offer.request.userId !== actor.userId || offer.request.isDeleted) {
      throw new HttpError(403, "Forbidden");
    }
    if (offer.status !== "PENDING") throw new HttpError(400, "This offer is no longer pending");

    const updated = await prisma.requestOffer.updateMany({
      where: { id: offer.id, status: "PENDING" },
      data: { status: "REJECTED" },
    });
    if (updated.count !== 1) throw new HttpError(400, "This offer is no longer pending");

    const saved = await prisma.requestOffer.findUniqueOrThrow({
      where: { id: offer.id },
      include: offerInclude,
    });

    await createNotification({
      userId: offer.sellerId,
      title: "Request offer rejected",
      message: `Your offer on "${offer.request.title}" was rejected.`,
      type: "WARNING",
      channel: "offersChannel",
      href: `/requests/${offer.requestId}`,
      dedupeKey: `request-offer-rejected:${offer.id}`,
    });

    res.status(200).json({
      message: "Offer rejected successfully",
      offer: presentRequestOffer(saved),
    });
  }),
);

router.delete(
  "/request-offers/:id",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const offer = await prisma.requestOffer.findFirst({
      where: { id, sellerId: actor.userId },
      include: { request: true },
    });
    if (!offer) throw new HttpError(404, "Offer not found");
    if (offer.status !== "PENDING") throw new HttpError(400, "This offer can no longer be withdrawn");

    const updated = await prisma.requestOffer.updateMany({
      where: { id: offer.id, sellerId: actor.userId, status: "PENDING" },
      data: { status: "WITHDRAWN" },
    });
    if (updated.count !== 1) throw new HttpError(400, "This offer can no longer be withdrawn");

    await createNotification({
      userId: offer.request.userId,
      title: "Request offer withdrawn",
      message: `An offer on "${offer.request.title}" was withdrawn.`,
      type: "INFO",
      channel: "offersChannel",
      href: `/requests/${offer.requestId}`,
      dedupeKey: `request-offer-withdrawn:${offer.id}`,
    });

    res.status(200).json({ message: "Offer withdrawn successfully" });
  }),
);

export default router;
