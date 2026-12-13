import { Buffer } from "node:buffer";
import { NextRequest, NextResponse } from "next/server";
import { getMailVoiceNoteAsset } from "@/lib/mail-store";
import { MAIL_VOICE_NOTE_MAX_BYTES } from "@/lib/mail-repo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

type ByteRange = { start: number; end: number };

function parseRange(value: string | null, size: number): ByteRange | null | "invalid" {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] ? (match[2] ? Number(match[2]) : size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
    return "invalid";
  }
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const asset = await getMailVoiceNoteAsset(code);
  if (!asset?.audioData || !asset.contentType || asset.audioData.byteLength > MAIL_VOICE_NOTE_MAX_BYTES) {
    return NextResponse.json({ ok: false, reason: "not_found" }, { status: 404, headers: PRIVATE_HEADERS });
  }

  const bytes = asset.audioData;
  const range = parseRange(req.headers.get("range"), bytes.byteLength);
  const headers = new Headers(PRIVATE_HEADERS);
  headers.set("Content-Type", asset.contentType);
  headers.set("Accept-Ranges", "bytes");
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${bytes.byteLength}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  if (!range) {
    headers.set("Content-Length", String(bytes.byteLength));
    return new Response(Buffer.from(bytes), { status: 200, headers });
  }
  const chunk = bytes.subarray(range.start, range.end + 1);
  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${bytes.byteLength}`);
  headers.set("Content-Length", String(chunk.byteLength));
  return new Response(Buffer.from(chunk), { status: 206, headers });
}
