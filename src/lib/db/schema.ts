/**
 * Schema, created idempotently on first use. The check constraints are the third safety gate:
 * even a bug in the policy engine and the guardrail cannot book a fee above the maximum,
 * send a second reminder, or confirm without a fee.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS runs (
  id               text PRIMARY KEY,
  created_at       timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL CHECK (status IN ('VALIDATING','REJECTED','RUNNING','COMPLETE')),
  deadline_at      timestamptz,
  hard_stop_at     timestamptz,
  timing           jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary_sent_at  timestamptz,
  source_filename  text,
  error_report     jsonb
);

CREATE TABLE IF NOT EXISTS creators (
  run_id        text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  creator_id    text NOT NULL,
  name          text NOT NULL,
  email         text NOT NULL,
  niche         text NOT NULL DEFAULT '',
  standard_fee  integer NOT NULL CHECK (standard_fee > 0),
  max_fee       integer NOT NULL CHECK (max_fee >= standard_fee),
  PRIMARY KEY (run_id, creator_id)
);

CREATE TABLE IF NOT EXISTS invitations (
  run_id                 text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  invite_id              text NOT NULL,
  creator_id             text NOT NULL,
  campaign               text NOT NULL,
  product                text NOT NULL,
  deliverables           text NOT NULL,
  post_deadline          text NOT NULL,
  manager_email          text NOT NULL,
  stage                  text NOT NULL DEFAULT 'QUEUED',
  outcome                text CHECK (outcome IN ('CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')),
  agreed_fee             integer,
  offered_fee            integer,
  standard_fee_snapshot  integer NOT NULL,
  max_fee_snapshot       integer NOT NULL,
  reminder_count         integer NOT NULL DEFAULT 0,
  clarification_count    integer NOT NULL DEFAULT 0,
  counter_count          integer NOT NULL DEFAULT 0,
  do_not_contact         boolean NOT NULL DEFAULT false,
  escalation_reason      text,
  version                integer NOT NULL DEFAULT 0,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unique_invite PRIMARY KEY (run_id, invite_id),
  CONSTRAINT fee_within_max CHECK (agreed_fee IS NULL OR agreed_fee <= max_fee_snapshot),
  CONSTRAINT offer_within_max CHECK (offered_fee IS NULL OR offered_fee <= max_fee_snapshot),
  CONSTRAINT one_reminder CHECK (reminder_count BETWEEN 0 AND 1),
  CONSTRAINT one_clarification CHECK (clarification_count BETWEEN 0 AND 1),
  CONSTRAINT one_counter CHECK (counter_count BETWEEN 0 AND 1),
  CONSTRAINT confirmed_has_fee CHECK (outcome IS DISTINCT FROM 'CONFIRMED' OR agreed_fee IS NOT NULL),
  CONSTRAINT closed_means_stage CHECK ((outcome IS NULL) = (stage <> 'CLOSED'))
);

CREATE TABLE IF NOT EXISTS messages (
  id                   bigserial PRIMARY KEY,
  run_id               text REFERENCES runs(id) ON DELETE CASCADE,
  invite_id            text,
  direction            text NOT NULL CHECK (direction IN ('IN','OUT')),
  kind                 text NOT NULL,
  from_addr            text,
  to_addr              text,
  subject              text,
  body_text            text,
  provider_message_id  text UNIQUE,
  in_reply_to          text,
  status               text NOT NULL,
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_run_idx ON messages (run_id, created_at);

CREATE TABLE IF NOT EXISTS timers (
  id          bigserial PRIMARY KEY,
  run_id      text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  invite_id   text NOT NULL DEFAULT '*',
  type        text NOT NULL CHECK (type IN ('REMINDER','CUTOFF','HARD_STOP')),
  due_at      timestamptz NOT NULL,
  claimed_at  timestamptz,
  done_at     timestamptz,
  cancelled   boolean NOT NULL DEFAULT false,
  CONSTRAINT one_timer_per_type UNIQUE (run_id, invite_id, type)
);
CREATE INDEX IF NOT EXISTS timers_due_idx ON timers (due_at) WHERE done_at IS NULL AND NOT cancelled;

CREATE TABLE IF NOT EXISTS events (
  id         bigserial PRIMARY KEY,
  run_id     text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  invite_id  text,
  at         timestamptz NOT NULL DEFAULT now(),
  type       text NOT NULL,
  rule       text,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS events_run_idx ON events (run_id, at);

-- Step 7: threading and test-delivery bookkeeping (idempotent for existing databases).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS rfc_message_id text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_to text;

-- Manager decisions on escalations. The outcome stays ESCALATED (that is what the summary reported);
-- the decision and the fee the manager approved are recorded next to it.
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS resolved_fee integer;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS resolution_note text;
DO $$ BEGIN
  ALTER TABLE invitations ADD CONSTRAINT resolution_valid CHECK (
    (resolution IS NULL AND resolved_fee IS NULL AND resolved_at IS NULL)
    OR (resolution = 'APPROVED' AND outcome = 'ESCALATED' AND resolved_fee > 0 AND resolved_fee <= max_fee_snapshot AND resolved_at IS NOT NULL)
    OR (resolution = 'DECLINED' AND outcome = 'ESCALATED' AND resolved_fee IS NULL AND resolved_at IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- v3 mail layer: idempotent PENDING-first sends, raw inbound text, retry counts.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sequence integer NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS body_raw text;
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS messages_out_once ON messages (run_id, (coalesce(invite_id, '-')), kind, (lower(coalesce(to_addr, ''))), sequence) WHERE direction = 'OUT';
EXCEPTION WHEN others THEN RAISE NOTICE 'messages_out_once not created: %', SQLERRM;
END $$;
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS messages_rfc_id_once ON messages (rfc_message_id, direction) WHERE rfc_message_id IS NOT NULL;
EXCEPTION WHEN others THEN RAISE NOTICE 'messages_rfc_id_once not created: %', SQLERRM;
END $$;

-- v3 conversation log: per-run sequence numbers, run-less system entries (unmatched mail, poll errors), append-only.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS event_seq bigint NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN IF NOT EXISTS seq bigint;
ALTER TABLE events ALTER COLUMN run_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS events_run_seq_idx ON events (run_id, seq);
CREATE OR REPLACE FUNCTION events_append_only() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'events is append-only: % is not allowed', TG_OP;
END $fn$ LANGUAGE plpgsql;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'events_no_update_delete') THEN
    CREATE TRIGGER events_no_update_delete BEFORE UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION events_append_only();
  END IF;
END $$;

-- v3 policy additions: info answers (max 2) and escalation categories.
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS info_answer_count integer NOT NULL DEFAULT 0;
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS escalation_category text;
DO $$ BEGIN
  ALTER TABLE invitations ADD CONSTRAINT info_answer_cap CHECK (info_answer_count BETWEEN 0 AND 2);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Step 9: emails and log entries are timestamped with the real clock (not the transaction start), so the conversation
-- log reads in the order things happened inside one transaction (reply received, understood, decided, email written, sent).
ALTER TABLE messages ALTER COLUMN created_at SET DEFAULT clock_timestamp();
ALTER TABLE events ALTER COLUMN at SET DEFAULT clock_timestamp();

-- Google OAuth: the connected Gmail account. The refresh token is stored encrypted (AES-256-GCM).
CREATE TABLE IF NOT EXISTS mail_accounts (
  provider           text PRIMARY KEY,
  email              text NOT NULL,
  refresh_token_enc  text NOT NULL,
  scope              text,
  connected_at       timestamptz NOT NULL DEFAULT now(),
  last_error         text,
  last_error_at      timestamptz
);

-- Invitation sending is claimed with a short lease instead of a row lock held across the model call and SMTP.
ALTER TABLE invitations ADD COLUMN IF NOT EXISTS send_claimed_at timestamptz;
`;
