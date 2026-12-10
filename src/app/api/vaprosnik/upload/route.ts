import { NextRequest, NextResponse } from "next/server";
import { UPLOAD_MAX_BYTES, isAllowedUploadType } from "@/data/vaprosnik";
import { UPLOADS_ENABLED, createUploadSession, isUploadField, isUploadId, verifyUploads } from "@/lib/vaprosnikUploads";
import { SITE_URL } from "@/lib/siteConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/vaprosnik/upload
 * Body: { uploadId, field: "photos" | "labels", name, type, size }
 * Returns: { uri, path } — браузърът праща файла с PUT на `uri` (направо в
 * Storage), а `path` се подава после с въпросника.
 */
export async function POST(req: NextRequest) {
  if (!UPLOADS_ENABLED()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  try {
    const body = await req.json();
    // { uploadId, field, checkPath } — стигнал ли е файлът до Storage (когато
    // браузърът не е получил отговора на качването).
    if (typeof body?.checkPath === "string") {
      if (!isUploadId(body?.uploadId) || !isUploadField(body?.field)) {
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      }
      const found = await verifyUploads({ [body.field]: [{ path: body.checkPath }] }, body.uploadId, [body.field]);
      return NextResponse.json({ exists: (found[body.field]?.length ?? 0) > 0 });
    }
    const name = typeof body?.name === "string" ? body.name : "";
    const type = typeof body?.type === "string" ? body.type : "";
    const size = Number(body?.size);
    if (!isUploadId(body?.uploadId) || !isUploadField(body?.field) || !name) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    if (!Number.isInteger(size) || size <= 0 || size > UPLOAD_MAX_BYTES) {
      return NextResponse.json({ error: "too_large" }, { status: 413 });
    }
    if (!isAllowedUploadType(type, name)) {
      return NextResponse.json({ error: "bad_type" }, { status: 415 });
    }
    const session = await createUploadSession({
      uploadId: body.uploadId,
      field: body.field,
      name,
      type,
      size,
      origin: req.headers.get("origin") || SITE_URL,
    });
    return NextResponse.json(session);
  } catch (err) {
    console.error("Vaprosnik upload session error:", err);
    return NextResponse.json({ error: "upload_failed" }, { status: 500 });
  }
}
