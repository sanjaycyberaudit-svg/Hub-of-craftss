/** Shared pooler-safe postgres.js options for Supabase transaction mode (6543). */
export function buildPostgresClientOptions(max: number) {
  return {
    prepare: false,
    max,
    // Supavisor transaction mode (6543) cannot pipeline — required with postgres.js.
    max_pipeline: 0,
    idle_timeout: max === 1 ? 20 : 5,
    // Workers without Hyperdrive: allow enough time for Supavisor from the edge.
    // Too-aggressive timeouts made deep health + PDPs flap as database:error.
    connect_timeout: 10,
    max_lifetime: max === 1 ? 60 * 30 : 30,
    connection: {
      statement_timeout: 5000,
    },
  } as const;
}

/**
 * Hyperdrive-safe options for Cloudflare Workers.
 * Do NOT set prepare: false — Hyperdrive transaction pooling hangs with it
 * (Cloudflare docs). Prefer fetch_types: false.
 */
export function buildHyperdrivePostgresClientOptions(max: number) {
  return {
    max,
    fetch_types: false,
    idle_timeout: 20,
    connect_timeout: 15,
    max_lifetime: 60 * 30,
    connection: {
      application_name: "Cloudflare Hyperdrive",
      statement_timeout: 12000,
    },
  } as const;
}
