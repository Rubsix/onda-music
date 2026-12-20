import { sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { hasSameOrigin } from "@/lib/request-security";
import { fitMusicSyncState, mergeMusicSyncStates, parseMusicSyncState, EMPTY_MUSIC_SYNC_STATE } from "@/lib/music-sync-contract";
import { resolveSpotuiSession, spotuiGetMe } from "@/lib/spotui-engine";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  const db = getDb();
  if (!db) return;
  await db.execute(sql`CREATE TABLE IF NOT EXISTS onda_music_sync (
    spotify_user_id TEXT PRIMARY KEY,
    state JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at BIGINT NOT NULL
  )`);
  tableReady = true;
}

async function spotifyAccountId(request: NextRequest): Promise<string | null> {
  const session = await resolveSpotuiSession(request.headers);
  if (session.mode !== "oauth" && session.mode !== "sp_dc") return null;
  const profile = await spotuiGetMe(session);
  if (!profile.id || profile.id === "guest" || profile.id === "me") return null;
  return profile.id;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(request: NextRequest) {
  if (!getDb()) return json({ available: false, authenticated: false });
  try {
    const accountId = await spotifyAccountId(request);
    return json({ available: true, authenticated: Boolean(accountId) });
  } catch {
    return json({ available: true, authenticated: false });
  }
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return json({ error: "Solicitud de otro origen rechazada." }, 403);
  const db = getDb();
  if (!db) return json({ error: "La sincronización requiere una base de datos configurada." }, 503);

  let accountId: string | null;
  try {
    accountId = await spotifyAccountId(request);
  } catch {
    return json({ error: "No pudimos verificar tu cuenta de Spotify. Vuelve a iniciar sesión." }, 401);
  }
  if (!accountId) return json({ error: "La sincronización necesita una cuenta completa de Spotify." }, 401);

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 5 * 1024 * 1024) {
    return json({ error: "Los datos de sincronización superan el límite de 5 MB." }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "El contenido de sincronización no es JSON válido." }, 400);
  }
  const incoming = parseMusicSyncState(body && typeof body === "object" ? (body as { state?: unknown }).state : null);
  if (!incoming) return json({ error: "Los datos de sincronización tienen un formato no válido." }, 400);

  try {
    await ensureTable();
    const merged = await db.transaction(async (transaction) => {
      await transaction.execute(sql`INSERT INTO onda_music_sync (spotify_user_id, state, updated_at)
        VALUES (${accountId}, ${JSON.stringify(EMPTY_MUSIC_SYNC_STATE)}::jsonb, ${Date.now()})
        ON CONFLICT (spotify_user_id) DO NOTHING`);
      const result = await transaction.execute(sql`SELECT state FROM onda_music_sync WHERE spotify_user_id=${accountId} FOR UPDATE`);
      const stored = parseMusicSyncState(result.rows[0]?.state) ?? EMPTY_MUSIC_SYNC_STATE;
      const next = mergeMusicSyncStates(stored, incoming);
      await transaction.execute(sql`UPDATE onda_music_sync SET state=${JSON.stringify(next)}::jsonb, updated_at=${Date.now()}
        WHERE spotify_user_id=${accountId}`);
      return next;
    });
    // La nube guarda todo; el envío de vuelta se recorta para no pasar el límite de Vercel.
    const { state, trimmed } = fitMusicSyncState(merged);
    return json({ ok: true, state, trimmed, syncedAt: Date.now() });
  } catch {
    return json({ error: "No se pudo guardar la sincronización en la base de datos." }, 500);
  }
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return json({ error: "Solicitud de otro origen rechazada." }, 403);
  const db = getDb();
  if (!db) return json({ error: "La sincronización requiere una base de datos configurada." }, 503);

  let accountId: string | null;
  try {
    accountId = await spotifyAccountId(request);
  } catch {
    return json({ error: "No pudimos verificar tu cuenta de Spotify. Vuelve a iniciar sesión." }, 401);
  }
  if (!accountId) return json({ error: "La cuenta actual no permite sincronización." }, 401);

  try {
    await ensureTable();
    await db.execute(sql`DELETE FROM onda_music_sync WHERE spotify_user_id=${accountId}`);
    return json({ ok: true });
  } catch {
    return json({ error: "No se pudo borrar la copia de la nube." }, 500);
  }
}
