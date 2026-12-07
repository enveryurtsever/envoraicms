/**
 * One-shot tick. Picks up due CronJobs and runs them. Originally invoked by
 * a systemd timer every 10 minutes; now also runnable on demand. The same
 * tick logic is used by scripts/ingest-worker.ts and lib/ingest/scheduler.ts.
 *
 * Run: npm run ingest:runner
 */
import dotenv from "dotenv";

// Load env BEFORE importing DB/ingest modules (static ESM imports are hoisted).
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env", override: false });

async function main(): Promise<void> {
  const [{ sql }, { runDueCronJobs }] = await Promise.all([
    import("../lib/db"),
    import("../lib/ingest/run-due-jobs"),
  ]);

  try {
    await runDueCronJobs();
  } catch (err) {
    console.error("[runner][fatal]", err);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

void main();
