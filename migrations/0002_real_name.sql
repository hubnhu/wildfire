-- The admin's own name for the applicant. It starts as the name they submitted and is kept separately from then on.
ALTER TABLE applications ADD COLUMN real_name TEXT;
UPDATE applications SET real_name = COALESCE(original_name, name);
