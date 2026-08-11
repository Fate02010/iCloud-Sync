-- Keep only the newest nonterminal sync run per account before enforcing ownership.
-- Version: 11

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY account_id
      ORDER BY started_at DESC, id DESC
    ) AS active_rank
  FROM sync_runs
  WHERE status IN ('scanning', 'awaiting_confirmation', 'syncing', 'paused')
)
UPDATE sync_runs
SET status = 'cancelled',
    finished_at = COALESCE(finished_at, datetime('now')),
    error_code = 'sync:superseded_active_run',
    error_summary = NULL
WHERE id IN (SELECT id FROM ranked WHERE active_rank > 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_runs_one_nonterminal_per_account
  ON sync_runs(account_id)
  WHERE status IN ('scanning', 'awaiting_confirmation', 'syncing', 'paused');
