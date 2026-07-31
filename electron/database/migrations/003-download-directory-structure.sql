-- Account-scoped download directory layout. Existing rows receive the documented
-- year/month default so upgrading does not change where future downloads land.
ALTER TABLE account_settings
ADD COLUMN directory_structure TEXT NOT NULL DEFAULT 'year-month'
CHECK (directory_structure IN ('year', 'year-month', 'year-month-day', 'flat'));
