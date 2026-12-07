import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";
import { getSettings } from "@/lib/queries/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CachedIcon = {
  body: Buffer | null;
  contentType: string;
  expiresAt: number;
};

const CACHE_TTL_MS = 5 * 60_000;
const PUBLIC_ROOT = join(process.cwd(), "public");

let cached: CachedIcon | null = null;

function contentTypeFor(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "image/x-icon";
}

async function readPublicFile(relPath: string): Promise<Buffer | null> {
  const clean = normalize(relPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  const full = join(PUBLIC_ROOT, clean);
  if (!full.startsWith(PUBLIC_ROOT)) return null;
  try {
    return await readFile(full);
  } catch {
    return null;
  }
}

async function loadFavicon(): Promise<CachedIcon> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached;

  const candidates: string[] = [];
  try {
    const settings = await getSettings();
    if (settings.Favicon && settings.Favicon.startsWith("/")) {
      candidates.push(settings.Favicon);
    }
  } catch {
    // DB unavailable — fall through to static fallback.
  }
  candidates.push("/Upload/favicon/favicon.ico", "/Upload/favicon/favicon.png");

  for (const rel of candidates) {
    const body = await readPublicFile(rel);
    if (body && body.byteLength > 0) {
      cached = {
        body,
        contentType: contentTypeFor(rel),
        expiresAt: now + CACHE_TTL_MS,
      };
      return cached;
    }
  }

  cached = { body: null, contentType: "image/x-icon", expiresAt: now + CACHE_TTL_MS };
  return cached;
}

export async function GET() {
  const icon = await loadFavicon();
  if (!icon.body) {
    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "public, max-age=86400",
      },
    });
  }
  return new Response(new Uint8Array(icon.body), {
    status: 200,
    headers: {
      "Content-Type": icon.contentType,
      "Content-Length": String(icon.body.byteLength),
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    },
  });
}
