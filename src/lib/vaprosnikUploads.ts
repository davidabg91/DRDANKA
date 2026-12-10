/**
 * Файловете към въпросника (снимки/план на обекта, етикети).
 *
 * Пазят се в Storage под `vaprosnik/<uploadId>/<поле>/…`. За този път няма
 * правило в storage.rules → от браузъра не се четат и не се пишат; достъп
 * има само сървърът (Admin SDK).
 *
 * Качването не минава през сървъра (Vercel приема заявки до ~4.5 MB):
 * сървърът открива „resumable upload“ сесия в Google Cloud Storage с точния
 * размер и тип на файла и връща адреса ѝ, а браузърът праща файла направо там.
 */

import { adminStorage } from "@/lib/firebaseAdmin";
import { UPLOAD_FIELDS, UPLOAD_MAX_BYTES, UPLOAD_MAX_FILES, isAllowedUploadType, type UploadFieldId, type UploadedFile, type Uploads } from "@/data/vaprosnik";

export const UPLOADS_ENABLED = () =>
  !!(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || process.env.FIREBASE_SERVICE_ACCOUNT);

export const isUploadId = (raw: unknown): raw is string => typeof raw === "string" && /^[a-z0-9]{16,40}$/.test(raw);

export const isUploadField = (raw: unknown): raw is UploadFieldId =>
  typeof raw === "string" && (UPLOAD_FIELDS as readonly string[]).includes(raw);

/** Име на файл, безопасно за път в Storage и за прикачване в имейл. */
export function safeFileName(raw: string): string {
  const name = raw.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/\s+/g, " ").trim();
  return (name || "file").slice(-120);
}

const prefix = (uploadId: string, field: UploadFieldId) => `vaprosnik/${uploadId}/${field}/`;

/** Открива сесия за качване на един файл и връща адреса, на който браузърът го праща с PUT. */
export async function createUploadSession(opts: {
  uploadId: string;
  field: UploadFieldId;
  name: string;
  type: string;
  size: number;
  origin: string;
}): Promise<{ uri: string; path: string }> {
  const bucket = adminStorage().bucket();
  const contentType = opts.type || "application/octet-stream";
  const path = `${prefix(opts.uploadId, opts.field)}${Math.random().toString(36).slice(2, 8)}-${safeFileName(opts.name)}`;
  const token = await bucket.storage.authClient.getAccessToken();
  if (!token) throw new Error("no_access_token");

  const res = await fetch(
    `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket.name)}/o?uploadType=resumable&name=${encodeURIComponent(path)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        // Сесията приема точно този тип и размер — по-голям файл се отказва.
        "X-Upload-Content-Type": contentType,
        "X-Upload-Content-Length": String(opts.size),
        // Произходът на първата заявка определя CORS за качването от браузъра.
        Origin: opts.origin,
      },
      body: JSON.stringify({ contentType, cacheControl: "private, max-age=0" }),
    }
  );
  const uri = res.headers.get("location");
  if (!res.ok || !uri) {
    throw new Error(`upload_session_failed_${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  }
  return { uri, path };
}

/**
 * Проверява описаните от браузъра файлове спрямо Storage: пътят трябва да е
 * под `vaprosnik/<uploadId>/<поле>/` и файлът да съществува. Размерът и типът
 * се взимат от Storage, не от заявката.
 */
export async function verifyUploads(raw: unknown, uploadId: unknown, allowed: readonly UploadFieldId[]): Promise<Uploads> {
  const out: Uploads = {};
  if (!UPLOADS_ENABLED() || !isUploadId(uploadId) || !raw || typeof raw !== "object") return out;
  const bucket = adminStorage().bucket();
  for (const field of allowed) {
    const list = (raw as Record<string, unknown>)[field];
    if (!Array.isArray(list)) continue;
    const files: UploadedFile[] = [];
    let total = 0;
    for (const item of list.slice(0, UPLOAD_MAX_FILES)) {
      const path = typeof item?.path === "string" ? item.path : "";
      if (!path.startsWith(prefix(uploadId, field)) || path.includes("..")) continue;
      try {
        const [meta] = await bucket.file(path).getMetadata();
        const size = Number(meta.size || 0);
        const type = String(meta.contentType || "");
        const name = safeFileName(typeof item?.name === "string" ? item.name : path.split("/").pop() || "file");
        if (size <= 0 || total + size > UPLOAD_MAX_BYTES || !isAllowedUploadType(type === "application/octet-stream" ? "" : type, name)) continue;
        total += size;
        files.push({ path, name, size, type });
      } catch {
        // Файлът не е качен докрай — пропуска се.
      }
    }
    if (files.length) out[field] = files;
  }
  return out;
}

/** Съдържанието на файл (за прикачване към имейла). */
export async function downloadUpload(path: string): Promise<Buffer> {
  const [buf] = await adminStorage().bucket().file(path).download();
  return buf;
}

/** Временен линк за четене (7 дни) — когато файловете не могат да се прикачат. */
export async function signedReadUrl(path: string): Promise<string> {
  const [url] = await adminStorage()
    .bucket()
    .file(path)
    .getSignedUrl({ version: "v4", action: "read", expires: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  return url;
}
