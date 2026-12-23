-- Independent marketplace requests, request offers, and request attachments.
-- Does not alter advertisements, advertisement offers, or stores.

CREATE TYPE "MarketplaceRequestStatus" AS ENUM ('OPEN', 'CLOSED', 'FULFILLED', 'CANCELLED');

CREATE TYPE "RequestOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "marketplace_requests" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "requirements" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL,
    "selected_country" TEXT NOT NULL,
    "selected_region" TEXT NOT NULL DEFAULT '',
    "selected_city" TEXT NOT NULL,
    "budget_min" DECIMAL(12,2) NOT NULL,
    "budget_max" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'SAR',
    "status" "MarketplaceRequestStatus" NOT NULL DEFAULT 'OPEN',
    "accepted_offer_id" INTEGER,
    "views" INTEGER NOT NULL DEFAULT 0,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "request_offers" (
    "id" SERIAL NOT NULL,
    "request_id" INTEGER NOT NULL,
    "seller_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "estimated_time" VARCHAR(80) NOT NULL DEFAULT '',
    "status" "RequestOfferStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "request_offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "request_attachments" (
    "id" SERIAL NOT NULL,
    "request_id" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_attachments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "marketplace_requests_accepted_offer_id_key" ON "marketplace_requests"("accepted_offer_id");

CREATE INDEX "marketplace_requests_user_id_is_deleted_created_at_idx" ON "marketplace_requests"("user_id", "is_deleted", "created_at");

CREATE INDEX "marketplace_requests_status_is_deleted_created_at_idx" ON "marketplace_requests"("status", "is_deleted", "created_at");

CREATE INDEX "marketplace_requests_category_status_is_deleted_idx" ON "marketplace_requests"("category", "status", "is_deleted");

CREATE INDEX "marketplace_requests_selected_country_selected_city_status_is_deleted_idx" ON "marketplace_requests"("selected_country", "selected_city", "status", "is_deleted");

CREATE INDEX "marketplace_requests_budget_min_budget_max_idx" ON "marketplace_requests"("budget_min", "budget_max");

CREATE INDEX "request_offers_seller_id_status_created_at_idx" ON "request_offers"("seller_id", "status", "created_at");

CREATE INDEX "request_offers_request_id_status_created_at_idx" ON "request_offers"("request_id", "status", "created_at");

CREATE UNIQUE INDEX "request_offers_one_accepted_per_request" ON "request_offers"("request_id") WHERE "status" = 'ACCEPTED';

CREATE UNIQUE INDEX "request_offers_active_seller_per_request" ON "request_offers"("request_id", "seller_id") WHERE "status" IN ('PENDING', 'ACCEPTED');

CREATE INDEX "request_attachments_request_id_sort_order_idx" ON "request_attachments"("request_id", "sort_order");

ALTER TABLE "marketplace_requests" ADD CONSTRAINT "marketplace_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "request_offers" ADD CONSTRAINT "request_offers_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "marketplace_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "request_offers" ADD CONSTRAINT "request_offers_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "marketplace_requests" ADD CONSTRAINT "marketplace_requests_accepted_offer_id_fkey" FOREIGN KEY ("accepted_offer_id") REFERENCES "request_offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "request_attachments" ADD CONSTRAINT "request_attachments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "marketplace_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
