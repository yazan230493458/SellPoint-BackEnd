-- CreateEnum
CREATE TYPE "FreelanceAvailability" AS ENUM ('AVAILABLE', 'BUSY', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "FreelanceServiceStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED');

-- CreateEnum
CREATE TYPE "ServiceOrderStatus" AS ENUM ('PENDING_PAYMENT', 'PAID', 'IN_PROGRESS', 'DELIVERED', 'REVISION_REQUESTED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "FreelanceProjectStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RECEIVING_PROPOSALS', 'IN_PROGRESS', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "ProjectProposalStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "FreelancePaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'REFUND_REQUESTED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "FreelancePaymentPurpose" AS ENUM ('SERVICE_ORDER', 'PROJECT_MILESTONE');

-- CreateEnum
CREATE TYPE "ProjectMilestoneStatus" AS ENUM ('PENDING', 'FUNDED', 'DELIVERED', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProjectVisibility" AS ENUM ('PUBLIC', 'INVITE_ONLY');

-- AlterTable
ALTER TABLE "chat" ADD COLUMN     "project_id" INTEGER,
ADD COLUMN     "service_order_id" INTEGER;

-- CreateTable
CREATE TABLE "freelance_categories" (
    "id" SERIAL NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name_en" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "parent_id" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "freelance_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelancer_profiles" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL DEFAULT '',
    "bio" TEXT NOT NULL DEFAULT '',
    "availability" "FreelanceAvailability" NOT NULL DEFAULT 'AVAILABLE',
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "completed_orders" INTEGER NOT NULL DEFAULT 0,
    "completed_projects" INTEGER NOT NULL DEFAULT 0,
    "average_rating" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "freelancer_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelancer_skills" (
    "id" SERIAL NOT NULL,
    "profile_id" INTEGER NOT NULL,
    "name" VARCHAR(60) NOT NULL,

    CONSTRAINT "freelancer_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelancer_experience" (
    "id" SERIAL NOT NULL,
    "profile_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "company" VARCHAR(120) NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "started_year" INTEGER,
    "ended_year" INTEGER,

    CONSTRAINT "freelancer_experience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelancer_portfolio" (
    "id" SERIAL NOT NULL,
    "profile_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "image_url" TEXT NOT NULL DEFAULT '',
    "project_url" VARCHAR(500) NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "freelancer_portfolio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelance_services" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "category_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "deliverables" TEXT NOT NULL DEFAULT '',
    "requirements" TEXT NOT NULL DEFAULT '',
    "price" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'SAR',
    "delivery_days" INTEGER NOT NULL,
    "revisions" INTEGER NOT NULL DEFAULT 1,
    "status" "FreelanceServiceStatus" NOT NULL DEFAULT 'DRAFT',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "views" INTEGER NOT NULL DEFAULT 0,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "freelance_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelance_service_images" (
    "id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "freelance_service_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_packages" (
    "id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" DECIMAL(12,2) NOT NULL,
    "delivery_days" INTEGER NOT NULL,
    "revisions" INTEGER NOT NULL DEFAULT 1,
    "is_base" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "service_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_favorites" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "service_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_orders" (
    "id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "package_id" INTEGER,
    "buyer_id" INTEGER NOT NULL,
    "seller_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "commission" DECIMAL(12,2) NOT NULL,
    "seller_earnings" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'SAR',
    "delivery_days" INTEGER NOT NULL,
    "revisions_allowed" INTEGER NOT NULL,
    "revisions_used" INTEGER NOT NULL DEFAULT 0,
    "requirements" TEXT NOT NULL DEFAULT '',
    "status" "ServiceOrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "due_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_order_files" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'requirement',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_order_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_order_deliveries" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "seller_id" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "file_url" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_order_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_order_revisions" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "buyer_id" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_order_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelance_projects" (
    "id" SERIAL NOT NULL,
    "client_id" INTEGER NOT NULL,
    "freelancer_id" INTEGER,
    "category_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "budget_min" DECIMAL(12,2) NOT NULL,
    "budget_max" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'SAR',
    "duration_days" INTEGER NOT NULL,
    "visibility" "ProjectVisibility" NOT NULL DEFAULT 'PUBLIC',
    "proposal_deadline" TIMESTAMP(3),
    "status" "FreelanceProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "awarded_proposal_id" INTEGER,
    "views" INTEGER NOT NULL DEFAULT 0,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "freelance_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_skills" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "name" VARCHAR(60) NOT NULL,

    CONSTRAINT "project_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_attachments" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_favorites" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "project_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_proposals" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "freelancer_id" INTEGER NOT NULL,
    "cover_letter" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "delivery_days" INTEGER NOT NULL,
    "portfolio_note" TEXT NOT NULL DEFAULT '',
    "status" "ProjectProposalStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_milestones" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "ProjectMilestoneStatus" NOT NULL DEFAULT 'PENDING',
    "due_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_deliveries" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "freelancer_id" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "file_url" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelance_reviews" (
    "id" SERIAL NOT NULL,
    "reviewer_id" INTEGER NOT NULL,
    "reviewee_id" INTEGER NOT NULL,
    "service_order_id" INTEGER,
    "project_id" INTEGER,
    "rating" INTEGER NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "reply" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "freelance_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freelance_payments" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "purpose" "FreelancePaymentPurpose" NOT NULL,
    "service_order_id" INTEGER,
    "milestone_id" INTEGER,
    "amount" DECIMAL(12,2) NOT NULL,
    "commission" DECIMAL(12,2) NOT NULL,
    "seller_amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'SAR',
    "status" "FreelancePaymentStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT,
    "provider_reference" TEXT,
    "provider_intent_id" TEXT,
    "payment_method" TEXT,
    "metadata" JSONB,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "freelance_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "freelance_categories_slug_key" ON "freelance_categories"("slug");

-- CreateIndex
CREATE INDEX "freelance_categories_parent_id_sort_order_idx" ON "freelance_categories"("parent_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "freelancer_profiles_user_id_key" ON "freelancer_profiles"("user_id");

-- CreateIndex
CREATE INDEX "freelancer_profiles_availability_is_public_idx" ON "freelancer_profiles"("availability", "is_public");

-- CreateIndex
CREATE INDEX "freelancer_skills_name_idx" ON "freelancer_skills"("name");

-- CreateIndex
CREATE UNIQUE INDEX "freelancer_skills_profile_id_name_key" ON "freelancer_skills"("profile_id", "name");

-- CreateIndex
CREATE INDEX "freelancer_experience_profile_id_idx" ON "freelancer_experience"("profile_id");

-- CreateIndex
CREATE INDEX "freelancer_portfolio_profile_id_created_at_idx" ON "freelancer_portfolio"("profile_id", "created_at");

-- CreateIndex
CREATE INDEX "freelance_services_user_id_is_deleted_status_idx" ON "freelance_services"("user_id", "is_deleted", "status");

-- CreateIndex
CREATE INDEX "freelance_services_status_is_deleted_is_featured_created_at_idx" ON "freelance_services"("status", "is_deleted", "is_featured", "created_at");

-- CreateIndex
CREATE INDEX "freelance_services_category_id_status_is_deleted_idx" ON "freelance_services"("category_id", "status", "is_deleted");

-- CreateIndex
CREATE INDEX "freelance_services_price_idx" ON "freelance_services"("price");

-- CreateIndex
CREATE INDEX "freelance_service_images_service_id_sort_order_idx" ON "freelance_service_images"("service_id", "sort_order");

-- CreateIndex
CREATE INDEX "service_packages_service_id_idx" ON "service_packages"("service_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_favorites_user_id_service_id_key" ON "service_favorites"("user_id", "service_id");

-- CreateIndex
CREATE INDEX "service_orders_buyer_id_status_created_at_idx" ON "service_orders"("buyer_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "service_orders_seller_id_status_created_at_idx" ON "service_orders"("seller_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "service_orders_service_id_buyer_id_status_idx" ON "service_orders"("service_id", "buyer_id", "status");

-- CreateIndex
CREATE INDEX "service_order_files_order_id_idx" ON "service_order_files"("order_id");

-- CreateIndex
CREATE INDEX "service_order_deliveries_order_id_created_at_idx" ON "service_order_deliveries"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "service_order_revisions_order_id_created_at_idx" ON "service_order_revisions"("order_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "freelance_projects_awarded_proposal_id_key" ON "freelance_projects"("awarded_proposal_id");

-- CreateIndex
CREATE INDEX "freelance_projects_client_id_is_deleted_created_at_idx" ON "freelance_projects"("client_id", "is_deleted", "created_at");

-- CreateIndex
CREATE INDEX "freelance_projects_status_visibility_is_deleted_created_at_idx" ON "freelance_projects"("status", "visibility", "is_deleted", "created_at");

-- CreateIndex
CREATE INDEX "freelance_projects_category_id_status_is_deleted_idx" ON "freelance_projects"("category_id", "status", "is_deleted");

-- CreateIndex
CREATE INDEX "freelance_projects_freelancer_id_status_idx" ON "freelance_projects"("freelancer_id", "status");

-- CreateIndex
CREATE INDEX "project_skills_name_idx" ON "project_skills"("name");

-- CreateIndex
CREATE UNIQUE INDEX "project_skills_project_id_name_key" ON "project_skills"("project_id", "name");

-- CreateIndex
CREATE INDEX "project_attachments_project_id_sort_order_idx" ON "project_attachments"("project_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "project_favorites_user_id_project_id_key" ON "project_favorites"("user_id", "project_id");

-- CreateIndex
CREATE INDEX "project_proposals_freelancer_id_status_created_at_idx" ON "project_proposals"("freelancer_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "project_proposals_project_id_status_created_at_idx" ON "project_proposals"("project_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "project_proposals_project_id_freelancer_id_key" ON "project_proposals"("project_id", "freelancer_id");

-- CreateIndex
CREATE INDEX "project_milestones_project_id_status_idx" ON "project_milestones"("project_id", "status");

-- CreateIndex
CREATE INDEX "project_deliveries_project_id_created_at_idx" ON "project_deliveries"("project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "freelance_reviews_service_order_id_key" ON "freelance_reviews"("service_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "freelance_reviews_project_id_key" ON "freelance_reviews"("project_id");

-- CreateIndex
CREATE INDEX "freelance_reviews_reviewee_id_created_at_idx" ON "freelance_reviews"("reviewee_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "freelance_payments_provider_reference_key" ON "freelance_payments"("provider_reference");

-- CreateIndex
CREATE UNIQUE INDEX "freelance_payments_provider_intent_id_key" ON "freelance_payments"("provider_intent_id");

-- CreateIndex
CREATE INDEX "freelance_payments_user_id_status_created_at_idx" ON "freelance_payments"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "freelance_payments_service_order_id_status_idx" ON "freelance_payments"("service_order_id", "status");

-- CreateIndex
CREATE INDEX "freelance_payments_milestone_id_status_idx" ON "freelance_payments"("milestone_id", "status");

-- CreateIndex
CREATE INDEX "chat_service_order_id_idx" ON "chat"("service_order_id");

-- CreateIndex
CREATE INDEX "chat_project_id_idx" ON "chat"("project_id");

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_service_order_id_fkey" FOREIGN KEY ("service_order_id") REFERENCES "service_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_categories" ADD CONSTRAINT "freelance_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "freelance_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelancer_profiles" ADD CONSTRAINT "freelancer_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelancer_skills" ADD CONSTRAINT "freelancer_skills_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "freelancer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelancer_experience" ADD CONSTRAINT "freelancer_experience_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "freelancer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelancer_portfolio" ADD CONSTRAINT "freelancer_portfolio_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "freelancer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_services" ADD CONSTRAINT "freelance_services_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_services" ADD CONSTRAINT "freelance_services_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "freelance_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_service_images" ADD CONSTRAINT "freelance_service_images_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "freelance_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_packages" ADD CONSTRAINT "service_packages_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "freelance_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_favorites" ADD CONSTRAINT "service_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_favorites" ADD CONSTRAINT "service_favorites_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "freelance_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "freelance_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_order_files" ADD CONSTRAINT "service_order_files_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_order_deliveries" ADD CONSTRAINT "service_order_deliveries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_order_revisions" ADD CONSTRAINT "service_order_revisions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_projects" ADD CONSTRAINT "freelance_projects_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_projects" ADD CONSTRAINT "freelance_projects_freelancer_id_fkey" FOREIGN KEY ("freelancer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_projects" ADD CONSTRAINT "freelance_projects_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "freelance_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_projects" ADD CONSTRAINT "freelance_projects_awarded_proposal_id_fkey" FOREIGN KEY ("awarded_proposal_id") REFERENCES "project_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_skills" ADD CONSTRAINT "project_skills_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_attachments" ADD CONSTRAINT "project_attachments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_favorites" ADD CONSTRAINT "project_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_favorites" ADD CONSTRAINT "project_favorites_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_freelancer_id_fkey" FOREIGN KEY ("freelancer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_deliveries" ADD CONSTRAINT "project_deliveries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_reviews" ADD CONSTRAINT "freelance_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_reviews" ADD CONSTRAINT "freelance_reviews_reviewee_id_fkey" FOREIGN KEY ("reviewee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_reviews" ADD CONSTRAINT "freelance_reviews_service_order_id_fkey" FOREIGN KEY ("service_order_id") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_reviews" ADD CONSTRAINT "freelance_reviews_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "freelance_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_payments" ADD CONSTRAINT "freelance_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_payments" ADD CONSTRAINT "freelance_payments_service_order_id_fkey" FOREIGN KEY ("service_order_id") REFERENCES "service_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "freelance_payments" ADD CONSTRAINT "freelance_payments_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed freelance categories. Additive catalog rows only.
INSERT INTO "freelance_categories" ("slug", "name_en", "name_ar", "parent_id", "sort_order", "created_at") VALUES
('design', 'Design', 'التصميم', NULL, 1, CURRENT_TIMESTAMP),
('development', 'Development', 'التطوير', NULL, 2, CURRENT_TIMESTAMP),
('writing', 'Writing and Translation', 'الكتابة والترجمة', NULL, 3, CURRENT_TIMESTAMP),
('marketing', 'Marketing', 'التسويق', NULL, 4, CURRENT_TIMESTAMP),
('video', 'Video and Motion', 'الفيديو والموشن', NULL, 5, CURRENT_TIMESTAMP),
('business', 'Business', 'الأعمال', NULL, 6, CURRENT_TIMESTAMP),
('data-ai', 'Data and AI', 'البيانات والذكاء الاصطناعي', NULL, 7, CURRENT_TIMESTAMP);

INSERT INTO "freelance_categories" ("slug", "name_en", "name_ar", "parent_id", "sort_order", "created_at")
SELECT seed.slug, seed.name_en, seed.name_ar, parent.id, seed.sort_order, CURRENT_TIMESTAMP
FROM (VALUES
  ('logo-design', 'Logo Design', 'تصميم الشعارات', 'design', 1),
  ('graphic-design', 'Graphic Design', 'التصميم الجرافيكي', 'design', 2),
  ('web-development', 'Web Development', 'تطوير المواقع', 'development', 1),
  ('mobile-development', 'Mobile Development', 'تطوير التطبيقات', 'development', 2),
  ('software', 'Software Solutions', 'الحلول البرمجية', 'development', 3),
  ('content-writing', 'Content Writing', 'كتابة المحتوى', 'writing', 1),
  ('translation', 'Translation', 'الترجمة', 'writing', 2),
  ('digital-marketing', 'Digital Marketing', 'التسويق الرقمي', 'marketing', 1),
  ('advertising', 'Advertising', 'الإعلان', 'marketing', 2),
  ('video-editing', 'Video Editing', 'مونتاج الفيديو', 'video', 1),
  ('motion-graphics', 'Motion Graphics', 'الموشن جرافيك', 'video', 2),
  ('consulting', 'Business Consulting', 'الاستشارات', 'business', 1),
  ('data-analysis', 'Data Analysis', 'تحليل البيانات', 'data-ai', 1),
  ('ai-automation', 'AI and Automation', 'الذكاء الاصطناعي والأتمتة', 'data-ai', 2)
) AS seed(slug, name_en, name_ar, parent_slug, sort_order)
JOIN "freelance_categories" parent ON parent.slug = seed.parent_slug;
