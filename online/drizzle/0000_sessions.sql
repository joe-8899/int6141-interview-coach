CREATE TABLE IF NOT EXISTS interview_sessions (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL, lock_id TEXT, lock_until INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS interview_sessions_owner ON interview_sessions(visitor,expires);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS interview_usage (bucket TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0);
