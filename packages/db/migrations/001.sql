CREATE TABLE IF NOT EXISTS church (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
 settings jsonb NOT NULL, updated timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS broadcast (
 id uuid PRIMARY KEY, church_id uuid NOT NULL REFERENCES church,
 created timestamptz NOT NULL DEFAULT now(), ended timestamptz,
 state jsonb NOT NULL, cost bigint NOT NULL DEFAULT 0 CHECK (cost>=0),
 reserved bigint NOT NULL DEFAULT 0 CHECK (reserved>=0),
 request_key uuid NOT NULL, UNIQUE(church_id,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS single_active ON broadcast(church_id) WHERE ended IS NULL;
CREATE INDEX IF NOT EXISTS recent ON broadcast(church_id,created DESC);
CREATE TABLE IF NOT EXISTS audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES church,
 actor uuid NOT NULL, action text NOT NULL, resource uuid, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS smoke (ticket uuid PRIMARY KEY, used timestamptz DEFAULT now());

CREATE TABLE IF NOT EXISTS translation_preferences (
 church_id uuid PRIMARY KEY REFERENCES church, data jsonb, last_mode text, last_voice text
);
CREATE TABLE IF NOT EXISTS sermon_plan (
 id uuid PRIMARY KEY, church_id uuid NOT NULL REFERENCES church, data jsonb NOT NULL, updated timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS voice_preview (
 id uuid PRIMARY KEY, church_id uuid NOT NULL REFERENCES church, created timestamptz DEFAULT now(), estimate integer NOT NULL
);
CREATE TABLE IF NOT EXISTS listener_network (
 church_id uuid PRIMARY KEY REFERENCES church, network text NOT NULL, enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS language_preferences (
 church_id uuid REFERENCES church, code text NOT NULL, data jsonb, last_mode text, last_voice text,
 PRIMARY KEY(church_id,code)
);
INSERT INTO language_preferences(church_id,code,data,last_mode,last_voice)
 SELECT church_id,'ru',data,last_mode,last_voice FROM translation_preferences
 ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS local_staff (
 church_id uuid REFERENCES church, role text CHECK(role IN ('admin','broadcaster')),
 salt bytea NOT NULL, verifier bytea NOT NULL, PRIMARY KEY(church_id,role)
);

CREATE TABLE IF NOT EXISTS listener_qr (
 church_id uuid NOT NULL REFERENCES church, target text NOT NULL CHECK (target IN ('local','tailscale')),
 url text NOT NULL, PRIMARY KEY (church_id,target)
);

CREATE TABLE IF NOT EXISTS sermon_options (
 church_id uuid PRIMARY KEY REFERENCES church,
 versions jsonb NOT NULL DEFAULT '[]',
 preferred text NOT NULL DEFAULT 'Auto',
 prepared_id uuid REFERENCES sermon_plan(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS sermon_review_usage (
 id uuid PRIMARY KEY, church_id uuid NOT NULL REFERENCES church,
 created timestamptz NOT NULL DEFAULT now(), estimate integer NOT NULL CHECK (estimate > 0)
);

CREATE TABLE IF NOT EXISTS ai_models (
 church_id uuid PRIMARY KEY REFERENCES church, data jsonb NOT NULL
);

-- Only application-defined event codes and counters. No request or provider payloads.
CREATE TABLE IF NOT EXISTS diagnostic (
 id bigserial PRIMARY KEY, church_id uuid NOT NULL REFERENCES church,
 created timestamptz NOT NULL DEFAULT now(), broadcast_id uuid,
 kind text NOT NULL, detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS diagnostic_recent ON diagnostic(church_id,created DESC,id DESC);
