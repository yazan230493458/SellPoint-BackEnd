import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../generator/prisma/client.js";
import prisma from "../../lib/prisma.js";
import { asyncHandler, HttpError } from "../../lib/http.js";
import authMiddleware, { optionalAuth, optionalPublicAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { getUserEntitlements, requireBusinessFeature } from "../../lib/entitlements.js";
import { findStoreByIdentifier } from "../../lib/stores.js";
import { validateStoreSections } from "../../lib/store-header-buttons.js";
import { assertCurrentAccountConsent } from "../../lib/legal.js";
import countriesData from "../../data/locationData.js";
import categoryOptions from "../../data/categoryOptions.js";
import { isValidPhoneNumber } from "libphonenumber-js";

const router = Router();

const storeSchema = z.object({
  storeName: z.string().trim().min(2).max(100),
  mobileNumber: z.string().trim().refine((value) => isValidPhoneNumber(value) || /^\+?[0-9]{8,15}$/.test(value), {
    message: "Invalid mobile number",
  }),
  selectedCountry: z.string().trim().min(1).max(80),
  selectedCity: z.string().trim().min(1).max(80),
  description: z.string().trim().min(10).max(2000),
  categories: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  websiteUrl: z.string().trim().max(300).optional().nullable(),
  supportEmail: z.string().trim().max(120).optional().nullable(),
  image: z.string().max(900_000).optional().nullable(),
  mainImageIndex: z.number().int().min(0).optional().nullable(),
  preferredContactMethod: z.string().trim().max(80).optional().nullable(),
  paymentMethods: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  acceptTerms: z.literal(true),
  sections: z.array(z.unknown()).max(40).optional(),
});

const storePatchSchema = storeSchema.partial().extend({
  acceptTerms: z.boolean().optional(),
  isActive: z.boolean().optional(),
  paymentMethods: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});

const countryNames = Object.keys(countriesData);

const assertStoreLocation = (country: string, city: string) => {
  if (!countryNames.includes(country)) {
    throw new HttpError(400, "Invalid country");
  }
  const record = countriesData[country as keyof typeof countriesData];
  if (!(record.cities as readonly string[]).includes(city)) {
    throw new HttpError(400, "Invalid city");
  }
};

const assertStoreCategories = async (categories: string[]) => {
  for (const category of categories) {
    const staticMatch = categoryOptions.some(
      (option) => option.value === category || option.items.includes(category),
    );
    if (staticMatch) continue;
    const dbCategory = await prisma.category.findFirst({
      where: { isActive: true, OR: [{ name: category }, { slug: category }] },
      select: { id: true },
    });
    if (!dbCategory) throw new HttpError(400, "Invalid category");
  }
};

const assertStoreImage = (image?: string | null) => {
  if (!image) return;
  const value = image.trim();
  if (!value) return;
  const dataImage = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(value);
  const uploadPath = value.startsWith("/uploads/") && !value.includes("..") && !value.includes("\\");
  if (!dataImage && !uploadPath) {
    throw new HttpError(400, "Invalid store image");
  }
};

const sectionsSchema = z.object({
  sections: z.array(z.unknown()).max(40),
});

const presentStore = (store: {
  id: number;
  userId: number;
  username: string;
  storeName: string;
  mobileNumber: string;
  selectedCountry: string;
  selectedCity: string;
  description: string;
  categories: string[];
  websiteUrl: string | null;
  supportEmail: string | null;
  image: string | null;
  mainImageIndex: number | null;
  preferredContactMethod: string | null;
  paymentMethods: string[];
  acceptTerms: boolean;
  sections: unknown;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: store.id,
  userId: store.userId,
  username: store.username,
  storeName: store.storeName,
  mobileNumber: store.mobileNumber,
  selectedCountry: store.selectedCountry,
  selectedCity: store.selectedCity,
  description: store.description,
  categories: store.categories,
  websiteUrl: store.websiteUrl,
  supportEmail: store.supportEmail,
  image: store.image,
  mainImageIndex: store.mainImageIndex,
  preferredContactMethod: store.preferredContactMethod,
  paymentMethods: store.paymentMethods,
  acceptTerms: store.acceptTerms,
  sections: Array.isArray(store.sections) ? store.sections : [],
  isActive: store.isActive,
  createdAt: store.createdAt,
  updatedAt: store.updatedAt,
});

const requireUser = (req: { userId?: number; username?: string }) => {
  if (!req.userId || !req.username) throw new HttpError(401, "Unauthorized");
  return { userId: req.userId, username: req.username };
};

router.get("/stores/mine", authMiddleware, asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const stores = await prisma.store.findMany({
    where: { userId: actor.userId, isDeleted: false },
    orderBy: { createdAt: "desc" },
  });
  res.status(200).json({ stores: stores.map(presentStore) });
}));

router.get("/stores/:id", optionalPublicAuth, asyncHandler(async (req, res) => {
  const store = await findStoreByIdentifier(String(req.params.id ?? ""), {
    ...(req.userId ? { includeInactiveForUserId: req.userId } : {}),
  });
  if (!store) throw new HttpError(404, "Store not found");
  const entitlements = await getUserEntitlements(store.userId);
  res.status(200).json({
    store: {
      ...presentStore(store),
      inventoryEnabled: entitlements.inventory,
      ordersEnabled: entitlements.orders,
    },
  });
}));

router.post("/stores", authMiddleware, validate({ body: storeSchema }), asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  await assertCurrentAccountConsent(actor.userId);
  const body = req.input?.body as z.infer<typeof storeSchema>;
  const existing = await prisma.store.findFirst({
    where: { userId: actor.userId, isDeleted: false },
    select: { id: true },
  });
  if (existing) throw new HttpError(409, "You already have a store.");
  assertStoreLocation(body.selectedCountry, body.selectedCity);
  await assertStoreCategories(body.categories);
  assertStoreImage(body.image);
  const sectionError = body.sections
    ? validateStoreSections(body.sections)
    : null;
  if (sectionError) throw new HttpError(400, sectionError);
  const store = await prisma.store.create({
    data: {
      userId: actor.userId,
      username: actor.username,
      storeName: body.storeName,
      mobileNumber: body.mobileNumber,
      selectedCountry: body.selectedCountry,
      selectedCity: body.selectedCity,
      description: body.description,
      categories: body.categories,
      websiteUrl: body.websiteUrl || null,
      supportEmail: body.supportEmail || null,
      image: body.image || null,
      mainImageIndex: body.mainImageIndex ?? 0,
      preferredContactMethod: body.preferredContactMethod || null,
      paymentMethods: body.paymentMethods ?? [],
      acceptTerms: true,
      sections: (body.sections ?? []) as Prisma.InputJsonValue,
    },
  });
  res.status(201).json({ message: "Store created successfully", store: presentStore(store) });
}));

router.patch("/stores/:id", authMiddleware, validate({ body: storePatchSchema }), asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  await assertCurrentAccountConsent(actor.userId);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid store ID");
  const body = req.input?.body as z.infer<typeof storePatchSchema>;
  const existing = await prisma.store.findFirst({
    where: { id, userId: actor.userId, isDeleted: false },
  });
  if (!existing) throw new HttpError(404, "Store not found");
  if (body.selectedCountry !== undefined || body.selectedCity !== undefined) {
    assertStoreLocation(body.selectedCountry ?? existing.selectedCountry, body.selectedCity ?? existing.selectedCity);
  }
  if (body.categories !== undefined) await assertStoreCategories(body.categories);
  if (body.image !== undefined) assertStoreImage(body.image);
  if (body.sections !== undefined) {
    const sectionError = validateStoreSections(body.sections);
    if (sectionError) throw new HttpError(400, sectionError);
  }
  const store = await prisma.store.update({
    where: { id },
    data: {
      ...(body.storeName !== undefined ? { storeName: body.storeName } : {}),
      ...(body.mobileNumber !== undefined ? { mobileNumber: body.mobileNumber } : {}),
      ...(body.selectedCountry !== undefined ? { selectedCountry: body.selectedCountry } : {}),
      ...(body.selectedCity !== undefined ? { selectedCity: body.selectedCity } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.categories !== undefined ? { categories: body.categories } : {}),
      ...(body.websiteUrl !== undefined ? { websiteUrl: body.websiteUrl || null } : {}),
      ...(body.supportEmail !== undefined ? { supportEmail: body.supportEmail || null } : {}),
      ...(body.image !== undefined ? { image: body.image || null } : {}),
      ...(body.mainImageIndex !== undefined ? { mainImageIndex: body.mainImageIndex } : {}),
      ...(body.preferredContactMethod !== undefined
        ? { preferredContactMethod: body.preferredContactMethod || null }
        : {}),
      ...(body.paymentMethods !== undefined ? { paymentMethods: body.paymentMethods } : {}),
      ...(body.sections !== undefined ? { sections: body.sections as Prisma.InputJsonValue } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
    },
  });
  res.status(200).json({ message: "Store updated successfully", store: presentStore(store) });
}));

router.patch("/stores/:id/sections", authMiddleware, validate({ body: sectionsSchema }), asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid store ID");
  const body = req.input?.body as z.infer<typeof sectionsSchema>;
  const existing = await prisma.store.findFirst({
    where: { id, userId: actor.userId, isDeleted: false },
  });
  if (!existing) throw new HttpError(404, "Store not found");
  const sectionError = validateStoreSections(body.sections);
  if (sectionError) throw new HttpError(400, sectionError);
  const store = await prisma.store.update({
    where: { id },
    data: { sections: body.sections as Prisma.InputJsonValue },
  });
  res.status(200).json({ store: presentStore(store) });
}));

router.delete("/stores/:id", authMiddleware, asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid store ID");
  const existing = await prisma.store.findFirst({
    where: { id, userId: actor.userId, isDeleted: false },
  });
  if (!existing) throw new HttpError(404, "Store not found");
  await prisma.store.update({
    where: { id },
    data: { isDeleted: true, isActive: false },
  });
  res.status(200).json({ message: "Store deleted successfully" });
}));

const productImageSchema = z.string().max(900_000).refine((value) => {
  if (!value) return true;
  if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) return true;
  return value.startsWith("/uploads/") && !value.includes("..") && !value.includes("\\");
}, { message: "Invalid product image" });

const productSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional(),
  price: z.coerce.number().finite().min(0).max(1000000000),
  imageUrl: productImageSchema.optional(),
  quantity: z.number().int().min(0).max(1000000).optional(),
});

const productPatchSchema = productSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const presentProduct = (product: {
  id: number;
  storeId: number;
  title: string;
  description: string;
  price: { toString(): string };
  imageUrl: string;
  quantity: number;
  views: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: product.id,
  storeId: product.storeId,
  title: product.title,
  description: product.description,
  price: product.price.toString(),
  imageUrl: product.imageUrl,
  quantity: product.quantity,
  views: product.views,
  isActive: product.isActive,
  createdAt: product.createdAt,
  updatedAt: product.updatedAt,
});

router.get("/stores/:id/products", optionalPublicAuth, asyncHandler(async (req, res) => {
  const store = await findStoreByIdentifier(String(req.params.id ?? ""), {
    ...(req.userId ? { includeInactiveForUserId: req.userId } : {}),
  });
  if (!store) throw new HttpError(404, "Store not found");
  const products = await prisma.storeProduct.findMany({
    where: {
      storeId: store.id,
      isDeleted: false,
      ...(req.userId === store.userId ? {} : { isActive: true }),
    },
    orderBy: { createdAt: "desc" },
  });
  res.status(200).json({ products: products.map(presentProduct) });
}));

router.post("/stores/:id/products", authMiddleware, validate({ body: productSchema }), asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid store ID");
  const body = req.input?.body as z.infer<typeof productSchema>;
  const store = await prisma.store.findFirst({
    where: { id, userId: actor.userId, isDeleted: false },
  });
  if (!store) throw new HttpError(404, "Store not found");
  if (body.quantity !== undefined) {
    await requireBusinessFeature(actor.userId, "inventory");
  }
  const product = await prisma.storeProduct.create({
    data: {
      storeId: id,
      title: body.title,
      description: body.description ?? "",
      price: body.price,
      imageUrl: body.imageUrl ?? "",
      quantity: body.quantity ?? 0,
    },
  });
  res.status(201).json({ product: presentProduct(product) });
}));

router.patch("/products/:id", authMiddleware, validate({ body: productPatchSchema }), asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid product ID");
  const body = req.input?.body as z.infer<typeof productPatchSchema>;
  const product = await prisma.storeProduct.findFirst({
    where: { id, isDeleted: false, store: { userId: actor.userId, isDeleted: false } },
  });
  if (!product) throw new HttpError(404, "Product not found");
  if (body.quantity !== undefined) {
    await requireBusinessFeature(actor.userId, "inventory");
  }
  const updated = await prisma.storeProduct.update({
    where: { id },
    data: {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.price !== undefined ? { price: body.price } : {}),
      ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
      ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
    },
  });
  res.status(200).json({ product: presentProduct(updated) });
}));

router.delete("/products/:id", authMiddleware, asyncHandler(async (req, res) => {
  const actor = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid product ID");
  const product = await prisma.storeProduct.findFirst({
    where: { id, isDeleted: false, store: { userId: actor.userId, isDeleted: false } },
  });
  if (!product) throw new HttpError(404, "Product not found");
  await prisma.storeProduct.update({
    where: { id },
    data: { isDeleted: true, isActive: false },
  });
  res.status(200).json({ message: "Product deleted successfully" });
}));

router.post("/products/:id/view", optionalAuth, asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid product ID");
  const product = await prisma.storeProduct.findFirst({
    where: { id, isDeleted: false, isActive: true, store: { isDeleted: false, isActive: true } },
    include: { store: { select: { userId: true } } },
  });
  if (!product) throw new HttpError(404, "Product not found");
  if (req.userId === product.store.userId) {
    res.status(200).json({ counted: false, views: product.views });
    return;
  }
  const updated = await prisma.storeProduct.update({
    where: { id },
    data: { views: { increment: 1 } },
  });
  res.status(200).json({ counted: true, views: updated.views });
}));

export default router;
