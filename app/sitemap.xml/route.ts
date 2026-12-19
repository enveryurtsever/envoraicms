import { getSettings } from "@/lib/queries/settings";
import { getHeaderCategories } from "@/lib/queries/categories";
import { getSitemapContents } from "@/lib/queries/contents";
import { absoluteUrl, toISO } from "@/lib/utils";
import { newsLanguage } from "@/lib/site-language";

// Single unified sitemap. Holds homepage + categories + all article URLs with
// image and news markup in one file (50k URLs / 50MB Sitemaps protocol cap is
// well above the site's foreseeable scale). The custom XML route exists so we
// can emit the `image:` and `news:` namespaces, which the built-in
// MetadataRoute.Sitemap helper does not support.
// Dynamic, not ISR: prerendering this at build time opens DB connections that
// keep the `next build` process alive (idle sockets) and stall the in-app
// updater. Rendered per-request; underlying queries are cached via
// unstable_cache, so it stays cheap and reflects live content.
export const dynamic = "force-dynamic";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Google News only ingests entries published within the last 48 hours.
const NEWS_WINDOW_MS = 48 * 60 * 60 * 1000;
// Process-level XML cache (10 min TTL) + single-flight deduplication.
// Bypasses Next.js unstable_cache's 2 MB item cap so large sitemaps never
// rebuild on every bot request.
const SITEMAP_TTL_MS = 10 * 60 * 1000;

let cachedXml: { body: string; expiresAt: number } | null = null;
let inFlight: Promise<string> | null = null;

async function buildSitemapXml(): Promise<string> {
  const [settings, categories, contents] = await Promise.all([
    getSettings(),
    getHeaderCategories(),
    getSitemapContents({ limit: 50_000, offset: 0 }),
  ]);

  const base = settings.SiteUrl;
  const publication = xmlEscape(settings.SiteName);
  const lang = newsLanguage(settings.SiteLanguage);
  const now = new Date();
  const newsCutoff = now.getTime() - NEWS_WINDOW_MS;

  // Listing pages change only when an article in them does — compute latest
  // per category in a single O(N) pass instead of filtering per category.
  let latestOverall: Date | null = null;
  const latestByCat = new Map<string, Date>();
  for (const c of contents) {
    const changed = new Date(c.ModifiedDate ?? c.PublishDate);
    if (!latestOverall || changed > latestOverall) latestOverall = changed;
    const prev = latestByCat.get(c.CatSeo);
    if (!prev || changed > prev) latestByCat.set(c.CatSeo, changed);
  }
  const lastmodTag = (date: Date | null | undefined) =>
    date ? `\n    <lastmod>${toISO(date)}</lastmod>` : "";

  const parts: string[] = [];

  parts.push(
    `  <url>
    <loc>${xmlEscape(base)}</loc>${lastmodTag(latestOverall)}
    <changefreq>hourly</changefreq>
    <priority>1.0</priority>
  </url>`,
  );

  for (const c of categories) {
    parts.push(
      `  <url>
    <loc>${xmlEscape(absoluteUrl(base, `/${c.CatSeo}`))}</loc>${lastmodTag(latestByCat.get(c.CatSeo))}
    <changefreq>hourly</changefreq>
    <priority>0.8</priority>
  </url>`,
    );
  }

  for (const c of contents) {
    const url = absoluteUrl(base, `/${c.CatSeo}/${c.ContentSeo}`);
    const lastMod = new Date(c.ModifiedDate ?? c.PublishDate);
    const publishedAt = new Date(c.PublishDate);
    const isNews = publishedAt.getTime() >= newsCutoff;

    const imageBlock = c.ContentImage
      ? `    <image:image>
      <image:loc>${xmlEscape(absoluteUrl(base, c.ContentImage))}</image:loc>
      <image:title>${xmlEscape(c.ContentTitle)}</image:title>
    </image:image>\n`
      : "";

    const newsBlock = isNews
      ? `    <news:news>
      <news:publication>
        <news:name>${publication}</news:name>
        <news:language>${lang}</news:language>
      </news:publication>
      <news:publication_date>${toISO(publishedAt)}</news:publication_date>
      <news:title>${xmlEscape(c.ContentTitle)}</news:title>
    </news:news>\n`
      : "";

    parts.push(
      `  <url>
    <loc>${xmlEscape(url)}</loc>
    <lastmod>${toISO(lastMod)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
${imageBlock}${newsBlock}  </url>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${parts.join("\n")}
</urlset>`;
}

export async function GET() {
  const now = Date.now();
  let body: string;
  if (cachedXml && cachedXml.expiresAt > now) {
    body = cachedXml.body;
  } else {
    if (!inFlight) {
      inFlight = buildSitemapXml()
        .then((xml) => {
          cachedXml = { body: xml, expiresAt: Date.now() + SITEMAP_TTL_MS };
          return xml;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    body = await inFlight;
  }

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200",
    },
  });
}
