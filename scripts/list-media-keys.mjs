/**
 * Read-only: print every uploaded image key, one per line.
 * Used by scripts/backfill-image-variants.py.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";

const identity = JSON.parse(readFileSync("project.identity.json", "utf8"));
const line = readFileSync(".env.local", "utf8")
  .split(/\r?\n/)
  .find((l) => l.startsWith("DATABASE_URL="));
const url = line
  ?.slice("DATABASE_URL=".length)
  .trim()
  .replace(/^["']|["']$/g, "");

if (!url?.includes(identity.supabase.projectRef)) {
  console.error("DATABASE_URL is missing or is not this store's database.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 20 });
try {
  const rows = await sql.begin("read only", (tx) => tx`SELECT key FROM medias`);
  const keys = new Set();
  for (const { key } of rows) {
    const match = /(?:^|\/)(uploads\/.+)$/.exec(String(key ?? "").trim());
    if (match) keys.add(decodeURIComponent(match[1].split("?")[0]));
  }
  for (const key of keys) console.log(key);
  console.error(`${rows.length} media rows, ${keys.size} upload keys`);
} finally {
  await sql.end({ timeout: 5 });
}
