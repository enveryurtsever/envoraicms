/**
 * Standalone single-process ingest worker.
 *
 * Runs the 60s automation loop (scheduled article activation, pending article
 * draft expansion, and due cron jobs) completely outside the Next.js web
 * workers so CPU/memory-heavy image encoding, AI calls, and HTML scraping
 * never block SSR responses or trigger PM2 web restarts.
 *
 * Run via PM2 (`deploy/ecosystem.config.js`) or manually:
 *   npm run ingest:worker
 */
import dotenv from "dotenv";

// Load env BEFORE importing DB/ingest modules (static ESM imports are hoisted
// above top-level code, which would otherwise initialize lib/db before dotenv).
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env", override: false });

const TICK_INTERVAL_MS = 60_000;
const INITIAL_DELAY_MS = 5_000;

async function main(): Promise<void> {
  const [
    { sql },
    { activateScheduledArticles, drainPendingArticleQueues },
    { runDueCronJobs },
  ] = await Promise.all([
    import("../lib/db"),
    import("../lib/ingest/activator"),
    import("../lib/ingest/run-due-jobs"),
  ]);

  let shuttingDown = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;

  async function tick(): Promise<void> {
    if (shuttingDown || running) return;
    running = true;
    try {
      try {
        await activateScheduledArticles();
      } catch (e) {
        console.error("[ingest-worker] activator failed:", e);
      }

      if (shuttingDown) return;

      try {
        await drainPendingArticleQueues();
      } catch (e) {
        console.error("[ingest-worker] drain failed:", e);
      }

      if (shuttingDown) return;

      try {
        await runDueCronJobs();
      } catch (e) {
        console.error("[ingest-worker] runDueCronJobs failed:", e);
      }
    } finally {
      running = false;
      if (!shuttingDown) {
        timer = setTimeout(() => void tick(), TICK_INTERVAL_MS);
      }
    }
  }

  function shutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[ingest-worker] received ${signal}, shutting down...`);
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const wait = () => {
      if (running) {
        setTimeout(wait, 250);
        return;
      }
      void sql.end({ timeout: 5 }).finally(() => process.exit(0));
    };
    wait();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  console.log(`[ingest-worker] started (tick every ${TICK_INTERVAL_MS / 1000}s)`);
  timer = setTimeout(() => void tick(), INITIAL_DELAY_MS);
}

main().catch((err) => {
  console.error("[ingest-worker][fatal]", err);
  process.exit(1);
});
