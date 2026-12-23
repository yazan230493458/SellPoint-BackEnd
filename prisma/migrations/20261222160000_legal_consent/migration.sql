-- Versioned legal documents and append-only consent history.
-- Existing accounts keep their current accept_terms flag.
-- Application deploy must run this migration before the new consent APIs are used.

CREATE TYPE "ConsentType" AS ENUM (
  'TERMS',
  'PRIVACY_NOTICE',
  'MARKETING',
  'COOKIE_ANALYTICS',
  'COOKIE_MARKETING',
  'COOKIE_PREFERENCES'
);

CREATE TYPE "ConsentStatus" AS ENUM (
  'ACCEPTED',
  'REJECTED',
  'ACKNOWLEDGED',
  'WITHDRAWN'
);

CREATE TABLE "legal_documents" (
  "id" SERIAL NOT NULL,
  "slug" VARCHAR(80) NOT NULL,
  "version" VARCHAR(40) NOT NULL,
  "requires_reacceptance" BOOLEAN NOT NULL DEFAULT false,
  "published_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legal_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legal_documents_slug_version_key" ON "legal_documents"("slug", "version");

CREATE TABLE "consent_records" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER,
  "visitor_key_hash" VARCHAR(64),
  "consent_type" "ConsentType" NOT NULL,
  "status" "ConsentStatus" NOT NULL,
  "policy_slug" VARCHAR(80) NOT NULL,
  "policy_version" VARCHAR(40) NOT NULL,
  "preferences" JSONB,
  "source" VARCHAR(40) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "consent_records_user_id_consent_type_created_at_idx"
  ON "consent_records"("user_id", "consent_type", "created_at");

CREATE INDEX "consent_records_visitor_key_hash_consent_type_created_at_idx"
  ON "consent_records"("visitor_key_hash", "consent_type", "created_at");

CREATE INDEX "consent_records_policy_slug_policy_version_idx"
  ON "consent_records"("policy_slug", "policy_version");

ALTER TABLE "consent_records"
  ADD CONSTRAINT "consent_records_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "legal_documents" ("slug", "version", "requires_reacceptance", "published_at")
VALUES
  ('terms', '2026-12-22', true, TIMESTAMP '2026-12-22 00:00:00'),
  ('privacy', '2026-12-22', true, TIMESTAMP '2026-12-22 00:00:00'),
  ('cookies', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('acceptable-use', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('advertising', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('buyer-seller', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('subscriptions', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('intellectual-property', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('suspension', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00'),
  ('disclaimer', '2026-12-22', false, TIMESTAMP '2026-12-22 00:00:00');
