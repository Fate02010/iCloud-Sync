ALTER TABLE photo_index ADD COLUMN remote_deleted_at TEXT;

DELETE FROM download_items
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY task_id, photo_index_id
        ORDER BY
          CASE status
            WHEN 'completed' THEN 0
            WHEN 'downloading' THEN 1
            WHEN 'pending' THEN 2
            ELSE 3
          END,
          updated_at DESC,
          created_at DESC,
          id DESC
      ) AS duplicate_rank
    FROM download_items
  ) ranked
  WHERE duplicate_rank > 1
);

UPDATE download_tasks
SET total_files = (
      SELECT COUNT(*) FROM download_items WHERE task_id = download_tasks.id
    ),
    completed_files = (
      SELECT COUNT(*) FROM download_items
      WHERE task_id = download_tasks.id AND status = 'completed'
    ),
    failed_files = (
      SELECT COUNT(*) FROM download_items
      WHERE task_id = download_tasks.id AND status = 'failed'
    ),
    total_bytes = COALESCE((
      SELECT SUM(photo_index.file_size)
      FROM download_items
      JOIN photo_index ON photo_index.id = download_items.photo_index_id
      WHERE download_items.task_id = download_tasks.id
    ), 0),
    downloaded_bytes = COALESCE((
      SELECT SUM(photo_index.file_size)
      FROM download_items
      JOIN photo_index ON photo_index.id = download_items.photo_index_id
      WHERE download_items.task_id = download_tasks.id
        AND download_items.status = 'completed'
    ), 0),
    updated_at = datetime('now');

CREATE UNIQUE INDEX IF NOT EXISTS idx_download_items_task_photo
  ON download_items(task_id, photo_index_id);
