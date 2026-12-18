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

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const orphan = await client.query(`
    SELECT us.id
    FROM user_subscriptions us
    LEFT JOIN subscription_plan sp ON sp.id = us.plan_id
    WHERE sp.id IS NULL
  `);
  const byPlan = await client.query(`
    SELECT sp.name, COUNT(us.id)::int AS subscription_count
    FROM subscription_plan sp
    LEFT JOIN user_subscriptions us ON us.plan_id = sp.id
    GROUP BY sp.name
    ORDER BY sp.name
  `);
  console.log("ORPHAN_SUBSCRIPTIONS", orphan.rows.length);
  for (const row of byPlan.rows) {
    console.log(`${row.name}: ${row.subscription_count}`);
  }
} finally {
  await client.end();
}
