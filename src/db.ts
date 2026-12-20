import pg from 'pg';

const { Pool } = pg;

export type DbPool = pg.Pool;

export function createPool(databaseUrl: string): DbPool {
  const urlWantsSsl = /[?&]sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl);
  const useSsl = urlWantsSsl || process.env.DATABASE_SSL === 'true';

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (error) => {
    console.error('[tracker:db] pool error:', error.name);
  });

  return pool;
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS links (
    id serial PRIMARY KEY,
    code text NOT NULL UNIQUE,
    title text NOT NULL,
    target_url text NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS clicks (
    id bigserial PRIMARY KEY,
    link_id integer REFERENCES links(id) ON DELETE SET NULL,
    code text NOT NULL,
    clicked_at timestamptz NOT NULL DEFAULT now(),
    referrer text,
    user_agent text,
    ip_hash text,
    utm_source text,
    utm_medium text,
    utm_campaign text
  )`,
  `CREATE TABLE IF NOT EXISTS service_settings (
    key text PRIMARY KEY,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  'CREATE INDEX IF NOT EXISTS idx_clicks_link ON clicks(link_id)',
  'CREATE INDEX IF NOT EXISTS idx_clicks_clicked_at ON clicks(clicked_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_clicks_code ON clicks(code)',
];

/** Автоматические миграции трекера при старте: идемпотентные CREATE TABLE / INDEX IF NOT EXISTS. */
export async function migrate(pool: DbPool): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) {
    await pool.query(statement);
  }
}
