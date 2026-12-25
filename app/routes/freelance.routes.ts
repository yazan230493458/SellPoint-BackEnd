import { Router } from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import { assertCurrentAccountConsent } from "../../lib/legal.js";
import { publicUserSelect } from "../../lib/sanitize.js";
import { createNotification } from "../../lib/notify.js";
import { resolveInsidePrivate } from "../../lib/uploads.js";
import {
  PROJECT_TRANSITIONS,
  SERVICE_ORDER_TRANSITIONS,
  assertTransition,
  getFreelanceLimits,
  money,
  monthStartUtc,
  splitSarAmount,
} from "../../lib/freelance-policy.js";
import {
  settleFreelancePaymentFailure,
  settleFreelancePaymentSuccess,
} from "../../lib/freelance-payments.js";
import {
  PAYMENT_METHODS,
  getActiveProviderId,
  getPaymentGateway,
  isPaymentProviderConfigured,
  type PaymentMethodId,
} from "../../lib/payments/index.js";
import authMiddleware, { optionalPublicAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  requestWriteRateLimit,
  searchRateLimit,
  uploadRateLimit,
  authRateLimit,
} from "../middleware/rate-limit.middleware.js";
import {
  orderFileUpload,
  portfolioImageUpload,
  projectDeliveryUpload,
  projectImageUpload,
  serviceImageUpload,
} from "../middleware/freelance-upload.middleware.js";
import { cleanupUploadedFiles, verifyUploadedImages } from "../middleware/upload.middleware.js";

const router = Router();

const idParams = z.object({ id: z.coerce.number().int().positive() });
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12),
});

const requireUser = (userId?: number) => {
  if (!userId) throw new HttpError(401, "Unauthorized");
  return userId;
};

const requireWriter = async (userId?: number) => {
  const id = requireUser(userId);
  await assertCurrentAccountConsent(id);
  return id;
};

const publicFileUrl = (file: Express.Multer.File, username: string, parts: string[]) =>
  `/uploads/users/${username}/${parts.join("/")}/${file.filename}`;

const sellerSelect = {
  ...publicUserSelect,
  freelancerProfile: {
    select: {
      title: true,
      availability: true,
      averageRating: true,
      reviewCount: true,
      completedOrders: true,
      isPublic: true,
    },
  },
} as const;

const presentUser = (user: {
  id: number;
  username: string | null;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  freelancerProfile?: {
    title: string;
    availability: string;
    averageRating: { toString(): string };
    reviewCount: number;
    completedOrders: number;
    isPublic: boolean;
  } | null;
}) => ({
  id: user.id,
  username: user.username,
  firstName: user.firstName,
  lastName: user.lastName,
  avatarUrl: user.avatarUrl,
  title: user.freelancerProfile?.isPublic ? user.freelancerProfile.title : "",
  availability: user.freelancerProfile?.availability ?? "AVAILABLE",
  averageRating: user.freelancerProfile?.averageRating.toString() ?? "0",
  reviewCount: user.freelancerProfile?.reviewCount ?? 0,
  completedOrders: user.freelancerProfile?.completedOrders ?? 0,
});

const ensureProfile = (userId: number) =>
  prisma.freelancerProfile.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });

const refreshRating = async (userId: number) => {
  const aggregate = await prisma.freelanceReview.aggregate({
    where: { revieweeId: userId },
    _avg: { rating: true },
    _count: { rating: true },
  });
  await ensureProfile(userId);
  await prisma.freelancerProfile.update({
    where: { userId },
    data: {
      averageRating: aggregate._avg.rating ?? 0,
      reviewCount: aggregate._count.rating,
    },
  });
};

const ensureConversation = async (input: {
  buyerId: number;
  sellerId: number;
  serviceOrderId?: number;
  projectId?: number;
}) => {
  const existing = await prisma.chat.findFirst({
    where: {
      buyerId: input.buyerId,
      sellerId: input.sellerId,
      ...(input.serviceOrderId ? { serviceOrderId: input.serviceOrderId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    },
  });
  if (existing) return existing;
  return prisma.chat.create({
    data: {
      buyerId: input.buyerId,
      sellerId: input.sellerId,
      ...(input.serviceOrderId ? { serviceOrderId: input.serviceOrderId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    },
  });
};

router.get("/freelance/categories", asyncHandler(async (_req, res) => {
  const categories = await prisma.freelanceCategory.findMany({
    where: { parentId: null },
    orderBy: { sortOrder: "asc" },
    include: { children: { orderBy: { sortOrder: "asc" } } },
  });
  res.json({ categories });
}));

const serviceListQuery = pageQuery.extend({
  q: z.string().trim().max(120).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  maxDelivery: z.coerce.number().int().positive().optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  seller: z.string().trim().max(80).optional(),
  sort: z.enum(["newest", "price_asc", "price_desc", "rating", "delivery"]).default("newest"),
});

router.get("/freelance/services", searchRateLimit, optionalPublicAuth, validate({ query: serviceListQuery }), asyncHandler(async (req, res) => {
  const query = req.input?.query as z.infer<typeof serviceListQuery>;
  const where = {
    isDeleted: false,
    status: "ACTIVE" as const,
    AND: [
      ...(query.categoryId ? [{ OR: [{ categoryId: query.categoryId }, { category: { parentId: query.categoryId } }] }] : []),
      ...(query.q
        ? [{
            OR: [
              { title: { contains: query.q, mode: "insensitive" as const } },
              { description: { contains: query.q, mode: "insensitive" as const } },
            ],
          }]
        : []),
    ],
    ...(query.minPrice !== undefined || query.maxPrice !== undefined
      ? { price: { ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}), ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}) } }
      : {}),
    ...(query.maxDelivery ? { deliveryDays: { lte: query.maxDelivery } } : {}),
    ...(query.seller ? { seller: { username: { equals: query.seller, mode: "insensitive" as const } } } : {}),
    ...(query.minRating
      ? { seller: { freelancerProfile: { averageRating: { gte: query.minRating } } } }
      : {}),
  };
  const orderBy =
    query.sort === "price_asc" ? [{ price: "asc" as const }]
      : query.sort === "price_desc" ? [{ price: "desc" as const }]
        : query.sort === "delivery" ? [{ deliveryDays: "asc" as const }]
          : query.sort === "rating" ? [{ seller: { freelancerProfile: { averageRating: "desc" as const } } }]
            : [{ isFeatured: "desc" as const }, { createdAt: "desc" as const }];
  const [total, services] = await prisma.$transaction([
    prisma.freelanceService.count({ where }),
    prisma.freelanceService.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: {
        images: { orderBy: { sortOrder: "asc" }, take: 1 },
        category: true,
        seller: { select: sellerSelect },
      },
    }),
  ]);
  res.json({
    total,
    page: query.page,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
    services: services.map((service) => ({
      id: service.id,
      title: service.title,
      price: money(service.price),
      currency: service.currency,
      deliveryDays: service.deliveryDays,
      isFeatured: service.isFeatured,
      views: service.views,
      createdAt: service.createdAt,
      imageUrl: service.images[0]?.url ?? null,
      category: service.category,
      seller: presentUser(service.seller),
    })),
  });
}));

router.get("/freelance/services/mine", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const services = await prisma.freelanceService.findMany({
    where: { userId, isDeleted: false },
    orderBy: { updatedAt: "desc" },
    include: { images: { orderBy: { sortOrder: "asc" }, take: 1 }, category: true },
  });
  res.json({
    services: services.map((service) => ({
      id: service.id,
      title: service.title,
      status: service.status,
      price: money(service.price),
      deliveryDays: service.deliveryDays,
      imageUrl: service.images[0]?.url ?? null,
      category: service.category,
    })),
  });
}));

router.get("/freelance/services/:id", optionalPublicAuth, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const service = await prisma.freelanceService.findFirst({
    where: { id, isDeleted: false },
    include: {
      images: { orderBy: { sortOrder: "asc" } },
      packages: { orderBy: { price: "asc" } },
      category: { include: { parent: true } },
      seller: { select: sellerSelect },
    },
  });
  if (!service) throw new HttpError(404, "Service not found");
  const owner = req.userId === service.userId;
  if (service.status !== "ACTIVE" && !owner) throw new HttpError(404, "Service not found");
  if (!owner) {
    await prisma.freelanceService.update({ where: { id }, data: { views: { increment: 1 } } });
  }
  const favorite = req.userId
    ? await prisma.serviceFavorite.findUnique({ where: { userId_serviceId: { userId: req.userId, serviceId: id } } })
    : null;
  const related = await prisma.freelanceService.findMany({
    where: { categoryId: service.categoryId, status: "ACTIVE", isDeleted: false, id: { not: id } },
    take: 4,
    orderBy: { createdAt: "desc" },
    include: { images: { take: 1, orderBy: { sortOrder: "asc" } }, seller: { select: sellerSelect }, category: true },
  });
  const reviews = await prisma.freelanceReview.findMany({
    where: { revieweeId: service.userId, serviceOrder: { serviceId: id } },
    orderBy: { createdAt: "desc" },
    take: 8,
    include: { reviewer: { select: publicUserSelect } },
  });
  res.json({
    service: {
      id: service.id,
      userId: service.userId,
      title: service.title,
      description: service.description,
      deliverables: service.deliverables,
      requirements: service.requirements,
      price: money(service.price),
      currency: service.currency,
      deliveryDays: service.deliveryDays,
      revisions: service.revisions,
      status: service.status,
      isFeatured: service.isFeatured,
      views: service.views + (owner ? 0 : 1),
      images: service.images,
      packages: service.packages.map((item) => ({ ...item, price: money(item.price) })),
      category: service.category,
      seller: presentUser(service.seller),
      isOwner: owner,
      isFavorite: Boolean(favorite),
    },
    related: related.map((item) => ({
      id: item.id,
      title: item.title,
      price: money(item.price),
      currency: item.currency,
      deliveryDays: item.deliveryDays,
      imageUrl: item.images[0]?.url ?? null,
      category: item.category,
      seller: presentUser(item.seller),
    })),
    reviews: reviews.map((review) => ({
      id: review.id,
      rating: review.rating,
      text: review.text,
      reply: review.reply,
      createdAt: review.createdAt,
      reviewer: review.reviewer,
    })),
  });
}));

const packageSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  price: z.coerce.number().min(1).max(1000000),
  deliveryDays: z.coerce.number().int().min(1).max(365),
  revisions: z.coerce.number().int().min(0).max(20).default(1),
});

const serviceWriteSchema = z.object({
  title: z.string().trim().min(8).max(120),
  description: z.string().trim().min(20).max(5000),
  deliverables: z.string().trim().max(2000).default(""),
  requirements: z.string().trim().max(2000).default(""),
  categoryId: z.coerce.number().int().positive(),
  price: z.coerce.number().min(1).max(1000000),
  deliveryDays: z.coerce.number().int().min(1).max(365),
  revisions: z.coerce.number().int().min(0).max(20).default(1),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("DRAFT"),
  packages: z.array(packageSchema).max(5).default([]),
});

const servicePatchSchema = z.object({
  title: z.string().trim().min(8).max(120).optional(),
  description: z.string().trim().min(20).max(5000).optional(),
  deliverables: z.string().trim().max(2000).optional(),
  requirements: z.string().trim().max(2000).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  price: z.coerce.number().min(1).max(1000000).optional(),
  deliveryDays: z.coerce.number().int().min(1).max(365).optional(),
  revisions: z.coerce.number().int().min(0).max(20).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
  packages: z.array(packageSchema).max(5).optional(),
});

router.post("/freelance/services", authMiddleware, requestWriteRateLimit, validate({ body: serviceWriteSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as z.infer<typeof serviceWriteSchema>;
  const category = await prisma.freelanceCategory.findUnique({ where: { id: body.categoryId } });
  if (!category) throw new HttpError(400, "Category not found");
  const limits = await getFreelanceLimits(userId);
  if (body.status === "ACTIVE" && limits.serviceLimit >= 0) {
    const active = await prisma.freelanceService.count({ where: { userId, isDeleted: false, status: "ACTIVE" } });
    if (active >= limits.serviceLimit) {
      throw new HttpError(403, "Published service limit reached for the current plan");
    }
  }
  await ensureProfile(userId);
  const service = await prisma.freelanceService.create({
    data: {
      userId,
      categoryId: body.categoryId,
      title: body.title,
      description: body.description,
      deliverables: body.deliverables,
      requirements: body.requirements,
      price: body.price.toFixed(2),
      deliveryDays: body.deliveryDays,
      revisions: body.revisions,
      status: body.status,
      packages: {
        create: [
          {
            name: "Basic",
            description: body.deliverables,
            price: body.price.toFixed(2),
            deliveryDays: body.deliveryDays,
            revisions: body.revisions,
            isBase: true,
          },
          ...body.packages.map((item) => ({
            name: item.name,
            description: item.description,
            price: item.price.toFixed(2),
            deliveryDays: item.deliveryDays,
            revisions: item.revisions,
            isBase: false,
          })),
        ],
      },
    },
  });
  res.status(201).json({ service: { id: service.id, status: service.status } });
}));

router.patch("/freelance/services/:id", authMiddleware, requestWriteRateLimit, validate({ params: idParams, body: servicePatchSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof servicePatchSchema>;
  const existing = await prisma.freelanceService.findFirst({ where: { id, userId, isDeleted: false } });
  if (!existing) throw new HttpError(404, "Service not found");
  if (body.status === "ACTIVE" && existing.status !== "ACTIVE") {
    const limits = await getFreelanceLimits(userId);
    if (limits.serviceLimit >= 0) {
      const active = await prisma.freelanceService.count({ where: { userId, isDeleted: false, status: "ACTIVE" } });
      if (active >= limits.serviceLimit) throw new HttpError(403, "Published service limit reached for the current plan");
    }
  }
  const service = await prisma.freelanceService.update({
    where: { id },
    data: {
      ...(body.title ? { title: body.title } : {}),
      ...(body.description ? { description: body.description } : {}),
      ...(body.deliverables !== undefined ? { deliverables: body.deliverables } : {}),
      ...(body.requirements !== undefined ? { requirements: body.requirements } : {}),
      ...(body.categoryId ? { categoryId: body.categoryId } : {}),
      ...(body.price !== undefined ? { price: body.price.toFixed(2) } : {}),
      ...(body.deliveryDays ? { deliveryDays: body.deliveryDays } : {}),
      ...(body.revisions !== undefined ? { revisions: body.revisions } : {}),
      ...(body.status ? { status: body.status } : {}),
    },
  });
  if (body.price !== undefined || body.deliveryDays !== undefined || body.revisions !== undefined || body.deliverables !== undefined) {
    await prisma.servicePackage.updateMany({
      where: { serviceId: id, isBase: true },
      data: {
        ...(body.price !== undefined ? { price: body.price.toFixed(2) } : {}),
        ...(body.deliveryDays !== undefined ? { deliveryDays: body.deliveryDays } : {}),
        ...(body.revisions !== undefined ? { revisions: body.revisions } : {}),
        ...(body.deliverables !== undefined ? { description: body.deliverables } : {}),
      },
    });
  }
  if (body.packages) {
    await prisma.servicePackage.deleteMany({ where: { serviceId: id, isBase: false } });
    if (body.packages.length > 0) {
      await prisma.servicePackage.createMany({
        data: body.packages.map((item) => ({
          serviceId: id,
          name: item.name,
          description: item.description,
          price: item.price.toFixed(2),
          deliveryDays: item.deliveryDays,
          revisions: item.revisions,
        })),
      });
    }
  }
  res.json({ service: { id: service.id, status: service.status } });
}));

router.delete("/freelance/services/:id", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const updated = await prisma.freelanceService.updateMany({
    where: { id, userId, isDeleted: false },
    data: { isDeleted: true, status: "PAUSED" },
  });
  if (updated.count !== 1) throw new HttpError(404, "Service not found");
  res.json({ message: "Service removed" });
}));

router.post("/freelance/services/:id/images", authMiddleware, uploadRateLimit, validate({ params: idParams }), serviceImageUpload.array("images", 6), verifyUploadedImages, asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    const service = await prisma.freelanceService.findFirst({ where: { id, userId, isDeleted: false }, include: { images: true } });
    if (!service) throw new HttpError(404, "Service not found");
    if (!req.username) throw new HttpError(400, "Username is required before uploading images");
    if (files.length === 0) throw new HttpError(400, "No images uploaded");
    if (service.images.length + files.length > 6) throw new HttpError(400, "Image limit reached");
    await prisma.freelanceServiceImage.createMany({
      data: files.map((file, index) => ({
        serviceId: id,
        url: publicFileUrl(file, req.username!, ["freelance", "services", String(id)]),
        sortOrder: service.images.length + index,
      })),
    });
    res.status(201).json({ message: "Images uploaded" });
  } catch (error) {
    await cleanupUploadedFiles(req);
    throw error;
  }
}));

router.post("/freelance/services/:id/favorite", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const service = await prisma.freelanceService.findFirst({ where: { id, isDeleted: false, status: "ACTIVE" } });
  if (!service) throw new HttpError(404, "Service not found");
  const existing = await prisma.serviceFavorite.findUnique({ where: { userId_serviceId: { userId, serviceId: id } } });
  if (existing) {
    await prisma.serviceFavorite.delete({ where: { id: existing.id } });
    res.json({ favorite: false });
    return;
  }
  await prisma.serviceFavorite.create({ data: { userId, serviceId: id } });
  res.json({ favorite: true });
}));

const orderCreateSchema = z.object({
  serviceId: z.number().int().positive(),
  packageId: z.number().int().positive().optional(),
  requirements: z.string().trim().min(10).max(4000),
});

router.post("/freelance/orders", authMiddleware, requestWriteRateLimit, validate({ body: orderCreateSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as z.infer<typeof orderCreateSchema>;
  const service = await prisma.freelanceService.findFirst({
    where: { id: body.serviceId, isDeleted: false, status: "ACTIVE" },
    include: { packages: true, seller: { select: { freelancerProfile: true } } },
  });
  if (!service) throw new HttpError(404, "Service not found");
  if (service.userId === userId) throw new HttpError(400, "You cannot purchase your own service");
  if (service.seller.freelancerProfile?.availability === "UNAVAILABLE") {
    throw new HttpError(409, "This seller is not accepting orders");
  }
  const selected = body.packageId
    ? service.packages.find((item) => item.id === body.packageId)
    : service.packages.find((item) => item.isBase) ?? service.packages[0];
  if (!selected) throw new HttpError(400, "Service package not found");
  const split = splitSarAmount(money(selected.price));
  const order = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM freelance_services WHERE id = ${service.id} FOR UPDATE`;
    const open = await tx.serviceOrder.findFirst({
      where: {
        buyerId: userId,
        serviceId: service.id,
        status: { in: ["PENDING_PAYMENT", "PAID", "IN_PROGRESS", "DELIVERED", "REVISION_REQUESTED", "DISPUTED"] },
      },
    });
    if (open) throw new HttpError(409, "You already have an open order for this service");
    return tx.serviceOrder.create({
      data: {
        serviceId: service.id,
        packageId: selected.id,
        buyerId: userId,
        sellerId: service.userId,
        title: service.title,
        amount: split.amount,
        commission: split.commission,
        sellerEarnings: split.sellerAmount,
        deliveryDays: selected.deliveryDays,
        revisionsAllowed: selected.revisions,
        requirements: body.requirements,
        status: "PENDING_PAYMENT",
      },
    });
  });
  await ensureConversation({ buyerId: userId, sellerId: service.userId, serviceOrderId: order.id });
  await createNotification({
    userId: service.userId,
    title: "New service order",
    message: "A buyer started a service order. Payment is still pending.",
    type: "INFO",
    channel: "offersChannel",
    href: `/freelance/orders/${order.id}`,
    dedupeKey: `freelance-order-created:${order.id}`,
  });
  res.status(201).json({ order: { id: order.id, status: order.status, amount: money(order.amount) } });
}));

const loadOrder = async (id: number, userId: number) => {
  const order = await prisma.serviceOrder.findFirst({
    where: { id, OR: [{ buyerId: userId }, { sellerId: userId }] },
    include: {
      service: { select: { id: true, title: true } },
      package: true,
      buyer: { select: publicUserSelect },
      seller: { select: publicUserSelect },
      attachments: true,
      deliveries: { orderBy: { createdAt: "asc" } },
      revisionNotes: { orderBy: { createdAt: "asc" } },
      payments: { orderBy: { createdAt: "desc" } },
      review: true,
      chats: { select: { id: true }, take: 1 },
    },
  });
  if (!order) throw new HttpError(404, "Order not found");
  return order;
};

router.get("/freelance/orders", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const orders = await prisma.serviceOrder.findMany({
    where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
    orderBy: { createdAt: "desc" },
    include: { service: { select: { title: true } } },
  });
  res.json({
    orders: orders.map((order) => ({
      id: order.id,
      title: order.title,
      status: order.status,
      amount: money(order.amount),
      currency: order.currency,
      role: order.buyerId === userId ? "buyer" : "seller",
      createdAt: order.createdAt,
    })),
  });
}));

router.get("/freelance/orders/:id", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const order = await loadOrder(id, userId);
  res.json({
    order: {
      ...order,
      amount: money(order.amount),
      commission: money(order.commission),
      sellerEarnings: money(order.sellerEarnings),
      package: order.package ? { ...order.package, price: money(order.package.price) } : null,
      payments: order.payments.map((payment) => ({
        id: payment.id,
        status: payment.status,
        amount: money(payment.amount),
        paidAt: payment.paidAt,
      })),
      role: order.buyerId === userId ? "buyer" : "seller",
      conversationId: order.chats[0]?.id ?? null,
    },
  });
}));

router.post("/freelance/orders/:id/files", authMiddleware, uploadRateLimit, validate({ params: idParams }), orderFileUpload.array("images", 4), verifyUploadedImages, asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    const order = await loadOrder(id, userId);
    if (!["PENDING_PAYMENT", "PAID", "IN_PROGRESS", "REVISION_REQUESTED"].includes(order.status)) {
      throw new HttpError(409, "Files cannot be added in the current status");
    }
    if (files.length === 0) throw new HttpError(400, "No files uploaded");
    await prisma.serviceOrderFile.createMany({
      data: files.map((file) => ({
        orderId: id,
        url: file.filename,
        kind: order.buyerId === userId ? "requirement" : "delivery",
      })),
    });
    res.status(201).json({ message: "Files uploaded" });
  } catch (error) {
    await cleanupUploadedFiles(req);
    throw error;
  }
}));

router.get("/freelance/orders/:id/files/:filename", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const id = Number(req.params.id);
  const filename = String(req.params.filename ?? "");
  if (!Number.isSafeInteger(id) || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(filename)) {
    throw new HttpError(400, "Invalid file");
  }
  await loadOrder(id, userId);
  const stored = await prisma.serviceOrderFile.findFirst({ where: { orderId: id, url: filename }, select: { id: true } });
  if (!stored) throw new HttpError(404, "File not found");
  const filePath = resolveInsidePrivate("freelance", "orders", String(id), filename);
  if (!filePath) throw new HttpError(400, "Invalid file");
  await fs.access(filePath);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.sendFile(path.resolve(filePath));
}));

const checkoutSchema = z.object({
  paymentMethod: z.enum(PAYMENT_METHODS).default("mada"),
  locale: z.enum(["en", "ar"]).default("en"),
});

const startCheckout = async (input: {
  userId: number;
  amount: string;
  commission: string;
  sellerAmount: string;
  purpose: "SERVICE_ORDER" | "PROJECT_MILESTONE";
  serviceOrderId?: number;
  milestoneId?: number;
  paymentMethod: PaymentMethodId;
  locale: "en" | "ar";
  successPath: string;
  backPath: string;
  description: string;
}) => {
  const existing = await prisma.freelancePayment.findFirst({
    where: {
      userId: input.userId,
      purpose: input.purpose,
      status: "PENDING",
      ...(input.serviceOrderId ? { serviceOrderId: input.serviceOrderId } : {}),
      ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
  const payment = existing ?? await prisma.freelancePayment.create({
    data: {
      userId: input.userId,
      purpose: input.purpose,
      amount: input.amount,
      commission: input.commission,
      sellerAmount: input.sellerAmount,
      currency: "SAR",
      status: "PENDING",
      provider: getActiveProviderId(),
      paymentMethod: input.paymentMethod,
      ...(input.serviceOrderId ? { serviceOrderId: input.serviceOrderId } : {}),
      ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
    },
  });

  if (!isPaymentProviderConfigured()) {
    return {
      providerConfigured: false,
      settlement: "platform_collected",
      escrow: false,
      payment: { id: payment.id, amount: money(payment.amount), status: payment.status },
      checkout: null,
      message: "Payment provider credentials are not configured. The order stays unpaid until a verified gateway payment exists.",
    };
  }

  const gateway = getPaymentGateway(getActiveProviderId());
  const checkout = await gateway.createCheckout({
    paymentId: payment.id,
    freelancePaymentId: payment.id,
    userId: input.userId,
    amount: money(payment.amount),
    currency: "SAR",
    description: `sp_freelance:${payment.id} ${input.description}`,
    paymentMethod: input.paymentMethod,
    locale: input.locale,
    successPath: `${input.successPath}${input.successPath.includes("?") ? "&" : "?"}paymentId=${payment.id}`,
    backPath: input.backPath,
  });
  await prisma.freelancePayment.update({
    where: { id: payment.id },
    data: { providerIntentId: checkout.intentId ?? null },
  });
  return {
    providerConfigured: true,
    settlement: "platform_collected",
    escrow: false,
    payment: { id: payment.id, amount: money(payment.amount), status: payment.status },
    checkout: {
      checkoutUrl: checkout.checkoutUrl ?? null,
      intentId: checkout.intentId ?? null,
    },
    message: "Checkout created. Payment is confirmed only after backend verification.",
  };
};

router.post("/freelance/orders/:id/checkout", authMiddleware, authRateLimit, validate({ params: idParams, body: checkoutSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof checkoutSchema>;
  const order = await prisma.serviceOrder.findFirst({ where: { id, buyerId: userId } });
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status !== "PENDING_PAYMENT") throw new HttpError(409, "Order is not awaiting payment");
  const result = await startCheckout({
    userId,
    amount: money(order.amount),
    commission: money(order.commission),
    sellerAmount: money(order.sellerEarnings),
    purpose: "SERVICE_ORDER",
    serviceOrderId: order.id,
    paymentMethod: body.paymentMethod,
    locale: body.locale,
    successPath: "/freelance/payment/result",
    backPath: `/freelance/orders/${order.id}`,
    description: order.title,
  });
  res.status(202).json(result);
}));

const verifySchema = z.object({
  paymentId: z.number().int().positive(),
  providerPaymentId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
});

router.post("/freelance/payments/verify", authMiddleware, authRateLimit, validate({ body: verifySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as z.infer<typeof verifySchema>;
  const payment = await prisma.freelancePayment.findFirst({ where: { id: body.paymentId, userId } });
  if (!payment) throw new HttpError(404, "Payment not found");
  if (!isPaymentProviderConfigured()) throw new HttpError(503, "Payment provider is not configured");
  const gateway = getPaymentGateway("moyasar");
  const invoiceId = body.invoiceId ?? payment.providerIntentId ?? undefined;
  if (body.providerPaymentId) {
    const remote = await gateway.fetchPayment(body.providerPaymentId);
    if (remote.status === "paid") {
      await settleFreelancePaymentSuccess({
        paymentId: payment.id,
        providerReference: remote.id,
        amountMinor: remote.amountMinor,
        currency: remote.currency,
      });
    } else if (remote.status === "failed") {
      await settleFreelancePaymentFailure({ paymentId: payment.id, providerReference: remote.id });
    }
  } else if (invoiceId && gateway.fetchInvoice) {
    const invoice = await gateway.fetchInvoice(invoiceId);
    const paid = invoice.payments.find((item) => item.status === "paid");
    if (invoice.status === "paid" && paid) {
      await settleFreelancePaymentSuccess({
        paymentId: payment.id,
        providerReference: paid.id,
        amountMinor: invoice.amountMinor,
        currency: invoice.currency,
      });
    }
  } else {
    throw new HttpError(400, "Payment verification requires a provider reference");
  }
  const fresh = await prisma.freelancePayment.findUnique({ where: { id: payment.id } });
  res.json({
    payment: fresh ? { id: fresh.id, status: fresh.status, amount: money(fresh.amount) } : null,
    verified: fresh?.status === "COMPLETED",
  });
}));

const transitionOrder = async (orderId: number, userId: number, to: string, role: "buyer" | "seller" | "either") => {
  const order = await loadOrder(orderId, userId);
  if (role === "buyer" && order.buyerId !== userId) throw new HttpError(403, "Only the buyer can do this");
  if (role === "seller" && order.sellerId !== userId) throw new HttpError(403, "Only the seller can do this");
  assertTransition(SERVICE_ORDER_TRANSITIONS, order.status, to);
  return order;
};

router.post("/freelance/orders/:id/start", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const order = await transitionOrder(id, userId, "IN_PROGRESS", "seller");
  const dueAt = new Date(Date.now() + order.deliveryDays * 24 * 60 * 60 * 1000);
  const started = await prisma.serviceOrder.updateMany({
    where: { id, sellerId: userId, status: "PAID" },
    data: { status: "IN_PROGRESS", dueAt },
  });
  if (started.count !== 1) throw new HttpError(409, "Order cannot be started");
  await createNotification({
    userId: order.buyerId,
    title: "Order started",
    message: "The seller started your service order.",
    type: "INFO",
    channel: "offersChannel",
    href: `/freelance/orders/${id}`,
  });
  res.json({ status: "IN_PROGRESS" });
}));

const deliverySchema = z.object({ message: z.string().trim().min(5).max(4000) });

router.post("/freelance/orders/:id/deliver", authMiddleware, validate({ params: idParams, body: deliverySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof deliverySchema>;
  const order = await transitionOrder(id, userId, "DELIVERED", "seller");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.serviceOrder.updateMany({
      where: { id, sellerId: userId, status: order.status },
      data: { status: "DELIVERED" },
    });
    if (moved.count !== 1) throw new HttpError(409, "Order could not be delivered");
    await tx.serviceOrderDelivery.create({ data: { orderId: id, sellerId: userId, message: body.message } });
  });
  await createNotification({
    userId: order.buyerId,
    title: "Work delivered",
    message: "The seller delivered the service order.",
    type: "SUCCESS",
    channel: "offersChannel",
    href: `/freelance/orders/${id}`,
  });
  res.json({ status: "DELIVERED" });
}));

router.post("/freelance/orders/:id/revision", authMiddleware, validate({ params: idParams, body: deliverySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof deliverySchema>;
  const order = await transitionOrder(id, userId, "REVISION_REQUESTED", "buyer");
  if (order.revisionsUsed >= order.revisionsAllowed) throw new HttpError(409, "Revision limit reached");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.serviceOrder.updateMany({
      where: { id, buyerId: userId, status: "DELIVERED", revisionsUsed: { lt: order.revisionsAllowed } },
      data: { status: "REVISION_REQUESTED", revisionsUsed: { increment: 1 } },
    });
    if (moved.count !== 1) throw new HttpError(409, "Revision could not be requested");
    await tx.serviceOrderRevision.create({ data: { orderId: id, buyerId: userId, message: body.message } });
  });
  res.json({ status: "REVISION_REQUESTED" });
}));

router.post("/freelance/orders/:id/accept", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const order = await transitionOrder(id, userId, "COMPLETED", "buyer");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.serviceOrder.updateMany({ where: { id, status: "DELIVERED" }, data: { status: "COMPLETED" } });
    if (moved.count !== 1) throw new HttpError(409, "Order could not be completed");
    await tx.freelancerProfile.updateMany({
      where: { userId: order.sellerId },
      data: { completedOrders: { increment: 1 } },
    });
  });
  await createNotification({
    userId: order.sellerId,
    title: "Order completed",
    message: "The buyer accepted the delivered work.",
    type: "SUCCESS",
    channel: "offersChannel",
    href: `/freelance/orders/${id}`,
  });
  res.json({ status: "COMPLETED" });
}));

router.post("/freelance/orders/:id/cancel", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const order = await loadOrder(id, userId);
  if (order.buyerId !== userId) throw new HttpError(403, "Only the buyer can cancel");
  if (!["PENDING_PAYMENT", "PAID"].includes(order.status)) {
    throw new HttpError(409, "This order can no longer be cancelled directly");
  }
  assertTransition(SERVICE_ORDER_TRANSITIONS, order.status, "CANCELLED");
  const cancelled = await prisma.serviceOrder.updateMany({
    where: { id, buyerId: userId, status: order.status },
    data: { status: "CANCELLED" },
  });
  if (cancelled.count !== 1) throw new HttpError(409, "Order could not be cancelled");
  if (order.status === "PAID") {
    await prisma.freelancePayment.updateMany({
      where: { serviceOrderId: id, status: "COMPLETED" },
      data: { status: "REFUND_REQUESTED" },
    });
  }
  res.json({
    status: "CANCELLED",
    refund: order.status === "PAID" ? "requested" : "not_required",
    message: order.status === "PAID"
      ? "Cancellation recorded. A provider refund is requested and is not completed until the payment provider confirms it."
      : "Order cancelled.",
  });
}));

router.post("/freelance/orders/:id/dispute", authMiddleware, validate({ params: idParams, body: deliverySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const order = await transitionOrder(id, userId, "DISPUTED", "either");
  const disputed = await prisma.serviceOrder.updateMany({
    where: { id, status: order.status, OR: [{ buyerId: userId }, { sellerId: userId }] },
    data: { status: "DISPUTED" },
  });
  if (disputed.count !== 1) throw new HttpError(409, "Dispute could not be opened");
  res.json({ status: "DISPUTED" });
}));

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().max(1000).default(""),
});

router.post("/freelance/orders/:id/review", authMiddleware, validate({ params: idParams, body: reviewSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof reviewSchema>;
  const order = await loadOrder(id, userId);
  if (order.buyerId !== userId) throw new HttpError(403, "Only the buyer can review");
  if (order.status !== "COMPLETED") throw new HttpError(409, "Reviews are available after completion");
  if (order.review) throw new HttpError(409, "This order already has a review");
  const review = await prisma.freelanceReview.create({
    data: {
      reviewerId: userId,
      revieweeId: order.sellerId,
      serviceOrderId: id,
      rating: body.rating,
      text: body.text,
    },
  });
  await refreshRating(order.sellerId);
  res.status(201).json({ review: { id: review.id } });
}));

router.post("/freelance/reviews/:id/reply", authMiddleware, validate({ params: idParams, body: z.object({ reply: z.string().trim().min(2).max(1000) }) }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as { reply: string };
  const review = await prisma.freelanceReview.findFirst({ where: { id, revieweeId: userId } });
  if (!review) throw new HttpError(404, "Review not found");
  await prisma.freelanceReview.update({ where: { id }, data: { reply: body.reply } });
  res.json({ message: "Reply saved" });
}));

const projectListQuery = pageQuery.extend({
  q: z.string().trim().max(120).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  skill: z.string().trim().max(60).optional(),
  minBudget: z.coerce.number().min(0).optional(),
  maxBudget: z.coerce.number().min(0).optional(),
  sort: z.enum(["newest", "budget_desc", "budget_asc"]).default("newest"),
});

router.get("/freelance/projects", searchRateLimit, optionalPublicAuth, validate({ query: projectListQuery }), asyncHandler(async (req, res) => {
  const query = req.input?.query as z.infer<typeof projectListQuery>;
  const where = {
    isDeleted: false,
    visibility: "PUBLIC" as const,
    status: { in: ["PUBLISHED", "RECEIVING_PROPOSALS"] as Array<"PUBLISHED" | "RECEIVING_PROPOSALS"> },
    AND: [
      ...(query.categoryId ? [{ OR: [{ categoryId: query.categoryId }, { category: { parentId: query.categoryId } }] }] : []),
      ...(query.q
        ? [{
            OR: [
              { title: { contains: query.q, mode: "insensitive" as const } },
              { description: { contains: query.q, mode: "insensitive" as const } },
            ],
          }]
        : []),
    ],
    ...(query.skill ? { skills: { some: { name: { equals: query.skill, mode: "insensitive" as const } } } } : {}),
    ...(query.minBudget !== undefined ? { budgetMax: { gte: query.minBudget } } : {}),
    ...(query.maxBudget !== undefined ? { budgetMin: { lte: query.maxBudget } } : {}),
  };
  const orderBy = query.sort === "budget_desc"
    ? [{ budgetMax: "desc" as const }]
    : query.sort === "budget_asc"
      ? [{ budgetMin: "asc" as const }]
      : [{ createdAt: "desc" as const }];
  const [total, projects] = await prisma.$transaction([
    prisma.freelanceProject.count({ where }),
    prisma.freelanceProject.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: {
        category: true,
        skills: true,
        client: { select: publicUserSelect },
        _count: { select: { proposals: true } },
      },
    }),
  ]);
  res.json({
    total,
    page: query.page,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
    projects: projects.map((project) => ({
      id: project.id,
      title: project.title,
      budgetMin: money(project.budgetMin),
      budgetMax: money(project.budgetMax),
      currency: project.currency,
      durationDays: project.durationDays,
      status: project.status,
      views: project.views,
      createdAt: project.createdAt,
      proposalCount: project._count.proposals,
      category: project.category,
      skills: project.skills.map((skill) => skill.name),
      client: project.client,
    })),
  });
}));

const projectFields = z.object({
  title: z.string().trim().min(8).max(120),
  description: z.string().trim().min(20).max(5000),
  categoryId: z.coerce.number().int().positive(),
  budgetMin: z.coerce.number().min(1).max(1000000),
  budgetMax: z.coerce.number().min(1).max(1000000),
  durationDays: z.coerce.number().int().min(1).max(365),
  skills: z.array(z.string().trim().min(2).max(60)).max(12).default([]),
  visibility: z.enum(["PUBLIC", "INVITE_ONLY"]).default("PUBLIC"),
  proposalDeadline: z.string().datetime().optional(),
  publish: z.boolean().default(false),
});

const projectWriteSchema = projectFields.refine((value) => value.budgetMin <= value.budgetMax, {
  message: "Minimum budget cannot exceed maximum budget",
});

router.post("/freelance/projects", authMiddleware, requestWriteRateLimit, validate({ body: projectWriteSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as z.infer<typeof projectWriteSchema>;
  const category = await prisma.freelanceCategory.findUnique({ where: { id: body.categoryId } });
  if (!category) throw new HttpError(400, "Category not found");
  const project = await prisma.freelanceProject.create({
    data: {
      clientId: userId,
      categoryId: body.categoryId,
      title: body.title,
      description: body.description,
      budgetMin: body.budgetMin.toFixed(2),
      budgetMax: body.budgetMax.toFixed(2),
      durationDays: body.durationDays,
      visibility: body.visibility,
      status: body.publish ? "RECEIVING_PROPOSALS" : "DRAFT",
      ...(body.proposalDeadline ? { proposalDeadline: new Date(body.proposalDeadline) } : {}),
      skills: { create: body.skills.map((name) => ({ name })) },
    },
  });
  res.status(201).json({ project: { id: project.id, status: project.status } });
}));

router.get("/freelance/projects/mine", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const projects = await prisma.freelanceProject.findMany({
    where: { isDeleted: false, OR: [{ clientId: userId }, { freelancerId: userId }] },
    orderBy: { updatedAt: "desc" },
    include: { category: true, _count: { select: { proposals: true } } },
  });
  res.json({
    projects: projects.map((project) => ({
      id: project.id,
      title: project.title,
      status: project.status,
      budgetMin: money(project.budgetMin),
      budgetMax: money(project.budgetMax),
      role: project.clientId === userId ? "client" : "freelancer",
      proposalCount: project._count.proposals,
      category: project.category,
    })),
  });
}));

router.get("/freelance/projects/:id", optionalPublicAuth, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const project = await prisma.freelanceProject.findFirst({
    where: { id, isDeleted: false },
    include: {
      category: true,
      skills: true,
      attachments: true,
      client: { select: publicUserSelect },
      freelancer: { select: publicUserSelect },
      milestones: true,
      deliveries: { orderBy: { createdAt: "asc" } },
      revisions: { orderBy: { createdAt: "asc" } },
      review: true,
      _count: { select: { proposals: true } },
    },
  });
  if (!project) throw new HttpError(404, "Project not found");
  const participant = req.userId === project.clientId || req.userId === project.freelancerId;
  const visible = project.visibility === "PUBLIC" && ["PUBLISHED", "RECEIVING_PROPOSALS", "IN_PROGRESS", "DELIVERED", "COMPLETED"].includes(project.status);
  if (!participant && !visible && req.userId !== project.clientId) throw new HttpError(404, "Project not found");
  if (!participant) {
    await prisma.freelanceProject.update({ where: { id }, data: { views: { increment: 1 } } });
  }
  const myProposal = req.userId
    ? await prisma.projectProposal.findUnique({ where: { projectId_freelancerId: { projectId: id, freelancerId: req.userId } } })
    : null;
  const favorite = req.userId
    ? await prisma.projectFavorite.findUnique({ where: { userId_projectId: { userId: req.userId, projectId: id } } })
    : null;
  res.json({
    project: {
      id: project.id,
      title: project.title,
      description: project.description,
      budgetMin: money(project.budgetMin),
      budgetMax: money(project.budgetMax),
      currency: project.currency,
      durationDays: project.durationDays,
      visibility: project.visibility,
      proposalDeadline: project.proposalDeadline,
      status: project.status,
      views: project.views,
      category: project.category,
      skills: project.skills.map((skill) => skill.name),
      attachments: project.attachments,
      client: project.client,
      freelancer: project.freelancer,
      proposalCount: project._count.proposals,
      milestones: participant ? project.milestones.map((item) => ({ ...item, amount: money(item.amount) })) : [],
      deliveries: participant ? project.deliveries : [],
      revisions: participant ? project.revisions : [],
      review: participant ? project.review : null,
      isClient: req.userId === project.clientId,
      isFreelancer: req.userId === project.freelancerId,
      isFavorite: Boolean(favorite),
      myProposal: myProposal
        ? { id: myProposal.id, status: myProposal.status, amount: money(myProposal.amount), deliveryDays: myProposal.deliveryDays, coverLetter: myProposal.coverLetter }
        : null,
    },
  });
}));

const projectPatchSchema = z.object({
  title: z.string().trim().min(8).max(120).optional(),
  description: z.string().trim().min(20).max(5000).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  budgetMin: z.coerce.number().min(1).max(1000000).optional(),
  budgetMax: z.coerce.number().min(1).max(1000000).optional(),
  durationDays: z.coerce.number().int().min(1).max(365).optional(),
  skills: z.array(z.string().trim().min(2).max(60)).max(12).optional(),
  visibility: z.enum(["PUBLIC", "INVITE_ONLY"]).optional(),
  proposalDeadline: z.string().datetime().optional(),
  publish: z.boolean().optional(),
});

router.patch("/freelance/projects/:id", authMiddleware, validate({ params: idParams, body: projectPatchSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof projectPatchSchema>;
  if (body.budgetMin !== undefined && body.budgetMax !== undefined && body.budgetMin > body.budgetMax) {
    throw new HttpError(400, "Minimum budget cannot exceed maximum budget");
  }
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  if (!["DRAFT", "PUBLISHED", "RECEIVING_PROPOSALS"].includes(project.status)) {
    throw new HttpError(409, "This project can no longer be edited");
  }
  await prisma.freelanceProject.update({
    where: { id },
    data: {
      ...(body.title ? { title: body.title } : {}),
      ...(body.description ? { description: body.description } : {}),
      ...(body.categoryId ? { categoryId: body.categoryId } : {}),
      ...(body.budgetMin !== undefined ? { budgetMin: body.budgetMin.toFixed(2) } : {}),
      ...(body.budgetMax !== undefined ? { budgetMax: body.budgetMax.toFixed(2) } : {}),
      ...(body.durationDays ? { durationDays: body.durationDays } : {}),
      ...(body.visibility ? { visibility: body.visibility } : {}),
      ...(body.publish ? { status: "RECEIVING_PROPOSALS" } : {}),
    },
  });
  if (body.skills) {
    await prisma.projectSkill.deleteMany({ where: { projectId: id } });
    if (body.skills.length) {
      await prisma.projectSkill.createMany({ data: body.skills.map((name) => ({ projectId: id, name })) });
    }
  }
  res.json({ message: "Project updated" });
}));

router.post("/freelance/projects/:id/attachments", authMiddleware, uploadRateLimit, validate({ params: idParams }), projectImageUpload.array("images", 6), verifyUploadedImages, asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, isDeleted: false }, include: { attachments: true } });
    if (!project) throw new HttpError(404, "Project not found");
    if (!req.username) throw new HttpError(400, "Username is required before uploading images");
    if (project.attachments.length + files.length > 6) throw new HttpError(400, "Attachment limit reached");
    await prisma.projectAttachment.createMany({
      data: files.map((file, index) => ({
        projectId: id,
        url: publicFileUrl(file, req.username!, ["freelance", "projects", String(id)]),
        sortOrder: project.attachments.length + index,
      })),
    });
    res.status(201).json({ message: "Attachments uploaded" });
  } catch (error) {
    await cleanupUploadedFiles(req);
    throw error;
  }
}));

router.post("/freelance/projects/:id/favorite", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const existing = await prisma.projectFavorite.findUnique({ where: { userId_projectId: { userId, projectId: id } } });
  if (existing) {
    await prisma.projectFavorite.delete({ where: { id: existing.id } });
    res.json({ favorite: false });
    return;
  }
  await prisma.projectFavorite.create({ data: { userId, projectId: id } });
  res.json({ favorite: true });
}));

const proposalSchema = z.object({
  coverLetter: z.string().trim().min(20).max(4000),
  amount: z.coerce.number().min(1).max(1000000),
  deliveryDays: z.coerce.number().int().min(1).max(365),
  portfolioNote: z.string().trim().max(1000).default(""),
});

const proposalPatchSchema = z.object({
  coverLetter: z.string().trim().min(20).max(4000).optional(),
  amount: z.coerce.number().min(1).max(1000000).optional(),
  deliveryDays: z.coerce.number().int().min(1).max(365).optional(),
  portfolioNote: z.string().trim().max(1000).optional(),
});

router.post("/freelance/projects/:id/proposals", authMiddleware, requestWriteRateLimit, validate({ params: idParams, body: proposalSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof proposalSchema>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  if (project.clientId === userId) throw new HttpError(400, "You cannot propose on your own project");
  if (!["PUBLISHED", "RECEIVING_PROPOSALS"].includes(project.status)) throw new HttpError(409, "This project is not accepting proposals");
  if (project.proposalDeadline && project.proposalDeadline < new Date()) throw new HttpError(409, "The proposal deadline has passed");
  const limits = await getFreelanceLimits(userId);
  if (limits.monthlyProposalLimit >= 0) {
    const used = await prisma.projectProposal.count({
      where: { freelancerId: userId, createdAt: { gte: monthStartUtc() }, status: { not: "WITHDRAWN" } },
    });
    if (used >= limits.monthlyProposalLimit) throw new HttpError(403, "Monthly proposal limit reached for the current plan");
  }
  await ensureProfile(userId);
  try {
    const proposal = await prisma.projectProposal.create({
      data: {
        projectId: id,
        freelancerId: userId,
        coverLetter: body.coverLetter,
        amount: body.amount.toFixed(2),
        deliveryDays: body.deliveryDays,
        portfolioNote: body.portfolioNote,
      },
    });
    await createNotification({
      userId: project.clientId,
      title: "New proposal",
      message: "A freelancer submitted a proposal for your project.",
      type: "INFO",
      channel: "offersChannel",
      href: `/freelance/projects/${id}`,
      dedupeKey: `freelance-proposal:${proposal.id}`,
    });
    res.status(201).json({ proposal: { id: proposal.id, status: proposal.status } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") {
      throw new HttpError(409, "You already submitted a proposal for this project");
    }
    throw error;
  }
}));

router.get("/freelance/projects/:id/proposals", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  const proposals = await prisma.projectProposal.findMany({
    where: { projectId: id },
    orderBy: { createdAt: "desc" },
    include: { freelancer: { select: sellerSelect } },
  });
  res.json({
    proposals: proposals.map((proposal) => ({
      id: proposal.id,
      coverLetter: proposal.coverLetter,
      amount: money(proposal.amount),
      deliveryDays: proposal.deliveryDays,
      portfolioNote: proposal.portfolioNote,
      status: proposal.status,
      freelancer: presentUser(proposal.freelancer),
    })),
  });
}));

router.get("/freelance/proposals/mine", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const proposals = await prisma.projectProposal.findMany({
    where: { freelancerId: userId },
    orderBy: { createdAt: "desc" },
    include: { project: { select: { id: true, title: true, status: true } } },
  });
  res.json({
    proposals: proposals.map((proposal) => ({
      id: proposal.id,
      status: proposal.status,
      amount: money(proposal.amount),
      deliveryDays: proposal.deliveryDays,
      project: proposal.project,
    })),
  });
}));

router.patch("/freelance/proposals/:id", authMiddleware, validate({ params: idParams, body: proposalPatchSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof proposalPatchSchema>;
  const proposal = await prisma.projectProposal.findFirst({ where: { id, freelancerId: userId, status: "PENDING" } });
  if (!proposal) throw new HttpError(404, "Proposal not found");
  await prisma.projectProposal.update({
    where: { id },
    data: {
      ...(body.coverLetter ? { coverLetter: body.coverLetter } : {}),
      ...(body.amount !== undefined ? { amount: body.amount.toFixed(2) } : {}),
      ...(body.deliveryDays ? { deliveryDays: body.deliveryDays } : {}),
      ...(body.portfolioNote !== undefined ? { portfolioNote: body.portfolioNote } : {}),
    },
  });
  res.json({ message: "Proposal updated" });
}));

router.post("/freelance/proposals/:id/withdraw", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const updated = await prisma.projectProposal.updateMany({
    where: { id, freelancerId: userId, status: "PENDING" },
    data: { status: "WITHDRAWN" },
  });
  if (updated.count !== 1) throw new HttpError(409, "Proposal cannot be withdrawn");
  res.json({ status: "WITHDRAWN" });
}));

router.post("/freelance/proposals/:id/reject", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const proposal = await prisma.projectProposal.findFirst({
    where: { id, status: "PENDING", project: { clientId: userId } },
  });
  if (!proposal) throw new HttpError(404, "Proposal not found");
  const rejected = await prisma.projectProposal.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "REJECTED" },
  });
  if (rejected.count !== 1) throw new HttpError(409, "Proposal cannot be rejected");
  res.json({ status: "REJECTED" });
}));

router.post("/freelance/proposals/:id/award", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const proposal = await prisma.projectProposal.findFirst({
    where: { id, status: "PENDING" },
    include: { project: true },
  });
  if (!proposal || proposal.project.clientId !== userId) throw new HttpError(404, "Proposal not found");
  assertTransition(PROJECT_TRANSITIONS, proposal.project.status, "IN_PROGRESS");
  const split = splitSarAmount(money(proposal.amount));
  await prisma.$transaction(async (tx) => {
    const awarded = await tx.freelanceProject.updateMany({
      where: {
        id: proposal.projectId,
        clientId: userId,
        awardedProposalId: null,
        status: { in: ["PUBLISHED", "RECEIVING_PROPOSALS"] },
      },
      data: {
        status: "IN_PROGRESS",
        awardedProposalId: proposal.id,
        freelancerId: proposal.freelancerId,
      },
    });
    if (awarded.count !== 1) throw new HttpError(409, "Project was already awarded");
    await tx.projectProposal.update({ where: { id: proposal.id }, data: { status: "ACCEPTED" } });
    await tx.projectProposal.updateMany({
      where: { projectId: proposal.projectId, id: { not: proposal.id }, status: "PENDING" },
      data: { status: "REJECTED" },
    });
    await tx.projectMilestone.create({
      data: {
        projectId: proposal.projectId,
        title: "Project delivery",
        amount: split.amount,
        status: "PENDING",
      },
    });
  });
  await ensureConversation({
    buyerId: userId,
    sellerId: proposal.freelancerId,
    projectId: proposal.projectId,
  });
  await createNotification({
    userId: proposal.freelancerId,
    title: "Project awarded",
    message: "You were awarded a freelance project.",
    type: "SUCCESS",
    channel: "offersChannel",
    href: `/freelance/projects/${proposal.projectId}`,
    dedupeKey: `freelance-award:${proposal.projectId}`,
  });
  res.json({ status: "IN_PROGRESS", escrow: false, settlement: "platform_collected" });
}));

router.post("/freelance/projects/:id/milestones/:milestoneId/checkout", authMiddleware, authRateLimit, validate({
  params: z.object({ id: z.coerce.number().int().positive(), milestoneId: z.coerce.number().int().positive() }),
  body: checkoutSchema,
}), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const params = req.input?.params as { id: number; milestoneId: number };
  const body = req.input?.body as z.infer<typeof checkoutSchema>;
  const milestone = await prisma.projectMilestone.findFirst({
    where: { id: params.milestoneId, projectId: params.id, project: { clientId: userId } },
    include: { project: true },
  });
  if (!milestone) throw new HttpError(404, "Milestone not found");
  if (milestone.status !== "PENDING") throw new HttpError(409, "Milestone is not awaiting payment");
  const split = splitSarAmount(money(milestone.amount));
  const result = await startCheckout({
    userId,
    amount: split.amount,
    commission: split.commission,
    sellerAmount: split.sellerAmount,
    purpose: "PROJECT_MILESTONE",
    milestoneId: milestone.id,
    paymentMethod: body.paymentMethod,
    locale: body.locale,
    successPath: "/freelance/payment/result",
    backPath: `/freelance/projects/${params.id}`,
    description: milestone.project.title,
  });
  res.status(202).json(result);
}));

router.post("/freelance/projects/:id/deliver", authMiddleware, validate({ params: idParams, body: deliverySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof deliverySchema>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, freelancerId: userId, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  assertTransition(PROJECT_TRANSITIONS, project.status, "DELIVERED");
  const funded = await prisma.projectMilestone.findFirst({ where: { projectId: id, status: "FUNDED" } });
  if (!funded) throw new HttpError(409, "Project payment must be verified before delivery");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.freelanceProject.updateMany({
      where: { id, freelancerId: userId, status: "IN_PROGRESS" },
      data: { status: "DELIVERED" },
    });
    if (moved.count !== 1) throw new HttpError(409, "Project could not be delivered");
    await tx.projectDelivery.create({ data: { projectId: id, freelancerId: userId, message: body.message } });
    await tx.projectMilestone.updateMany({ where: { projectId: id, status: "FUNDED" }, data: { status: "DELIVERED" } });
  });
  await createNotification({
    userId: project.clientId,
    title: "Project delivered",
    message: "The freelancer delivered the project.",
    type: "SUCCESS",
    channel: "offersChannel",
    href: `/freelance/projects/${id}`,
  });
  res.json({ status: "DELIVERED" });
}));

router.post("/freelance/projects/:id/accept", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  assertTransition(PROJECT_TRANSITIONS, project.status, "COMPLETED");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.freelanceProject.updateMany({ where: { id, status: "DELIVERED" }, data: { status: "COMPLETED" } });
    if (moved.count !== 1) throw new HttpError(409, "Project could not be completed");
    await tx.projectMilestone.updateMany({ where: { projectId: id, status: "DELIVERED" }, data: { status: "APPROVED" } });
    if (project.freelancerId) {
      await tx.freelancerProfile.updateMany({
        where: { userId: project.freelancerId },
        data: { completedProjects: { increment: 1 } },
      });
    }
  });
  res.json({ status: "COMPLETED" });
}));

router.post("/freelance/projects/:id/revision", authMiddleware, validate({ params: idParams, body: deliverySchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof deliverySchema>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId } });
  if (!project) throw new HttpError(404, "Project not found");
  assertTransition(PROJECT_TRANSITIONS, project.status, "IN_PROGRESS");
  await prisma.$transaction(async (tx) => {
    const moved = await tx.freelanceProject.updateMany({
      where: { id, clientId: userId, status: "DELIVERED" },
      data: { status: "IN_PROGRESS" },
    });
    if (moved.count !== 1) throw new HttpError(409, "Revision could not be requested");
    await tx.projectRevision.create({ data: { projectId: id, clientId: userId, message: body.message } });
    await tx.projectMilestone.updateMany({ where: { projectId: id, status: "DELIVERED" }, data: { status: "FUNDED" } });
  });
  res.json({ status: "IN_PROGRESS" });
}));

router.post("/freelance/projects/:id/cancel", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, isDeleted: false } });
  if (!project) throw new HttpError(404, "Project not found");
  assertTransition(PROJECT_TRANSITIONS, project.status, "CANCELLED");
  const funded = await prisma.projectMilestone.findFirst({
    where: { projectId: id, status: { in: ["FUNDED", "DELIVERED", "APPROVED"] } },
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    const cancelled = await tx.freelanceProject.updateMany({
      where: { id, clientId: userId, status: project.status },
      data: { status: "CANCELLED" },
    });
    if (cancelled.count !== 1) throw new HttpError(409, "Project could not be cancelled");
    if (funded) {
      await tx.freelancePayment.updateMany({
        where: { milestone: { projectId: id }, status: "COMPLETED" },
        data: { status: "REFUND_REQUESTED" },
      });
    }
    await tx.projectMilestone.updateMany({
      where: { projectId: id, status: { in: ["PENDING", "FUNDED", "DELIVERED"] } },
      data: { status: "CANCELLED" },
    });
  });
  res.json({
    status: "CANCELLED",
    refund: funded ? "requested" : "not_required",
    message: funded
      ? "Cancellation recorded. A provider refund is requested and is not completed until the payment provider confirms it."
      : "Project cancelled.",
  });
}));

router.post("/freelance/projects/:id/review", authMiddleware, validate({ params: idParams, body: reviewSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const body = req.input?.body as z.infer<typeof reviewSchema>;
  const project = await prisma.freelanceProject.findFirst({ where: { id, clientId: userId, status: "COMPLETED" } });
  if (!project || !project.freelancerId) throw new HttpError(404, "Project not found");
  const existing = await prisma.freelanceReview.findUnique({ where: { projectId: id } });
  if (existing) throw new HttpError(409, "This project already has a review");
  await prisma.freelanceReview.create({
    data: {
      reviewerId: userId,
      revieweeId: project.freelancerId,
      projectId: id,
      rating: body.rating,
      text: body.text,
    },
  });
  await refreshRating(project.freelancerId);
  res.status(201).json({ message: "Review saved" });
}));

router.post("/freelance/projects/:id/deliveries/files", authMiddleware, uploadRateLimit, validate({ params: idParams }), projectDeliveryUpload.array("images", 4), verifyUploadedImages, asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  const project = await prisma.freelanceProject.findFirst({
    where: { id, freelancerId: userId, status: "DELIVERED", isDeleted: false },
  });
  if (!project) {
    await cleanupUploadedFiles(req);
    throw new HttpError(404, "Project not found");
  }
  const latest = await prisma.projectDelivery.findFirst({ where: { projectId: id }, orderBy: { createdAt: "desc" } });
  if (!latest || files.length === 0) {
    await cleanupUploadedFiles(req);
    throw new HttpError(400, "Deliver the project before attaching files");
  }
  await prisma.projectDelivery.update({ where: { id: latest.id }, data: { fileUrl: files[0]?.filename ?? "" } });
  res.status(201).json({ message: "Delivery file stored" });
}));

router.get("/freelance/projects/:id/files/:filename", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const id = Number(req.params.id);
  const filename = String(req.params.filename ?? "");
  if (!Number.isSafeInteger(id) || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(filename)) throw new HttpError(400, "Invalid file");
  const project = await prisma.freelanceProject.findFirst({
    where: { id, OR: [{ clientId: userId }, { freelancerId: userId }] },
  });
  if (!project) throw new HttpError(404, "Project not found");
  const stored = await prisma.projectDelivery.findFirst({ where: { projectId: id, fileUrl: filename }, select: { id: true } });
  if (!stored) throw new HttpError(404, "File not found");
  const filePath = resolveInsidePrivate("freelance", "projects", String(id), filename);
  if (!filePath) throw new HttpError(400, "Invalid file");
  await fs.access(filePath);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.sendFile(path.resolve(filePath));
}));

const profileSchema = z.object({
  title: z.string().trim().max(120).default(""),
  bio: z.string().trim().max(2000).default(""),
  availability: z.enum(["AVAILABLE", "BUSY", "UNAVAILABLE"]).default("AVAILABLE"),
  isPublic: z.boolean().default(true),
  skills: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
});

router.get("/freelance/profile/me", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const profile = await ensureProfile(userId);
  const full = await prisma.freelancerProfile.findUnique({
    where: { id: profile.id },
    include: { skills: true, portfolio: { orderBy: { createdAt: "desc" } }, experience: true },
  });
  const limits = await getFreelanceLimits(userId);
  res.json({ profile: full, limits });
}));

router.put("/freelance/profile/me", authMiddleware, validate({ body: profileSchema }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as z.infer<typeof profileSchema>;
  const profile = await ensureProfile(userId);
  await prisma.$transaction([
    prisma.freelancerProfile.update({
      where: { id: profile.id },
      data: { title: body.title, bio: body.bio, availability: body.availability, isPublic: body.isPublic },
    }),
    prisma.freelancerSkill.deleteMany({ where: { profileId: profile.id } }),
  ]);
  if (body.skills.length) {
    await prisma.freelancerSkill.createMany({
      data: body.skills.map((name) => ({ profileId: profile.id, name })),
      skipDuplicates: true,
    });
  }
  res.json({ message: "Profile saved" });
}));

router.post("/freelance/profile/me/experience", authMiddleware, validate({
  body: z.object({
    title: z.string().trim().min(2).max(120),
    company: z.string().trim().max(120).default(""),
    description: z.string().trim().max(1000).default(""),
    startedYear: z.coerce.number().int().min(1970).max(2100).optional(),
    endedYear: z.coerce.number().int().min(1970).max(2100).optional(),
  }),
}), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const body = req.input?.body as { title: string; company: string; description: string; startedYear?: number; endedYear?: number };
  const profile = await ensureProfile(userId);
  const item = await prisma.freelancerExperience.create({
    data: {
      profileId: profile.id,
      title: body.title,
      company: body.company,
      description: body.description,
      ...(body.startedYear ? { startedYear: body.startedYear } : {}),
      ...(body.endedYear ? { endedYear: body.endedYear } : {}),
    },
  });
  res.status(201).json({ experience: item });
}));

router.post("/freelance/profile/me/portfolio", authMiddleware, uploadRateLimit, portfolioImageUpload.single("image"), verifyUploadedImages, asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const title = String(req.body?.title ?? "").trim();
  const description = String(req.body?.description ?? "").trim();
  const projectUrl = String(req.body?.projectUrl ?? "").trim();
  if (title.length < 2 || title.length > 120) {
    await cleanupUploadedFiles(req);
    throw new HttpError(400, "Portfolio title is required");
  }
  if (projectUrl && !/^https:\/\/[^\s]+$/i.test(projectUrl)) {
    await cleanupUploadedFiles(req);
    throw new HttpError(400, "Portfolio link must be an https URL");
  }
  const limits = await getFreelanceLimits(userId);
  const profile = await ensureProfile(userId);
  const count = await prisma.freelancerPortfolioItem.count({ where: { profileId: profile.id } });
  if (count >= limits.portfolioLimit) {
    await cleanupUploadedFiles(req);
    throw new HttpError(403, "Portfolio limit reached for the current plan");
  }
  const file = req.file;
  const imageUrl = file && req.username
    ? publicFileUrl(file, req.username, ["freelance", "portfolio"])
    : "";
  const item = await prisma.freelancerPortfolioItem.create({
    data: { profileId: profile.id, title, description: description.slice(0, 1000), imageUrl, projectUrl },
  });
  res.status(201).json({ item });
}));

router.delete("/freelance/profile/me/portfolio/:id", authMiddleware, validate({ params: idParams }), asyncHandler(async (req, res) => {
  const userId = await requireWriter(req.userId);
  const { id } = req.input?.params as z.infer<typeof idParams>;
  const profile = await ensureProfile(userId);
  const deleted = await prisma.freelancerPortfolioItem.deleteMany({ where: { id, profileId: profile.id } });
  if (deleted.count !== 1) throw new HttpError(404, "Portfolio item not found");
  res.json({ message: "Portfolio item removed" });
}));

router.get("/freelance/profiles/:username", optionalPublicAuth, validate({ params: z.object({ username: z.string().trim().min(2).max(40) }) }), asyncHandler(async (req, res) => {
  const { username } = req.input?.params as { username: string };
  const user = await prisma.users.findFirst({
    where: { username, isActive: true, deletedAt: null },
    select: {
      ...publicUserSelect,
      freelancerProfile: { include: { skills: true, portfolio: true, experience: true } },
      freelanceServices: {
        where: { status: "ACTIVE", isDeleted: false },
        take: 8,
        include: { images: { take: 1 }, category: true },
      },
    },
  });
  if (!user?.freelancerProfile?.isPublic && req.userId !== user?.id) throw new HttpError(404, "Profile not found");
  if (!user) throw new HttpError(404, "Profile not found");
  const reviews = await prisma.freelanceReview.findMany({
    where: { revieweeId: user.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    include: { reviewer: { select: publicUserSelect } },
  });
  res.json({
    profile: {
      user: presentUser({ ...user, freelancerProfile: user.freelancerProfile }),
      bio: user.freelancerProfile?.bio || user.bio,
      skills: user.freelancerProfile?.skills.map((skill) => skill.name) ?? [],
      portfolio: user.freelancerProfile?.portfolio ?? [],
      experience: user.freelancerProfile?.experience ?? [],
      completedProjects: user.freelancerProfile?.completedProjects ?? 0,
      services: user.freelanceServices.map((service) => ({
        id: service.id,
        title: service.title,
        price: money(service.price),
        imageUrl: service.images[0]?.url ?? null,
      })),
      reviews,
    },
  });
}));

router.get("/freelance/earnings", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const [orders, payments] = await Promise.all([
    prisma.serviceOrder.findMany({
      where: { sellerId: userId, status: "COMPLETED" },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.freelancePayment.findMany({
      where: {
        status: { in: ["COMPLETED", "REFUND_REQUESTED", "REFUNDED"] },
        OR: [
          { serviceOrder: { sellerId: userId } },
          { milestone: { project: { freelancerId: userId } } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);
  const earned = orders.reduce((sum, order) => sum + Number(order.sellerEarnings.toString()), 0);
  res.json({
    earned: earned.toFixed(2),
    currency: "SAR",
    settlement: "platform_collected",
    escrow: false,
    note: "Payments are collected by SellPoint through the configured gateway. Moyasar split payouts and escrow are not enabled, so earnings are recorded and not automatically transferred.",
    orders: orders.map((order) => ({
      id: order.id,
      title: order.title,
      sellerEarnings: money(order.sellerEarnings),
      commission: money(order.commission),
    })),
    payments: payments.map((payment) => ({
      id: payment.id,
      purpose: payment.purpose,
      status: payment.status,
      amount: money(payment.amount),
      sellerAmount: money(payment.sellerAmount),
      paidAt: payment.paidAt,
    })),
  });
}));

router.get("/freelance/dashboard", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const [services, buying, selling, projects, proposals, limits] = await Promise.all([
    prisma.freelanceService.count({ where: { userId, isDeleted: false } }),
    prisma.serviceOrder.count({ where: { buyerId: userId } }),
    prisma.serviceOrder.count({ where: { sellerId: userId } }),
    prisma.freelanceProject.count({ where: { clientId: userId, isDeleted: false } }),
    prisma.projectProposal.count({ where: { freelancerId: userId } }),
    getFreelanceLimits(userId),
  ]);
  res.json({ services, buying, selling, projects, proposals, limits });
}));

router.get("/freelance/reviews/mine", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const reviews = await prisma.freelanceReview.findMany({
    where: { OR: [{ reviewerId: userId }, { revieweeId: userId }] },
    orderBy: { createdAt: "desc" },
    include: {
      reviewer: { select: publicUserSelect },
      reviewee: { select: publicUserSelect },
    },
  });
  res.json({ reviews });
}));

router.get("/freelance/favorites", authMiddleware, asyncHandler(async (req, res) => {
  const userId = requireUser(req.userId);
  const [services, projects] = await Promise.all([
    prisma.serviceFavorite.findMany({
      where: { userId },
      include: { service: { include: { images: { take: 1 }, category: true, seller: { select: sellerSelect } } } },
    }),
    prisma.projectFavorite.findMany({
      where: { userId },
      include: { project: { include: { category: true } } },
    }),
  ]);
  res.json({
    services: services.map((item) => item.service),
    projects: projects.map((item) => item.project),
  });
}));

export default router;
