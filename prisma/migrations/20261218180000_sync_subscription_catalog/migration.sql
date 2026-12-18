-- Sync the SellPoint subscription catalog to the intended five-plan set.
-- Preserves existing rows by unique name; does not delete subscriptions or users.

CREATE UNIQUE INDEX IF NOT EXISTS "subscription_plan_name_key" ON "subscription_plan"("name");

INSERT INTO "subscription_plan" (
  "name",
  "description",
  "price",
  "currency",
  "duration_days",
  "is_active",
  "features",
  "ad_limit",
  "featured_placement",
  "visibility_boost",
  "created_at",
  "updated_at"
)
VALUES
  (
    'Free',
    'Essential features for getting started',
    0.00,
    'SAR',
    0,
    true,
    ARRAY['15 active ads', 'Basic store management', '5 offers']::text[],
    15,
    false,
    0,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    'Premium',
    'Unlimited advertisements with monthly boosts',
    19.99,
    'SAR',
    30,
    true,
    ARRAY['Unlimited ads', '10 Boost 100% posts per month']::text[],
    -1,
    true,
    100,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    'Business',
    'Advanced store tools with higher monthly boosts',
    49.99,
    'SAR',
    30,
    true,
    ARRAY[
      'Unlimited ads',
      'Advanced store management',
      'Product management',
      'Inventory management',
      'Store statistics',
      '15 Boost 100% posts per month'
    ]::text[],
    -1,
    true,
    100,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    'Premium Yearly',
    'Unlimited advertisements with yearly billing',
    199.99,
    'SAR',
    365,
    true,
    ARRAY['Unlimited ads', '10 Boost 100% posts per month']::text[],
    -1,
    true,
    100,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    'Business Yearly',
    'Advanced store tools with yearly billing',
    499.99,
    'SAR',
    365,
    true,
    ARRAY[
      'Unlimited ads',
      'Advanced store management',
      'Product management',
      'Inventory management',
      'Store statistics',
      '15 Boost 100% posts per month'
    ]::text[],
    -1,
    true,
    100,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("name") DO UPDATE SET
  "description" = EXCLUDED."description",
  "price" = EXCLUDED."price",
  "currency" = EXCLUDED."currency",
  "duration_days" = EXCLUDED."duration_days",
  "is_active" = EXCLUDED."is_active",
  "features" = EXCLUDED."features",
  "ad_limit" = EXCLUDED."ad_limit",
  "featured_placement" = EXCLUDED."featured_placement",
  "visibility_boost" = EXCLUDED."visibility_boost",
  "updated_at" = CURRENT_TIMESTAMP;
