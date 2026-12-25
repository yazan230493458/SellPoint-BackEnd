import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../generator/prisma/client.js";
import prisma from "../../lib/prisma.js";
import categoryOptions from "../../data/categoryOptions.js";
import { asyncHandler } from "../../lib/http.js";
import { activeSubscriptionWhere, expireEntitlements } from "../../lib/premium.js";
import { isAdBoostActive } from "../../lib/entitlements.js";
import { validate } from "../middleware/validate.middleware.js";
import { searchRateLimit } from "../middleware/rate-limit.middleware.js";

const router = Router();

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

const searchSchema = z.object({
  q: optionalText,
  category: optionalText,
  subcategory: optionalText,
  country: optionalText,
  region: optionalText,
  city: optionalText,
  minPrice: optionalNumber,
  maxPrice: optionalNumber,
  sort: z
    .enum(["newest", "oldest", "price_asc", "price_desc", "views"])
    .default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

type SearchQuery = z.infer<typeof searchSchema>;

type PublicAd = {
  id: number;
  createdAt: Date;
  featuredActive: boolean;
  boostedActive: boolean;
  price: string;
  [key: string]: unknown;
};

type PublicStore = {
  id: number;
  userId: number;
  username: string;
  storeName: string;
  selectedCountry: string;
  selectedCity: string;
  description: string;
  categories: string[];
  image: string | null;
  createdAt: Date;
};

type CombinedResult =
  | { kind: "ad"; createdAt: Date; ad: PublicAd }
  | { kind: "store"; createdAt: Date; store: PublicStore };

const categoryNames = async (
  category?: string,
  subcategory?: string,
) => {
  const names = new Set<string>();

  if (subcategory) names.add(subcategory);

  if (category) {
    names.add(category);

    for (const group of categoryOptions) {
      if (group.value === category) {
        group.items.forEach((item) => names.add(item));
      }
    }

    const record = await prisma.category.findFirst({
      where: {
        OR: [{ name: category }, { slug: category }],
      },
      include: {
        children: {
          select: { name: true, slug: true },
        },
      },
    });

    if (record) {
      names.add(record.name);
      names.add(record.slug);

      record.children.forEach((child) => {
        names.add(child.name);
        names.add(child.slug);
      });
    }
  }

  return [...names];
};

const searchWords = (query?: string) =>
  (query ?? "")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 8);

const paginate = <T>(items: T[], page: number, limit: number) => {
  const start = (page - 1) * limit;
  return items.slice(start, start + limit);
};

const loadMatchingAds = async (query: SearchQuery): Promise<PublicAd[]> => {
  await expireEntitlements();

  const names = await categoryNames(query.category, query.subcategory);
  const words = searchWords(query.q);
  const now = new Date();

  const where: Prisma.AdsWhereInput = {
    isActive: true,
    isDeleted: false,
    images: { isEmpty: false },
    users: {
      isActive: true,
      deletedAt: null,
    },
    ...(query.country ? { selectedCountry: query.country } : {}),
    ...(query.city ? { selectedCity: query.city } : {}),
    ...(query.region
      ? {
          OR: [
            { selectedRegion: query.region },
            { selectedCountry: query.region },
          ],
        }
      : {}),
    ...(names.length > 0 ? { category: { in: names } } : {}),
    ...(query.minPrice !== undefined || query.maxPrice !== undefined
      ? {
          price: {
            ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
            ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
          },
        }
      : {}),
    ...(words.length > 0
      ? {
          AND: words.map((word) => ({
            OR: [
              {
                adName: {
                  contains: word,
                  mode: "insensitive" as const,
                },
              },
              {
                description: {
                  contains: word,
                  mode: "insensitive" as const,
                },
              },
              {
                category: {
                  contains: word,
                  mode: "insensitive" as const,
                },
              },
            ],
          })),
        }
      : {}),
  };

  const ads = await prisma.ads.findMany({
    where,
    include: {
      users: {
        select: {
          subscriptions: {
            where: activeSubscriptionWhere(now),
            include: {
              plan: true,
            },
            orderBy: {
              endsAt: "desc",
            },
            take: 1,
          },
        },
      },
    },
  });

  ads.sort((a, b) => {
    const aPlan = a.users.subscriptions[0]?.plan;
    const bPlan = b.users.subscriptions[0]?.plan;
    const aBoosted = isAdBoostActive(a);
    const bBoosted = isAdBoostActive(b);

    const boostedDifference = Number(bBoosted) - Number(aBoosted);
    if (boostedDifference !== 0) {
      return boostedDifference;
    }

    const featuredDifference =
      Number(Boolean(bPlan?.featuredPlacement)) -
      Number(Boolean(aPlan?.featuredPlacement));

    if (featuredDifference !== 0) {
      return featuredDifference;
    }

    const boostDifference =
      (bBoosted ? b.boostPercent : 0) + (bPlan?.visibilityBoost ?? 0) -
      ((aBoosted ? a.boostPercent : 0) + (aPlan?.visibilityBoost ?? 0));

    if (boostDifference !== 0) {
      return boostDifference;
    }

    switch (query.sort) {
      case "oldest":
        return a.createdAt.getTime() - b.createdAt.getTime();

      case "price_asc":
        return Number(a.price) - Number(b.price);

      case "price_desc":
        return Number(b.price) - Number(a.price);

      case "views":
        return b.views - a.views;

      case "newest":
      default:
        return b.createdAt.getTime() - a.createdAt.getTime();
    }
  });

  return ads.map((ad) => {
    const { mobileNumber: _mobileNumber, users, price, ...publicAd } = ad;
    return {
      ...publicAd,
      price: price.toString(),
      featuredActive:
        Boolean(users.subscriptions[0]?.plan.featuredPlacement) || isAdBoostActive(ad),
      boostedActive: isAdBoostActive(ad),
    };
  });
};

const storeMatchesWords = (
  store: {
    storeName: string;
    description: string;
    username: string;
    selectedCity: string;
    selectedCountry: string;
    categories: string[];
  },
  words: string[],
) => {
  if (words.length === 0) return true;

  const haystacks = [
    store.storeName,
    store.description,
    store.username,
    store.selectedCity,
    store.selectedCountry,
    ...store.categories,
  ].map((value) => value.toLocaleLowerCase());

  return words.every((word) => {
    const needle = word.toLocaleLowerCase();
    return haystacks.some((value) => value.includes(needle));
  });
};

const loadMatchingStores = async (query: SearchQuery): Promise<PublicStore[]> => {
  const names = await categoryNames(query.category, query.subcategory);
  const words = searchWords(query.q);

  const where: Prisma.StoreWhereInput = {
    isActive: true,
    isDeleted: false,
    user: {
      isActive: true,
      deletedAt: null,
    },
    ...(query.country ? { selectedCountry: query.country } : {}),
    ...(query.city ? { selectedCity: query.city } : {}),
    ...(names.length > 0 ? { categories: { hasSome: names } } : {}),
  };

  const stores = await prisma.store.findMany({
    where,
    select: {
      id: true,
      userId: true,
      username: true,
      storeName: true,
      selectedCountry: true,
      selectedCity: true,
      description: true,
      categories: true,
      image: true,
      createdAt: true,
    },
  });

  const matched = stores.filter((store) => storeMatchesWords(store, words));

  matched.sort((a, b) => {
    if (query.sort === "oldest") {
      return a.createdAt.getTime() - b.createdAt.getTime();
    }
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  return matched;
};

const combineResults = (
  ads: PublicAd[],
  stores: PublicStore[],
  sort: SearchQuery["sort"],
): CombinedResult[] => {
  const adResults: CombinedResult[] = ads.map((ad) => ({
    kind: "ad",
    createdAt: ad.createdAt,
    ad,
  }));
  const storeResults: CombinedResult[] = stores.map((store) => ({
    kind: "store",
    createdAt: store.createdAt,
    store,
  }));

  if (sort === "price_asc" || sort === "price_desc" || sort === "views") {
    return [...adResults, ...storeResults];
  }

  const combined = [...adResults, ...storeResults];
  combined.sort((a, b) => {
    if (sort === "oldest") {
      return a.createdAt.getTime() - b.createdAt.getTime();
    }
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
  return combined;
};

router.get(
  "/search/ads",
  searchRateLimit,
  validate({ query: searchSchema }),
  asyncHandler(async (req, res) => {
    const query = req.input?.query as SearchQuery;
    const ads = await loadMatchingAds(query);
    const total = ads.length;

    res.status(200).json({
      ads: paginate(ads, query.page, query.limit),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    });
  }),
);

router.get(
  "/search/stores",
  searchRateLimit,
  validate({ query: searchSchema }),
  asyncHandler(async (req, res) => {
    const query = req.input?.query as SearchQuery;
    const stores = await loadMatchingStores(query);
    const total = stores.length;

    res.status(200).json({
      stores: paginate(stores, query.page, query.limit),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    });
  }),
);

router.get(
  "/search",
  searchRateLimit,
  validate({ query: searchSchema }),
  asyncHandler(async (req, res) => {
    const query = req.input?.query as SearchQuery;
    const [ads, stores] = await Promise.all([
      loadMatchingAds(query),
      loadMatchingStores(query),
    ]);
    const results = combineResults(ads, stores, query.sort);
    const total = results.length;

    res.status(200).json({
      results: paginate(results, query.page, query.limit),
      total,
      adsTotal: ads.length,
      storesTotal: stores.length,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    });
  }),
);

export default router;
