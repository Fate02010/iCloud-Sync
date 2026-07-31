-- Keep the selected layout on each task so interrupted downloads recover to
-- the same location even if the user changes their default later.
ALTER TABLE download_tasks
ADD COLUMN directory_structure TEXT NOT NULL DEFAULT 'year-month'
CHECK (directory_structure IN ('year', 'year-month', 'year-month-day', 'flat'));
