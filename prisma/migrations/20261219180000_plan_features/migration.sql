-- Persist advertised subscription-plan capabilities.
-- Does not delete or rewrite existing users, ads, stores, or subscriptions.

ALTER TABLE "stores"
  ALTER COLUMN "preferred_contact_method" TYPE TEXT
  USING "preferred_contact_method"::text;

ALTER TABLE "ads"
  ADD COLUMN IF NOT EXISTS "boosted_until" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "boost_percent" INTEGER NOT NULL DEFAULT 0;

CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');
CREATE TYPE "StoreOrderStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FULFILLED', 'CANCELLED');

CREATE TABLE "offers" (
  "id" SERIAL NOT NULL,
  "ad_id" INTEGER NOT NULL,
  "buyer_id" INTEGER NOT NULL,
  "seller_id" INTEGER NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "message" TEXT NOT NULL DEFAULT '',
  "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ad_boosts" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "ad_id" INTEGER NOT NULL,
  "boost_percent" INTEGER NOT NULL DEFAULT 100,
  "starts_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ends_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ad_boosts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "store_products" (
  "id" SERIAL NOT NULL,
  "store_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "price" DECIMAL(12,2) NOT NULL,
  "image_url" TEXT NOT NULL DEFAULT '',
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "views" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_deleted" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "store_products_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "store_orders" (
  "id" SERIAL NOT NULL,
  "store_id" INTEGER NOT NULL,
  "buyer_id" INTEGER NOT NULL,
  "status" "StoreOrderStatus" NOT NULL DEFAULT 'PENDING',
  "total" DECIMAL(12,2) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "store_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "store_order_items" (
  "id" SERIAL NOT NULL,
  "order_id" INTEGER NOT NULL,
  "product_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "unit_price" DECIMAL(12,2) NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "store_order_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "offers_buyer_id_status_idx" ON "offers"("buyer_id", "status");
CREATE INDEX "offers_seller_id_status_idx" ON "offers"("seller_id", "status");
CREATE INDEX "offers_ad_id_created_at_idx" ON "offers"("ad_id", "created_at");
CREATE INDEX "ad_boosts_user_id_created_at_idx" ON "ad_boosts"("user_id", "created_at");
CREATE INDEX "ad_boosts_ad_id_ends_at_idx" ON "ad_boosts"("ad_id", "ends_at");
CREATE INDEX "store_products_store_id_is_deleted_is_active_idx" ON "store_products"("store_id", "is_deleted", "is_active");
CREATE INDEX "store_orders_store_id_created_at_idx" ON "store_orders"("store_id", "created_at");
CREATE INDEX "store_orders_buyer_id_created_at_idx" ON "store_orders"("buyer_id", "created_at");
CREATE INDEX "store_order_items_order_id_idx" ON "store_order_items"("order_id");
CREATE INDEX "store_order_items_product_id_idx" ON "store_order_items"("product_id");
CREATE INDEX "ads_boosted_until_idx" ON "ads"("boosted_until");

ALTER TABLE "offers" ADD CONSTRAINT "offers_ad_id_fkey" FOREIGN KEY ("ad_id") REFERENCES "ads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_ad_id_fkey" FOREIGN KEY ("ad_id") REFERENCES "ads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_order_items" ADD CONSTRAINT "store_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "store_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_order_items" ADD CONSTRAINT "store_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "store_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
