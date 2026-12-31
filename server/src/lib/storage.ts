import { del, get as blobGet, list as blobList, put } from "@vercel/blob";
import { createReadStream } from "node:fs";
import { mkdir, readFile as fsRead, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { Readable } from "node:stream";

// Two places files can live:
// - Disk (a folder on this server): used when STORAGE_DIR is set, or when there is no Vercel Blob token, e.g. on the
//   Royalman server and on a developer's computer. Default folder: ./storage next to the server.
// - Vercel Blob: used when BLOB_READ_WRITE_TOKEN is set and STORAGE_DIR is not.
const useDisk = () => !!process.env.STORAGE_DIR || !process.env.BLOB_READ_WRITE_TOKEN;
const root = () => resolve(process.env.STORAGE_DIR || "storage");
function diskPath(storagePath: string): string {
  const base = root();
  const p = resolve(base, storagePath);
  if (!p.startsWith(base + sep)) throw new Error("Bad storage path");
  return p;
}
const MIME: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", aac: "audio/aac" };
const mimeOf = (p: string) => MIME[p.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

// Real persistent object storage (Vercel Blob, private access — every read
// requires the server's own credentials, same as the old per-user-folder
// disk layout did via requireAuth + ownership checks). Local disk doesn't
// survive between invocations on Vercel, so this replaced the old
// Railway-volume-backed filesystem storage entirely.

export function storagePathFor(userId: string, filename: string): string {
  return `${userId}/${filename}`;
}

export async function saveFile(storagePath: string, data: Buffer, contentType: string): Promise<{ size: number }> {
  if (useDisk()) {
    const p = diskPath(storagePath);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
    return { size: data.length };
  }
  await put(storagePath, data, {
    access: "private",
    contentType,
    addRandomSuffix: false,
  });
  return { size: data.length };
}

export interface BlobReadResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  status: number; // 200 or 206
  contentLength: string | null;
  contentRange: string | null;
}

// Passes a Range header straight through to blob storage so <video>/<audio>
// seeking keeps working exactly like it did against the old disk-backed
// route — this was a hard-won fix (see git history) and must not regress.
export async function readFile(storagePath: string, rangeHeader?: string): Promise<BlobReadResult | null> {
  if (useDisk()) {
    const p = diskPath(storagePath);
    const size = await stat(p).then((s) => s.size, () => -1);
    if (size < 0) return null;
    const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
    let start = 0, end = size - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); }
      else start = Math.max(0, size - Number(m[2]));
    }
    if (start > end || start >= size) { start = 0; end = size - 1; }
    const partial = !!m && (start > 0 || end < size - 1);
    return {
      stream: Readable.toWeb(createReadStream(p, { start, end })) as ReadableStream<Uint8Array>,
      contentType: mimeOf(p),
      status: partial ? 206 : 200,
      contentLength: String(end - start + 1),
      contentRange: partial ? `bytes ${start}-${end}/${size}` : null,
    };
  }
  const result = await blobGet(storagePath, {
    access: "private",
    headers: rangeHeader ? { range: rangeHeader } : undefined,
  });
  if (!result || !result.stream) return null;
  const contentRange = result.headers.get("content-range");
  return {
    stream: result.stream,
    contentType: result.blob.contentType || "application/octet-stream",
    status: contentRange ? 206 : 200,
    contentLength: result.headers.get("content-length"),
    contentRange,
  };
}

export async function deleteFile(storagePath: string): Promise<void> {
  if (useDisk()) { await rm(diskPath(storagePath), { force: true }).catch(() => {}); return; }
  await del(storagePath).catch(() => {});
}

// Every file a user has (their folder: uploads, videos, kept scenes, brand kit). Used when an account is deleted.
export async function deleteUserFiles(userId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(userId)) throw new Error("Bad user id");
  if (useDisk()) { await rm(diskPath(userId), { recursive: true, force: true }); return; }
  let cursor: string | undefined;
  do {
    const page = await blobList({ prefix: `${userId}/`, cursor, limit: 1000 });
    if (page.blobs.length) await del(page.blobs.map((b) => b.url));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

// FFmpeg needs real file paths for its multi-input filter graphs, so the
// render workers pull inputs down to a local temp dir and push results back
// up — only that temp directory is ever written to local disk, and it's
// discarded at the end of each job regardless of outcome.
export async function downloadToLocalFile(storagePath: string, destPath: string): Promise<void> {
  if (useDisk()) { await writeFile(destPath, await fsRead(diskPath(storagePath))); return; }
  const result = await blobGet(storagePath, { access: "private" });
  if (!result?.stream) throw new Error(`Blob not found: ${storagePath}`);
  const chunks: Uint8Array[] = [];
  const reader = result.stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  await writeFile(destPath, Buffer.concat(chunks));
}

export async function uploadLocalFile(
  storagePath: string,
  localPath: string,
  contentType: string
): Promise<{ size: number }> {
  const data = await fsRead(localPath);
  return saveFile(storagePath, data, contentType);
}

// A small text file (e.g. a customer's brand kit), or null when there is none.
export async function readText(storagePath: string): Promise<string | null> {
  if (useDisk()) return fsRead(diskPath(storagePath), "utf8").catch(() => null);
  const result = await blobGet(storagePath, { access: "private" }).catch(() => null);
  if (!result?.stream) return null;
  return new Response(result.stream).text();
}
