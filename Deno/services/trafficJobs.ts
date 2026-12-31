import { withTransaction } from "../db/denopost_conn.ts";

// Run on a timer, never per scrape. Include only work that is eligible now.
export function sampleTrafficJobs() {
  return withTransaction(async (conn) => {
    await conn.queryArray("SET TRANSACTION READ ONLY");
    await conn.queryArray("SET LOCAL statement_timeout = '500ms'");
    const { rows } = await conn.queryObject<Record<string, number | string>>(`
      SELECT
        COALESCE(EXTRACT(EPOCH FROM now()-(SELECT min(available_at)
          FROM abstract_extraction_jobs WHERE is_current IS TRUE
          AND status='queued' AND available_at<=now())),0)::float8 AS abstract,
        COALESCE(EXTRACT(EPOCH FROM now()-(SELECT min(available_at)
          FROM news_media_jobs WHERE status='pending' AND available_at<=now())),0)::float8 AS media,
        COALESCE(EXTRACT(EPOCH FROM now()-(SELECT min(next_attempt_at)
          FROM contact_notification_jobs WHERE status='pending' AND next_attempt_at<=now())),0)::float8 AS contact,
        COALESCE(EXTRACT(EPOCH FROM now()-(SELECT min(j.available_at)
          FROM import_jobs j JOIN import_batches b ON b.id=j.batch_id
          WHERE j.status='queued' AND j.available_at<=now() AND b.status='draft'
          AND b.expires_at>now() AND b.submitted_at IS NULL)),0)::float8 AS imports,
        COALESCE(EXTRACT(EPOCH FROM (SELECT max(heartbeat_at)
          FROM import_worker_state)),0)::float8 AS import_heartbeat,
        COALESCE(EXTRACT(EPOCH FROM (SELECT max(last_heartbeat_at)
          FROM abstract_extraction_worker_state)),0)::float8 AS abstract_heartbeat`);
    const {
      abstract,
      media,
      contact,
      imports,
      import_heartbeat,
      abstract_heartbeat,
    } = Object.fromEntries(
      Object.entries(rows[0]).map(([key, raw]) => {
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new Error("Invalid worker sample");
        return [key, value];
      }),
    );
    return {
      jobs: { abstract, media, contact, imports },
      heartbeats: { abstract: abstract_heartbeat, imports: import_heartbeat },
    };
  });
}
