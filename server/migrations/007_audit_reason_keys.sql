-- 007_audit_reason_keys.sql
-- The audit log's `reason` column carries the shop's own Burmese prose, and it has to stay:
-- it is what the owner greps in the database and what the search box matches (audit.js:40).
-- These two columns ride alongside it so the log can read in the viewer's language:
-- `reason_key` is a stable machine key written by the server whenever the text was authored
-- by code (never when a staff member typed it), `reason_args` holds the JSON values that key
-- needs. Rows before this migration simply have empty columns and keep rendering their prose.
ALTER TABLE audit_logs ADD COLUMN reason_key TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_logs ADD COLUMN reason_args TEXT NOT NULL DEFAULT '';
