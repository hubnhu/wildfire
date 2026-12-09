-- Portable SQL only. Times are ISO 8601 UTC text; ids are random text.
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  submitted_at TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  applicant_status TEXT NOT NULL,
  project TEXT NOT NULL,
  time TEXT NOT NULL,
  work TEXT NOT NULL,
  why TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  resume_name TEXT NOT NULL,
  resume_size INTEGER NOT NULL,
  resume_key TEXT,
  status TEXT NOT NULL,
  notified_at TEXT,
  -- Corrections keep only the submitted value and the latest one: original_* is NULL until that field is corrected.
  original_name TEXT,
  original_contact TEXT,
  original_applicant_status TEXT,
  original_time TEXT,
  edited_at TEXT,
  edited_by TEXT,
  -- Where the applicant actually ended up; the project and roles applied for are never changed.
  joined_project TEXT,
  joined_role TEXT
);
CREATE INDEX applications_submitted_at ON applications (submitted_at);
CREATE INDEX applications_contact ON applications (contact);

CREATE TABLE application_roles (
  application_id TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (application_id, role)
);

CREATE TABLE status_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX status_events_application ON status_events (application_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  -- Deleting a note hides it; the row goes when its application is deleted.
  deleted_at TEXT,
  deleted_by TEXT
);
CREATE INDEX notes_application ON notes (application_id);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (provider, subject)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
