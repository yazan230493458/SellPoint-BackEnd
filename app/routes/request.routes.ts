import { Router } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma.js";
import countriesData from "../../data/locationData.js";
import categoryOptions from "../../data/categoryOptions.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import { assertCurrentAccountConsent } from "../../lib/legal.js";
import { createNotification } from "../../lib/notify.js";
import {
  presentRequest,
  requestAttachmentSelect,
  requestOwnerSelect,
} from "../../lib/requests.js";
import { unlinkOwnedRequestImage } from "../../lib/uploads.js";
import authMiddleware, { optionalPublicAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  requestWriteRateLimit,
  searchRateLimit,
  uploadRateLimit,
} from "../middleware/rate-limit.middleware.js";
import requestUpload from "../middleware/request-upload.middleware.js";
import { cleanupUploadedFiles, verifyUploadedImages } from "../middleware/upload.middleware.js";

const router = Router();

const countryNames = Object.keys(countriesData);
const currencies = ["SAR", "USD", "EUR", "AED", "EGP", "KWD", "BHD", "QAR", "OMR"] as const;

const emptyToUndefined = (value: unknown) => {
  if (typeof value === "string" && value.trim() === "") return undefined;
  return value;
};

const optionalText = z.preprocess(
  emptyToUndefined,
  z.string().trim().min(1).max(120).optional(),
);

const optionalNumber = z.preprocess(
  emptyToUndefined,
  z.coerce.number().finite().min(0).optional(),
);

const idParams = z.object({
  id: z.coerce.number().int().positive(),
});

const requestFields = {
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(2000),
  requirements: z.string().trim().max(2000).optional().default(""),
  category: z.string().trim().min(2).max(120),
  selectedCountry: z.string().trim().min(1).max(80),
  selectedCity: z.string().trim().min(1).max(80),
  budgetMin: z.coerce.number().finite().min(0).max(1000000000),
  budgetMax: z.coerce.number().finite().min(0).max(1000000000),
  currency: z.enum(currencies).default("SAR"),
  acceptTerms: z.literal(true, { message: "You must accept the terms and conditions" }),
};

const createRequestSchema = z.object(requestFields).refine((value) => value.budgetMin <= value.budgetMax, {
  message: "Minimum budget cannot exceed maximum budget",
  path: ["budgetMin"],
});

const updateRequestSchema = z
  .object({
    title: requestFields.title.optional(),
    description: requestFields.description.optional(),
    requirements: z.string().trim().max(2000).optional(),
    category: requestFields.category.optional(),
    selectedCountry: requestFields.selectedCountry.optional(),
    selectedCity: requestFields.selectedCity.optional(),
    budgetMin: requestFields.budgetMin.optional(),
    budgetMax: requestFields.budgetMax.optional(),
    currency: z.enum(currencies).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes provided" });

const browseSchema = z.object({
  q: optionalText,
  category: optionalText,
  country: optionalText,
  city: optionalText,
  minBudget: optionalNumber,
  maxBudget: optionalNumber,
  sort: z.enum(["newest", "oldest", "budget_asc", "budget_desc", "views"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

const closeSchema = z.object({
  status: z.enum(["CLOSED", "CANCELLED"]).default("CLOSED"),
});

const requireActor = (req: { userId?: number; username?: string }) => {
  if (!req.userId || !req.username) throw new HttpError(401, "Unauthorized");
  return { userId: req.userId, username: req.username };
};

const assertLocation = (country: string, city: string) => {
  if (!countryNames.includes(country)) throw new HttpError(400, "Invalid country");
  const record = countriesData[country as keyof typeof countriesData];
  if (!(record.cities as readonly string[]).includes(city)) {
    throw new HttpError(400, "Invalid city");
  }
  return record.region;
};

const assertCategory = async (category: string) => {
  const staticMatch = categoryOptions.some(
    (option) => option.value === category || option.items.includes(category),
  );
  if (staticMatch) return;
  const dbCategory = await prisma.category.findFirst({
    where: { isActive: true, OR: [{ name: category }, { slug: category }] },
    select: { id: true },
  });
  if (!dbCategory) throw new HttpError(400, "Invalid category");
};

const requestInclude = {
  user: { select: requestOwnerSelect },
  attachments: {
    select: requestAttachmentSelect,
    orderBy: { sortOrder: "asc" as const },
  },
};

const loadVisibleRequest = async (id: number, viewerId?: number, role?: string) => {
  const request = await prisma.marketplaceRequest.findFirst({
    where: {
      id,
      isDeleted: false,
      OR: [
        { status: { in: ["OPEN", "FULFILLED", "CLOSED"] } },
        ...(viewerId ? [{ userId: viewerId }] : []),
        ...(role === "ADMIN" || role === "OWNER" ? [{ id }] : []),
      ],
    },
    include: {
      ...requestInclude,
      _count: { select: { offers: true } },
    },
  });
  if (!request) throw new HttpError(404, "Request not found");
  if (request.status === "CANCELLED" && request.userId !== viewerId && role !== "ADMIN" && role !== "OWNER") {
    throw new HttpError(404, "Request not found");
  }
  return request;
};

const loadOwnedOpenRequest = async (id: number, userId: number) => {
  const request = await prisma.marketplaceRequest.findFirst({
    where: { id, userId, isDeleted: false },
  });
  if (!request) throw new HttpError(404, "Request not found");
  return request;
};

router.get(
  "/requests",
  searchRateLimit,
  optionalPublicAuth,
  validate({ query: browseSchema }),
  asyncHandler(async (req, res) => {
    const query = req.input?.query as z.infer<typeof browseSchema>;
    const where = {
      isDeleted: false,
      status: "OPEN" as const,
      ...(query.category ? { category: query.category } : {}),
      ...(query.country ? { selectedCountry: query.country } : {}),
      ...(query.city ? { selectedCity: query.city } : {}),
      ...(query.minBudget !== undefined ? { budgetMax: { gte: query.minBudget } } : {}),
      ...(query.maxBudget !== undefined ? { budgetMin: { lte: query.maxBudget } } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: "insensitive" as const } },
              { description: { contains: query.q, mode: "insensitive" as const } },
              { requirements: { contains: query.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const orderBy =
      query.sort === "oldest"
        ? { createdAt: "asc" as const }
        : query.sort === "budget_asc"
          ? { budgetMin: "asc" as const }
          : query.sort === "budget_desc"
            ? { budgetMax: "desc" as const }
            : query.sort === "views"
              ? { views: "desc" as const }
              : { createdAt: "desc" as const };

    const [total, requests] = await Promise.all([
      prisma.marketplaceRequest.count({ where }),
      prisma.marketplaceRequest.findMany({
        where,
        include: requestInclude,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    res.status(200).json({
      requests: requests.map((request) => presentRequest(request, req.userId)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit) || 1,
    });
  }),
);

router.post(
  "/requests",
  requestWriteRateLimit,
  authMiddleware,
  validate({ body: createRequestSchema }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    await assertCurrentAccountConsent(actor.userId);
    const body = req.input?.body as z.infer<typeof createRequestSchema>;
    const region = assertLocation(body.selectedCountry, body.selectedCity);
    await assertCategory(body.category);

    const request = await prisma.marketplaceRequest.create({
      data: {
        userId: actor.userId,
        title: body.title,
        description: body.description,
        requirements: body.requirements ?? "",
        category: body.category,
        selectedCountry: body.selectedCountry,
        selectedRegion: region,
        selectedCity: body.selectedCity,
        budgetMin: body.budgetMin,
        budgetMax: body.budgetMax,
        currency: body.currency,
      },
      include: requestInclude,
    });

    res.status(201).json({
      message: "Request created successfully",
      request: presentRequest(request, actor.userId),
    });
  }),
);

router.get(
  "/requests/mine",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const requests = await prisma.marketplaceRequest.findMany({
      where: { userId: actor.userId, isDeleted: false },
      include: {
        ...requestInclude,
        _count: { select: { offers: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({
      requests: requests.map((request) => presentRequest(request, actor.userId)),
    });
  }),
);

router.get(
  "/requests/:id",
  optionalPublicAuth,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const request = await loadVisibleRequest(id, req.userId, req.role);
    if (req.userId !== request.userId) {
      await prisma.marketplaceRequest.update({
        where: { id: request.id },
        data: { views: { increment: 1 } },
      });
      request.views += 1;
    }

    let myOffer = null;
    if (req.userId && req.userId !== request.userId) {
      const offer = await prisma.requestOffer.findFirst({
        where: {
          requestId: request.id,
          sellerId: req.userId,
          status: { in: ["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN"] },
        },
        orderBy: { createdAt: "desc" },
      });
      if (offer) {
        myOffer = {
          id: offer.id,
          amount: offer.amount.toString(),
          description: offer.description,
          estimatedTime: offer.estimatedTime,
          status: offer.status,
        };
      }
    }

    res.status(200).json({
      request: {
        ...presentRequest(request, req.userId),
        myOffer,
      },
    });
  }),
);

router.patch(
  "/requests/:id",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams, body: updateRequestSchema }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    await assertCurrentAccountConsent(actor.userId);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const body = req.input?.body as z.infer<typeof updateRequestSchema>;
    const existing = await loadOwnedOpenRequest(id, actor.userId);
    if (existing.status !== "OPEN") {
      throw new HttpError(400, "Only open requests can be edited");
    }

    const nextCountry = body.selectedCountry ?? existing.selectedCountry;
    const nextCity = body.selectedCity ?? existing.selectedCity;
    const region = assertLocation(nextCountry, nextCity);
    if (body.category) await assertCategory(body.category);

    const budgetMin = body.budgetMin ?? Number(existing.budgetMin);
    const budgetMax = body.budgetMax ?? Number(existing.budgetMax);
    if (budgetMin > budgetMax) {
      throw new HttpError(400, "Minimum budget cannot exceed maximum budget");
    }

    const request = await prisma.marketplaceRequest.update({
      where: { id: existing.id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.requirements !== undefined ? { requirements: body.requirements } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.selectedCountry !== undefined || body.selectedCity !== undefined
          ? {
              selectedCountry: nextCountry,
              selectedCity: nextCity,
              selectedRegion: region,
            }
          : {}),
        ...(body.budgetMin !== undefined ? { budgetMin: body.budgetMin } : {}),
        ...(body.budgetMax !== undefined ? { budgetMax: body.budgetMax } : {}),
        ...(body.currency !== undefined ? { currency: body.currency } : {}),
      },
      include: requestInclude,
    });

    res.status(200).json({
      message: "Request updated successfully",
      request: presentRequest(request, actor.userId),
    });
  }),
);

router.delete(
  "/requests/:id",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const existing = await prisma.marketplaceRequest.findFirst({
      where: { id, userId: actor.userId, isDeleted: false },
      include: { attachments: true },
    });
    if (!existing) throw new HttpError(404, "Request not found");

    const pendingOffers = await prisma.requestOffer.findMany({
      where: { requestId: existing.id, status: "PENDING" },
      select: { id: true, sellerId: true },
    });

    await prisma.$transaction(async (tx) => {
      const updated = await tx.marketplaceRequest.updateMany({
        where: { id: existing.id, userId: actor.userId, isDeleted: false },
        data: { isDeleted: true, status: existing.status === "OPEN" ? "CANCELLED" : existing.status },
      });
      if (updated.count !== 1) throw new HttpError(404, "Request not found");
      await tx.requestOffer.updateMany({
        where: { requestId: existing.id, status: "PENDING" },
        data: { status: "REJECTED" },
      });
    });

    await Promise.all(
      pendingOffers.map((offer) =>
        createNotification({
          userId: offer.sellerId,
          title: "Request closed",
          message: `The request "${existing.title}" was cancelled.`,
          type: "WARNING",
          channel: "offersChannel",
          href: `/requests/${existing.id}`,
          dedupeKey: `request-deleted:${existing.id}:${offer.id}`,
        }),
      ),
    );

    for (const attachment of existing.attachments) {
      await unlinkOwnedRequestImage(attachment.url, actor.username, existing.id);
    }

    res.status(200).json({ message: "Request deleted successfully" });
  }),
);

router.patch(
  "/requests/:id/close",
  requestWriteRateLimit,
  authMiddleware,
  validate({ params: idParams, body: closeSchema }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const body = req.input?.body as z.infer<typeof closeSchema>;
    const existing = await loadOwnedOpenRequest(id, actor.userId);
    if (existing.status !== "OPEN") {
      throw new HttpError(400, "Only open requests can be closed");
    }

    const pendingOffers = await prisma.requestOffer.findMany({
      where: { requestId: existing.id, status: "PENDING" },
      select: { id: true, sellerId: true },
    });

    const request = await prisma.$transaction(async (tx) => {
      const updated = await tx.marketplaceRequest.updateMany({
        where: { id: existing.id, userId: actor.userId, status: "OPEN", isDeleted: false },
        data: { status: body.status },
      });
      if (updated.count !== 1) throw new HttpError(409, "Request status changed");
      await tx.requestOffer.updateMany({
        where: { requestId: existing.id, status: "PENDING" },
        data: { status: "REJECTED" },
      });
      return tx.marketplaceRequest.findFirstOrThrow({
        where: { id: existing.id },
        include: requestInclude,
      });
    });

    await Promise.all(
      pendingOffers.map((offer) =>
        createNotification({
          userId: offer.sellerId,
          title: "Request closed",
          message:
            body.status === "CANCELLED"
              ? `The request "${existing.title}" was cancelled.`
              : `The request "${existing.title}" was closed.`,
          type: "WARNING",
          channel: "offersChannel",
          href: `/requests/${existing.id}`,
          dedupeKey: `request-${body.status === "CANCELLED" ? "cancelled" : "closed"}:${existing.id}:${offer.id}`,
        }),
      ),
    );

    res.status(200).json({
      message: "Request closed successfully",
      request: presentRequest(request, actor.userId),
    });
  }),
);

router.post(
  "/requests/:id/attachments",
  uploadRateLimit,
  authMiddleware,
  validate({ params: idParams }),
  requestUpload.array("images", 8),
  verifyUploadedImages,
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const { id } = req.input?.params as z.infer<typeof idParams>;
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      const request = await prisma.marketplaceRequest.findFirst({
        where: { id, userId: actor.userId, isDeleted: false, status: "OPEN" },
        include: { attachments: true },
      });
      if (!request) throw new HttpError(404, "Request not found");
      if (!files || files.length === 0) throw new HttpError(400, "Invalid data provided");
      if (request.attachments.length + files.length > 8) {
        throw new HttpError(400, "Image limit reached");
      }

      const startOrder = request.attachments.length;
      await prisma.requestAttachment.createMany({
        data: files.map((file, index) => ({
          requestId: request.id,
          url: `/uploads/users/${actor.username}/requests/${request.id}/${file.filename}`,
          sortOrder: startOrder + index,
        })),
      });

      const attachments = await prisma.requestAttachment.findMany({
        where: { requestId: request.id },
        orderBy: { sortOrder: "asc" },
      });
      res.status(201).json({
        message: "Images uploaded successfully",
        attachments,
      });
    } catch (error) {
      await cleanupUploadedFiles(req);
      throw error;
    }
  }),
);

router.delete(
  "/requests/:id/attachments/:attachmentId",
  requestWriteRateLimit,
  authMiddleware,
  validate({
    params: z.object({
      id: z.coerce.number().int().positive(),
      attachmentId: z.coerce.number().int().positive(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const actor = requireActor(req);
    const params = req.input?.params as { id: number; attachmentId: number };
    const request = await prisma.marketplaceRequest.findFirst({
      where: { id: params.id, userId: actor.userId, isDeleted: false, status: "OPEN" },
    });
    if (!request) throw new HttpError(404, "Request not found");

    const attachment = await prisma.requestAttachment.findFirst({
      where: { id: params.attachmentId, requestId: request.id },
    });
    if (!attachment) throw new HttpError(404, "Attachment not found");

    await prisma.requestAttachment.delete({ where: { id: attachment.id } });
    await unlinkOwnedRequestImage(attachment.url, actor.username, request.id);
    res.status(200).json({ message: "Attachment removed successfully" });
  }),
);

export default router;
