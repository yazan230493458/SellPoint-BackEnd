-- Align stored plan feature lists with the advertised Free, Premium, and Business capabilities.
-- Prices, names, limits, and existing subscriptions are unchanged.

UPDATE "subscription_plan"
SET
  "features" = ARRAY[
    '15 active ads',
    'Basic store creation and management',
    'Add, edit, and delete products',
    'Up to 5 offers',
    'Upload images for ads and products',
    'Save ads to favorites'
  ]::text[],
  "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Free';

UPDATE "subscription_plan"
SET
  "features" = ARRAY[
    'Unlimited active ads',
    'Store creation and management',
    'Product management',
    'Unlimited offers',
    '10 boosted posts per month, each providing a 100% boost',
    'Ad performance analytics',
    'View ad views and interactions',
    'Premium badge',
    'Priority exposure for boosted ads'
  ]::text[],
  "updated_at" = CURRENT_TIMESTAMP
WHERE "name" IN ('Premium', 'Premium Yearly');

UPDATE "subscription_plan"
SET
  "features" = ARRAY[
    'All Premium features',
    'Advanced store management',
    'Inventory quantity management',
    'Sales analytics and reports',
    'Order management',
    'Product performance analytics',
    '15 boosted posts per month, each providing a 100% boost',
    'Business badge'
  ]::text[],
  "updated_at" = CURRENT_TIMESTAMP
WHERE "name" IN ('Business', 'Business Yearly');
