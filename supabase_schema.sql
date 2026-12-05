-- Kyoka Quest — Complete Supabase Schema (Idempotent & Safe to Run Multiple Times)
-- Paste this entire file into Supabase -> SQL Editor -> New Query -> Run

CREATE TABLE IF NOT EXISTS public.bot_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.quests (
	quest_id TEXT PRIMARY KEY,
	quest_name TEXT NOT NULL,
	app_name TEXT NOT NULL,
	task_types TEXT NOT NULL,
	status TEXT NOT NULL,
	attempts INTEGER NOT NULL DEFAULT 0,
	enrolled_at TEXT,
	completed_at TEXT,
	last_error TEXT,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quests_status ON public.quests (status);
CREATE INDEX IF NOT EXISTS idx_quests_updated_at ON public.quests (updated_at DESC);

CREATE TABLE IF NOT EXISTS public.cycle_logs (
	id BIGINT PRIMARY KEY,
	started_at TEXT NOT NULL,
	finished_at TEXT,
	quests_found INTEGER NOT NULL DEFAULT 0,
	quests_completed INTEGER NOT NULL DEFAULT 0,
	quests_failed INTEGER NOT NULL DEFAULT 0,
	status TEXT NOT NULL,
	summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cycle_logs_id_desc ON public.cycle_logs (id DESC);

CREATE TABLE IF NOT EXISTS public.user_configs (
	discord_user_id TEXT PRIMARY KEY,
	token_enc TEXT NOT NULL,
	discord_username TEXT,
	auto_run INTEGER NOT NULL DEFAULT 1,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_wallets (
	discord_user_id TEXT PRIMARY KEY,
	address TEXT NOT NULL,
	private_key_enc TEXT NOT NULL,
	balance_wei TEXT NOT NULL DEFAULT '0',
	balance_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.crypto_sweeps (
	tx_hash TEXT PRIMARY KEY,
	discord_user_id TEXT NOT NULL,
	from_address TEXT NOT NULL,
	to_address TEXT NOT NULL,
	amount_wei TEXT NOT NULL,
	amount_native TEXT NOT NULL,
	usd_value DOUBLE PRECISION NOT NULL DEFAULT 0,
	status TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crypto_sweeps_user ON public.crypto_sweeps (discord_user_id);

CREATE TABLE IF NOT EXISTS public.license_keys (
	key_code TEXT PRIMARY KEY,
	plan TEXT NOT NULL,
	duration_hours INTEGER NOT NULL,
	created_by TEXT NOT NULL,
	redeemed_by TEXT,
	redeemed_at TEXT,
	expires_at TEXT,
	tx_ref TEXT,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_license_keys_redeemed_by ON public.license_keys (redeemed_by);

CREATE TABLE IF NOT EXISTS public.user_subscriptions (
	discord_user_id TEXT PRIMARY KEY,
	plan TEXT NOT NULL,
	expires_at TEXT NOT NULL,
	key_code TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

-- Ensure PostgREST roles can access all tables and refresh schema cache immediately
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
NOTIFY pgrst, 'reload schema';
