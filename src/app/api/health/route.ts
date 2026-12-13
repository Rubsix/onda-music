import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = getDb();
  // En Vercel no hace falta base de datos: la app responde OK igualmente.
  if (!db) return Response.json({ ok: true, db: "disabled" });
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, db: "ok" });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
