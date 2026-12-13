import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/*
 * La app NO necesita base de datos: toda tu biblioteca vive en Spotify.
 * Este módulo solo se usa en el health check del entorno local y nunca
 * lanza errores al importarse (así el build de Vercel no falla si no hay
 * DATABASE_URL configurada).
 */

const databaseUrl =
  process.env.DATABASE_URL ??
  process.env.POSTGRES_URL_NON_POOLING ??
  process.env.POSTGRES_URL;

const globalForDb = globalThis as typeof globalThis & {
  __ondaDb?: NodePgDatabase;
};

export function getDb(): NodePgDatabase | null {
  if (!databaseUrl) return null;
  if (!globalForDb.__ondaDb) {
    const isLocal = /localhost|127\.0\.0\.1/.test(databaseUrl);
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 3,
      // Validate the remote database certificate; do not silently accept MITM certificates.
      ...(!isLocal ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    globalForDb.__ondaDb = drizzle(pool);
  }
  return globalForDb.__ondaDb;
}
