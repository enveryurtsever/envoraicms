// Blocks headless browsers and aggressive non-search scrapers before they
// reach React SSR or PostgreSQL, while explicitly allowlisting legitimate
// search engine crawlers and social link-preview bots.
//
// Disable via BOT_GUARD_ENABLED=false.

const ENABLED = process.env.BOT_GUARD_ENABLED !== "false";

// Legitimate search engines, ad verifiers, and social preview bots.
// Checked first so they are never blocked by headless/UA heuristics.
const ALLOWED_BOT_RE =
  /\b(googlebot|google-inspectiontool|googleother|google-extended|adsbot-google|mediapartners-google|apis-google|storebot-google|feedfetcher-google|bingbot|bingpreview|msnbot|adidxbot|applebot|duckduckbot|yandexbot|yandeximages|yandexnews|yandexmobilebot|baiduspider|slurp|qwantify|seznambot|facebookexternalhit|facebot|twitterbot|linkedinbot|whatsapp|telegrambot|discordbot|slackbot|pinterestbot|redditbot|oai-searchbot|chatgpt-user|perplexitybot)\b/i;

// Headless browser engines, automation frameworks, and aggressive non-search
// scrapers (e.g. Bytespider, PetalBot, raw HTTP libraries).
const BLOCKED_UA_RE =
  /headlesschrome|phantomjs|slimerjs|playwright|puppeteer|selenium|webdriver|cypress|scrapy|bytespider|petalbot|blexbot|mj12bot|dotbot|barkrowler|dataforseobot|yisouspider|sogou|360spider|python-requests|python-urllib|aiohttp|httpx|go-http-client|libwww-perl|lwp-trivial|scrapy|colly|node-fetch|undici|axios\/|curl\/|wget\/|java\/|okhttp/i;

// Public machine-readable endpoints that legitimate tools / monitors may fetch.
const PUBLIC_MACHINE_PATHS = new Set([
  "/robots.txt",
  "/sitemap.xml",
  "/rss.xml",
  "/ads.txt",
  "/llms.txt",
  "/favicon.ico",
]);

export function isBlockedHeadlessOrBot(
  headers: Headers,
  pathname: string,
): boolean {
  if (!ENABLED) return false;
  if (PUBLIC_MACHINE_PATHS.has(pathname)) return false;

  const ua = (headers.get("user-agent") ?? "").trim();
  const secChUa = (headers.get("sec-ch-ua") ?? "").trim();

  // Always allow known search engine & social preview bots.
  if (ua && ALLOWED_BOT_RE.test(ua)) return false;

  // Missing User-Agent on HTML pages is never a real browser.
  if (!ua) return true;

  // Headless Chrome exposes "HeadlessChrome" in Sec-CH-UA even when UA is spoofed.
  if (secChUa && /headlesschrome/i.test(secChUa)) return true;

  // Explicit headless / automation / scraper UA signatures.
  if (BLOCKED_UA_RE.test(ua)) return true;

  // On /search/* (high DB cost), reject browser-spoofing bots that omit
  // Accept-Language (all real browsers send Accept-Language).
  if (
    (pathname === "/search" || pathname.startsWith("/search/")) &&
    !headers.get("accept-language")
  ) {
    return true;
  }

  return false;
}
