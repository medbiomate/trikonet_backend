-- Additive migration: preserve existing IDs and payloads in the deployed chat table.
CREATE SCHEMA IF NOT EXISTS medbiomate_api;
CREATE TABLE IF NOT EXISTS medbiomate_api.community_messages (
 id text PRIMARY KEY, group_id text NOT NULL, user_id text NOT NULL,
 payload jsonb NOT NULL, created_at bigint NOT NULL);
CREATE INDEX IF NOT EXISTS community_message_time ON medbiomate_api.community_messages(group_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS medbiomate_api.community_config (community_id text PRIMARY KEY, payload jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS medbiomate_api.community_members (community_id text,user_id text,PRIMARY KEY(community_id,user_id));
CREATE TABLE IF NOT EXISTS medbiomate_api.community_votes (message_id text,voter_id text,kind text,author_id text,created_at timestamptz DEFAULT now(),PRIMARY KEY(message_id,voter_id,kind));
CREATE TABLE IF NOT EXISTS medbiomate_api.community_reports (message_id text,reporter_id text,weight int NOT NULL,reason text,created_at timestamptz DEFAULT now(),PRIMARY KEY(message_id,reporter_id));
CREATE TABLE IF NOT EXISTS medbiomate_api.community_strikes (id bigserial PRIMARY KEY,user_id text NOT NULL,reason text,message_id text,created_at timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS community_strike_user ON medbiomate_api.community_strikes(user_id,created_at);
CREATE TABLE IF NOT EXISTS medbiomate_api.community_mutes (user_id text PRIMARY KEY,until_at timestamptz,reason text,banned boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS medbiomate_api.blocked_words (word text PRIMARY KEY,lang text,kind text CHECK(kind IN ('bad','scam')),created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS medbiomate_api.allowed_terms (term text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS medbiomate_api.licence_verifications (id bigserial PRIMARY KEY,user_id text,licence text,file_url text,status text DEFAULT 'pending',reviewed_by text,reviewed_at timestamptz,reason text);
CREATE TABLE IF NOT EXISTS medbiomate_api.user_privacy (user_id text PRIMARY KEY,payload jsonb NOT NULL DEFAULT '{"photo":"communities","showExperience":true,"showLicence":true,"showStats":true}');
CREATE TABLE IF NOT EXISTS medbiomate_api.community_trust (user_id text,community_id text,trust_level text DEFAULT 'newMember',assigned_role text,photo_reported boolean DEFAULT false,PRIMARY KEY(user_id,community_id));
CREATE TABLE IF NOT EXISTS medbiomate_api.community_photo_reports (user_id text,reporter_id text,reason text,created_at timestamptz DEFAULT now(),PRIMARY KEY(user_id,reporter_id));
CREATE TABLE IF NOT EXISTS medbiomate_api.community_point_awards (event_id text PRIMARY KEY,user_id text,amount int NOT NULL,reason text,created_at timestamptz DEFAULT now(),delivered_at timestamptz);
CREATE INDEX IF NOT EXISTS community_points_day ON medbiomate_api.community_point_awards(user_id,created_at);
-- Preserve the fourth group's conversations while making it the general Community.
UPDATE medbiomate_api.community_messages SET group_id='community',payload=jsonb_set(payload,'{group}','"community"') WHERE group_id='lab-tech';
-- Seed once so later admin removals survive restarts and deployments.
WITH seed AS (INSERT INTO medbiomate_api.community_config VALUES('__allowlist_seed_v1','{}') ON CONFLICT DO NOTHING RETURNING 1)
INSERT INTO medbiomate_api.allowed_terms(term) SELECT term FROM (VALUES ('breast cancer screening'),('breast'),('sex hormone'),('anal fissure'),('penile'),('rectal'),('STD clinic')) terms(term) WHERE EXISTS(SELECT 1 FROM seed) ON CONFLICT DO NOTHING;
WITH seed AS (INSERT INTO medbiomate_api.community_config VALUES('__scam_seed_v1','{}') ON CONFLICT DO NOTHING RETURNING 1)
INSERT INTO medbiomate_api.blocked_words(word,lang,kind) SELECT word,'en','scam' FROM (VALUES ('registration fee'),('visa charge')) words(word) WHERE EXISTS(SELECT 1 FROM seed) ON CONFLICT DO NOTHING;
-- Existing wallet shape, used only for vote/best-answer credits, never for sends.
CREATE TABLE IF NOT EXISTS medbiomate_point_wallets(user_id varchar(191) PRIMARY KEY,payload text NOT NULL);
CREATE TABLE IF NOT EXISTS medbiomate_api.community_ai_reviews(message_id text PRIMARY KEY,status text NOT NULL DEFAULT 'pending',attempts int NOT NULL DEFAULT 0,next_attempt timestamptz NOT NULL DEFAULT now(),failure text);
ALTER TABLE medbiomate_api.licence_verifications ADD COLUMN IF NOT EXISTS file_data bytea;
ALTER TABLE medbiomate_api.licence_verifications ADD COLUMN IF NOT EXISTS file_type text;
CREATE INDEX IF NOT EXISTS community_message_updates ON medbiomate_api.community_messages(group_id,(coalesce((payload->>'updatedAt')::bigint,created_at)),id COLLATE "C");
CREATE TABLE IF NOT EXISTS medbiomate_api.community_pin_suggestions(message_id text PRIMARY KEY,proposer_id text NOT NULL,status text NOT NULL DEFAULT 'pending',created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS community_strike_once ON medbiomate_api.community_strikes(user_id,message_id,reason) WHERE message_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS medbiomate_api.community_attachments(id text PRIMARY KEY,user_id text NOT NULL,community_id text NOT NULL,content bytea NOT NULL,thumbnail text NOT NULL,created_at bigint NOT NULL);
CREATE INDEX IF NOT EXISTS community_attachment_owner ON medbiomate_api.community_attachments(user_id,created_at);
ALTER TABLE medbiomate_api.community_reports ADD COLUMN IF NOT EXISTS resolved boolean NOT NULL DEFAULT false;
-- Owner change, 11 December: the conversation starts with newly published jobs;
-- preserve the watermark across redeployments and keep historical rows for review.
INSERT INTO medbiomate_api.community_config(community_id,payload)
VALUES('__job_feed_start_v1',jsonb_build_object('startAt',(extract(epoch FROM clock_timestamp())*1000)::bigint))
ON CONFLICT(community_id) DO NOTHING;
UPDATE medbiomate_api.community_messages
SET payload=payload||jsonb_build_object('hidden',true,'hiddenReason','Before new-jobs feed','updatedAt',(extract(epoch FROM clock_timestamp())*1000)::bigint)
WHERE payload->>'kind' IN ('job_card','job')
 AND created_at<(SELECT (payload->>'startAt')::bigint FROM medbiomate_api.community_config WHERE community_id='__job_feed_start_v1')
 AND coalesce(payload->>'hidden','false')<>'true';
