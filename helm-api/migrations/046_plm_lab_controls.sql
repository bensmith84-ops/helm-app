-- PLM lab results: blank/reference treatments (e.g. a water control in malodor
-- tests) are kept with the report but aren't products.
ALTER TABLE plm_lab_samples ADD COLUMN IF NOT EXISTS is_control boolean NOT NULL DEFAULT false;
