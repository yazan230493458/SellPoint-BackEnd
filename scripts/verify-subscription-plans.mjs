import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const backend = resolve(__dirname, "..");
const require = createRequire(resolve(backend, "package.json"));
const pg = require("pg");

for (const line of readFileSync(resolve(backend, ".env"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq <= 0) continue;
  const key = trimmed.slice(0, eq).trim();
  let value = trimmed.slice(eq + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  if (!(key in process.env)) process.env[key] = value;
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL missing");
  process.exit(1);
}

const host = url.replace(/:[^:@]+@/, ":***@").match(/@([^/]+)/)?.[1] ?? "?";
const db = url.match(/\/([^/?]+)(?:\?|$)/)?.[1] ?? "?";
console.log("TARGET", { host, db });

const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  const { rows } = await client.query(`
    SELECT id, name, price::text AS price, currency, duration_days, is_active,
           ad_limit, features, created_at, updated_at
    FROM subscription_plan
    ORDER BY price ASC, id ASC
  `);
  for (const p of rows) {
    console.log(
      JSON.stringify({
        id: p.id,
        name: p.name,
        price: p.price,
        currency: p.currency,
        durationDays: p.duration_days,
        isActive: p.is_active,
        adLimit: p.ad_limit,
        features: p.features,
        updatedAtNull: p.updated_at == null,
        createdAtNull: p.created_at == null,
      }),
    );
  }
  console.log("COUNT", rows.length);

  const expected = [
    ["Free", 0, 0],
    ["Premium", 19.99, 30],
    ["Business", 49.99, 30],
    ["Premium Yearly", 199.99, 365],
    ["Business Yearly", 499.99, 365],
  ];
  const byName = Object.fromEntries(rows.map((p) => [p.name, p]));
  let allOk = true;
  for (const [name, price, days] of expected) {
    const row = byName[name];
    if (!row) {
      console.log("MISSING", name);
      allOk = false;
      continue;
    }
    const ok =
      Number(row.price) === price &&
      row.duration_days === days &&
      row.currency === "SAR" &&
      row.is_active === true &&
      row.updated_at != null &&
      Array.isArray(row.features) &&
      row.features.length > 0;
    if (!ok) allOk = false;
    console.log(ok ? "OK" : "MISMATCH", name, {
      price: row.price,
      durationDays: row.duration_days,
      currency: row.currency,
      isActive: row.is_active,
      featuresCount: row.features?.length,
    });
  }
  process.exitCode = allOk && rows.length >= 5 ? 0 : 1;
} finally {
  await client.end();
}
