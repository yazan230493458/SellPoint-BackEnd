import { Prisma } from "../generator/prisma/client.js";
import { publicUserSelect } from "./sanitize.js";

export const requestOwnerSelect = publicUserSelect;

export const requestAttachmentSelect = {
  id: true,
  url: true,
  sortOrder: true,
  createdAt: true,
} satisfies Prisma.RequestAttachmentSelect;

type DecimalLike = { toString(): string };

type RequestRecord = {
  id: number;
  userId: number;
  title: string;
  description: string;
  requirements: string;
  category: string;
  selectedCountry: string;
  selectedRegion: string;
  selectedCity: string;
  budgetMin: DecimalLike;
  budgetMax: DecimalLike;
  currency: string;
  status: string;
  acceptedOfferId: number | null;
  views: number;
  createdAt: Date;
  updatedAt: Date;
  user?: {
    id: number;
    username: string | null;
    firstName: string;
    lastName: string;
    bio: string;
    avatarUrl: string | null;
    evaluation: number;
    createdAt: Date;
    role: string;
  };
  attachments?: Array<{
    id: number;
    url: string;
    sortOrder: number;
    createdAt: Date;
  }>;
  _count?: { offers: number };
};

export const presentRequest = (
  request: RequestRecord,
  viewerId?: number,
) => ({
  id: request.id,
  userId: request.userId,
  title: request.title,
  description: request.description,
  requirements: request.requirements,
  category: request.category,
  selectedCountry: request.selectedCountry,
  selectedRegion: request.selectedRegion,
  selectedCity: request.selectedCity,
  budgetMin: request.budgetMin.toString(),
  budgetMax: request.budgetMax.toString(),
  currency: request.currency,
  status: request.status,
  acceptedOfferId: request.acceptedOfferId,
  views: request.views,
  createdAt: request.createdAt,
  updatedAt: request.updatedAt,
  isOwner: viewerId === request.userId,
  owner: request.user
    ? {
        id: request.user.id,
        username: request.user.username,
        firstName: request.user.firstName,
        lastName: request.user.lastName,
        avatarUrl: request.user.avatarUrl,
        evaluation: request.user.evaluation,
      }
    : null,
  attachments: (request.attachments ?? []).map((attachment) => ({
    id: attachment.id,
    url: attachment.url,
    sortOrder: attachment.sortOrder,
    createdAt: attachment.createdAt,
  })),
  ...(viewerId === request.userId && request._count
    ? { offerCount: request._count.offers }
    : {}),
});

type OfferRecord = {
  id: number;
  requestId: number;
  sellerId: number;
  amount: DecimalLike;
  description: string;
  estimatedTime: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  seller?: {
    id: number;
    username: string | null;
    firstName: string;
    lastName: string;
    avatarUrl: string | null;
  };
  request?: {
    id: number;
    title: string;
    status: string;
    userId: number;
    currency: string;
  };
};

export const presentRequestOffer = (offer: OfferRecord) => ({
  id: offer.id,
  requestId: offer.requestId,
  sellerId: offer.sellerId,
  amount: offer.amount.toString(),
  description: offer.description,
  estimatedTime: offer.estimatedTime,
  status: offer.status,
  createdAt: offer.createdAt,
  updatedAt: offer.updatedAt,
  seller: offer.seller
    ? {
        id: offer.seller.id,
        username: offer.seller.username,
        firstName: offer.seller.firstName,
        lastName: offer.seller.lastName,
        avatarUrl: offer.seller.avatarUrl,
      }
    : null,
  request: offer.request
    ? {
        id: offer.request.id,
        title: offer.request.title,
        status: offer.request.status,
        userId: offer.request.userId,
        currency: offer.request.currency,
      }
    : null,
});

export const requireUser = (req: { userId?: number; username?: string }) => {
  if (!req.userId || !req.username) {
    throw Object.assign(new Error("Unauthorized"), { status: 401 });
  }
  return { userId: req.userId, username: req.username };
};
