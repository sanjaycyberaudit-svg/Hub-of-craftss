import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = process.cwd();
const envPath = join(root, ".env.local");

/** Prefer session/token env from the caller; do not hardcode XDG paths. */
const deployEnv = { ...process.env };

/**
 * When Hyperdrive is bound later, wrangler/opennext may need a local connection
 * string. Set it from DATABASE_URL (session mode 5432) when available.
 * Missing .env.local / DATABASE_URL is OK while hyperdrive[] is omitted from wrangler.
 */
if (existsSync(envPath)) {
  const envLocal = readFileSync(envPath, "utf8");
  const line = envLocal
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  if (line) {
    const url = line
      .slice("DATABASE_URL=".length)
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/:6543\//, ":5432/");
    deployEnv.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = url;
  }
}

const result = spawnSync(
  "npx",
  [
    "opennextjs-cloudflare",
    "deploy",
    "--config",
    "wrangler.workers.new-account.jsonc",
  ],
  {
    encoding: "utf8",
    shell: true,
    env: deployEnv,
  },
);
process.stdout.write(result.stdout || "");
process.stderr.write(result.stderr || "");
process.exit(result.status ?? 1);
