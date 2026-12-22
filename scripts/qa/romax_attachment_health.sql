-- Read-only health check of attachment reading. Run as the project owner (SQL editor or psql). Changes nothing,
-- returns identifiers and counts only: never file names, text or secrets. One row per check: 'ok' or 'ALERT'.
-- Meant to be run by the responsible person on a schedule they choose until a real alert channel exists.
WITH checks AS (
 SELECT 'queue: jobs waiting for more than 15 minutes' AS check_name,
        count(*) FILTER (WHERE status='queued' AND created_at < clock_timestamp() - interval '15 minutes') AS n
 FROM romax_extract_private.jobs
 UNION ALL SELECT 'running: leases expired and not released', count(*) FILTER (WHERE status='running' AND lease_until < clock_timestamp())
 FROM romax_extract_private.jobs
 UNION ALL SELECT 'failed or unsupported readings in the last 24 hours',
        count(*) FILTER (WHERE status IN ('failed','unsupported') AND finished_at > clock_timestamp() - interval '24 hours')
 FROM romax_extract_private.jobs
 UNION ALL SELECT 'scanner: infected verdicts in the last 24 hours',
        count(*) FILTER (WHERE verdict='infected' AND scanned_at > clock_timestamp() - interval '24 hours')
 FROM romax_scan_private.receipts
 UNION ALL SELECT 'scanner: signature database older than 48 hours at its last scan',
        count(*) FILTER (WHERE scanned_at = last_scan AND database_published_at < scanned_at - interval '48 hours')
 FROM (SELECT scanned_at, database_published_at, max(scanned_at) OVER () AS last_scan FROM romax_scan_private.receipts) r
 UNION ALL SELECT 'authorization: open but already expired (blocks a new one until revoked)',
        count(*) FILTER (WHERE revoked_at IS NULL AND expires_at < clock_timestamp())
 FROM romax_extract_private.document_authorizations
 UNION ALL SELECT 'authorization: open now (expected only during a test window)',
        count(*) FILTER (WHERE revoked_at IS NULL AND expires_at >= clock_timestamp())
 FROM romax_extract_private.document_authorizations
 UNION ALL SELECT 'switch: organizations with reading enabled (expected 0 outside a test window)',
        count(*) FILTER (WHERE enabled) FROM romax_extract_private.reading_switch
)
SELECT check_name, n, CASE WHEN n = 0 THEN 'ok' ELSE 'ALERT' END AS status FROM checks ORDER BY status DESC, check_name;
