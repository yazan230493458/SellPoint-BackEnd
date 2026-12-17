-- Keep subscription pricing in SAR and set the monthly Premium plan to 49.99.
UPDATE "subscription_plan"
SET "price" = 49.99,
    "currency" = 'SAR',
    "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Premium';

UPDATE "subscription_plan"
SET "currency" = 'SAR',
    "updated_at" = CURRENT_TIMESTAMP
WHERE UPPER("currency") <> 'SAR';
