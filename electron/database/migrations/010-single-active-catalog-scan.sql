UPDATE catalog_scans
SET status = 'failed', error_code = 'catalog_superseded'
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY account_id
        ORDER BY started_at DESC, rowid DESC
      ) AS running_rank
    FROM catalog_scans
    WHERE scope_type = 'library' AND scope_id = ''
      AND kind = 'full' AND status = 'running'
  ) ranked
  WHERE running_rank > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_scans_one_running_library_full
  ON catalog_scans(account_id)
  WHERE scope_type = 'library' AND scope_id = ''
    AND kind = 'full' AND status = 'running';
