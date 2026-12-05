import * as crypto from 'node:crypto';
import * as dns from 'node:dns';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import {
	defaultStatusGateConfig,
	type StatusGateConfig,
} from './bioGate';
import { defaultRpcConfig, type RpcConfig } from './rpc';
import { defaultVcConfig, type VcConfig } from './voice';

export interface QuestRecord {
	quest_id: string;
	quest_name: string;
	app_name: string;
	task_types: string[];
	status: 'pending' | 'in_progress' | 'completed' | 'failed';
	attempts: number;
	enrolled_at: string | null;
	completed_at: string | null;
	last_error: string | null;
	updated_at: string;
}

export interface CycleLogRecord {
	id?: number;
	started_at: string;
	finished_at: string | null;
	quests_found: number;
	quests_completed: number;
	quests_failed: number;
	status: 'running' | 'completed' | 'error';
	summary: string;
}

export interface UserConfigSummary {
	discord_user_id: string;
	discord_username: string | null;
	auto_run: boolean;
	updated_at: string;
}

interface StoredUserConfig {
	discord_user_id: string;
	token_enc: string;
	discord_username: string | null;
	auto_run: number;
	updated_at: string;
}

export interface BotStats {
	bot_name: string;
	total_cycles: number;
	total_quests_completed: number;
	total_quests_failed: number;
	configured_accounts: number;
	last_user_id: string | null;
	last_username: string | null;
	last_cycle_at: string | null;
	started_at: string;
	db_engine: 'sqlite' | 'json';
	db_path: string;
}

export interface UserWalletRecord {
	discord_user_id: string;
	address: string;
	private_key_enc: string;
	balance_wei: string;
	balance_usd: number;
	created_at: string;
	updated_at: string;
}

export interface CryptoSweepRecord {
	tx_hash: string;
	discord_user_id: string;
	from_address: string;
	to_address: string;
	amount_wei: string;
	amount_native: string;
	usd_value: number;
	status: string;
	created_at: string;
}

export interface LicenseKeyRecord {
	key_code: string;
	plan: 'free_24h' | 'premium_7d' | 'premium_30d';
	duration_hours: number;
	created_by: string;
	redeemed_by: string | null;
	redeemed_at: string | null;
	expires_at: string | null;
	tx_ref: string | null;
	created_at: string;
}

export interface UserSubscriptionRecord {
	discord_user_id: string;
	plan: 'free' | 'premium';
	expires_at: string;
	key_code: string;
	updated_at: string;
}

export interface KeepOnlineConfig {
	enabled: boolean;
	status: 'online' | 'idle' | 'dnd';
	expiresAt: string;
	updatedAt: string;
}

export interface ResellerServerConfig {
	guildId: string;
	ownerId: string;
	price7dUsd: number;
	price1mUsd: number;
	freeTag: string;
	ltcAddress: string;
	botName?: string;
	mediaUrl?: string;
	serverName?: string;
	updatedAt: string;
}

export interface TicketRecord {
	ticketId: string;
	channelId: string;
	guildId: string;
	userId: string;
	plan: 'premium_7d' | 'premium_30d' | 'support';
	priceUsd: number;
	ltcAddress: string;
	resellerId: string | null;
	status: 'open' | 'paid' | 'closed';
	txid?: string;
	keyCode?: string;
	createdAt: string;
	updatedAt: string;
}

interface JsonStoreShape {
	bot_state: Record<string, string>;
	quests: Record<string, QuestRecord>;
	cycle_logs: CycleLogRecord[];
	user_configs: Record<string, StoredUserConfig>;
	user_wallets?: Record<string, UserWalletRecord>;
	crypto_sweeps?: Record<string, CryptoSweepRecord>;
	license_keys?: Record<string, LicenseKeyRecord>;
	user_subscriptions?: Record<string, UserSubscriptionRecord>;
}

function deriveSecretKey(): Buffer {
	const raw =
		process.env.TOKEN_SECRET ||
		process.env.TOKEN ||
		process.env.DISCORD_TOKEN ||
		'kyoka-quest-local-secret';
	return crypto.createHash('sha256').update(raw).digest();
}

function encryptSecret(plain: string): string {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', deriveSecretKey(), iv);
	const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(payload: string): string | null {
	if (!payload) return null;
	if (!payload.startsWith('enc:v1:')) return payload;
	const parts = payload.split(':');
	if (parts.length !== 5) return null;
	const iv = Buffer.from(parts[2], 'base64');
	const tag = Buffer.from(parts[3], 'base64');
	const data = Buffer.from(parts[4], 'base64');
	const candidateSeeds = Array.from(
		new Set(
			[
				process.env.TOKEN_SECRET,
				process.env.TOKEN,
				process.env.DISCORD_TOKEN,
				'kyoka-quest-local-secret',
			].filter((v): v is string => Boolean(v && v.trim())),
		),
	);
	for (const seed of candidateSeeds) {
		try {
			const key = crypto.createHash('sha256').update(seed).digest();
			const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
			decipher.setAuthTag(tag);
			return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
		} catch {
			// Try next candidate key
		}
	}
	return null;
}

function deriveWalletSecretKey(): Buffer {
	const seed =
		process.env.WALLET_ENCRYPTION_KEY ||
		process.env.ENCRYPTION_KEY ||
		process.env.TOKEN_SECRET ||
		process.env.TOKEN ||
		'kyoka-quest-wallet-fallback-key';
	return crypto.createHash('sha256').update(`wallet:${seed}`).digest();
}

function encryptWalletPrivateKey(plain: string): string {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', deriveWalletSecretKey(), iv);
	const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `w1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptWalletPrivateKey(payload: string): string | null {
	if (!payload || !payload.startsWith('w1:')) return null;
	const parts = payload.split(':');
	if (parts.length !== 4) return null;
	try {
		const iv = Buffer.from(parts[1], 'base64');
		const tag = Buffer.from(parts[2], 'base64');
		const data = Buffer.from(parts[3], 'base64');
		const decipher = crypto.createDecipheriv('aes-256-gcm', deriveWalletSecretKey(), iv);
		decipher.setAuthTag(tag);
		return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
	} catch {
		return null;
	}
}

export class KyokaDatabase {
	public readonly dbPath: string;
	public readonly backupJsonPath: string;
	public engine: 'sqlite' | 'json' = 'sqlite';
	public pgEnabled = false;
	public pgMode: 'none' | 'pg' | 'supabase_rest' = 'none';
	public pgError: string | null = null;
	private sqliteDb: any = null;
	private pgPool: any = null;
	private supabaseRestUrl: string | null = null;
	private supabaseRestKey: string | null = null;
	private pgPending = new Set<Promise<void>>();
	private cloudSyncTimer: NodeJS.Timeout | null = null;
	private initialized = false;
	private jsonData: JsonStoreShape = {
		bot_state: {},
		quests: {},
		cycle_logs: [],
		user_configs: {},
	};

	constructor(customPath?: string) {
		const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
		this.dbPath = customPath || process.env.DB_PATH || path.join(dataDir, 'kyoka-quest.db');
		const dir = path.dirname(this.dbPath);
		fs.mkdirSync(dir, { recursive: true });
		this.backupJsonPath = `${this.dbPath}.json`;
	}

	async init(): Promise<void> {
		try {
			const sqliteMod = await import('node:sqlite');
			this.sqliteDb = new sqliteMod.DatabaseSync(this.dbPath);
			this.sqliteDb.exec('PRAGMA journal_mode = WAL;');
			this.sqliteDb.exec(`
				CREATE TABLE IF NOT EXISTS bot_state (
					key TEXT PRIMARY KEY,
					value TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS quests (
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
				CREATE TABLE IF NOT EXISTS cycle_logs (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					started_at TEXT NOT NULL,
					finished_at TEXT,
					quests_found INTEGER NOT NULL DEFAULT 0,
					quests_completed INTEGER NOT NULL DEFAULT 0,
					quests_failed INTEGER NOT NULL DEFAULT 0,
					status TEXT NOT NULL,
					summary TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS user_configs (
					discord_user_id TEXT PRIMARY KEY,
					token_enc TEXT NOT NULL,
					discord_username TEXT,
					auto_run INTEGER NOT NULL DEFAULT 1,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS user_wallets (
					discord_user_id TEXT PRIMARY KEY,
					address TEXT NOT NULL,
					private_key_enc TEXT NOT NULL,
					balance_wei TEXT NOT NULL DEFAULT '0',
					balance_usd REAL NOT NULL DEFAULT 0,
					created_at TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS crypto_sweeps (
					tx_hash TEXT PRIMARY KEY,
					discord_user_id TEXT NOT NULL,
					from_address TEXT NOT NULL,
					to_address TEXT NOT NULL,
					amount_wei TEXT NOT NULL,
					amount_native TEXT NOT NULL,
					usd_value REAL NOT NULL DEFAULT 0,
					status TEXT NOT NULL,
					created_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS license_keys (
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
				CREATE TABLE IF NOT EXISTS user_subscriptions (
					discord_user_id TEXT PRIMARY KEY,
					plan TEXT NOT NULL,
					expires_at TEXT NOT NULL,
					key_code TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
			`);
			this.engine = 'sqlite';
		} catch {
			this.engine = 'json';
			this.loadJsonFromDisk();
		}

		// Connect to PostgreSQL (e.g. Supabase DATABASE_URL) if configured and hydrate local cache
		await this.initPostgresIfConfigured();

		// Optionally restore snapshot from GitHub Gist if local DB is fresh (helpful on Render ephemeral disks)
		if (this.getIntSetting('total_cycles', 0) === 0 && this.listUserConfigs().length === 0) {
			await this.restoreFromCloudIfConfigured();
		}

		const now = new Date().toISOString();
		if (!this.getSetting('bot_name')) {
			this.setSetting('bot_name', 'Kyoka Quest');
		}
		if (!this.getSetting('started_at')) {
			this.setSetting('started_at', now);
		}
		this.setSetting('last_boot_at', now);
		this.initialized = true;
		this.writeJsonSnapshot();
	}

	private pgExec(sql: string, params: any[] = []): void {
		if (this.pgPool) {
			const p = Promise.resolve(this.pgPool.query(sql, params))
				.then(() => {})
				.catch((err: any) => {
					console.warn('[Kyoka DB] PostgreSQL write error:', err?.message || err);
				})
				.finally(() => {
					this.pgPending.delete(p);
				});
			this.pgPending.add(p);
		}
		if (this.pgMode === 'supabase_rest' && this.supabaseRestUrl && this.supabaseRestKey) {
			const p = this.syncSupabaseRestFromSql(sql, params)
				.catch((err: any) => {
					console.warn('[Kyoka DB] Supabase REST write error:', err?.message || err);
				})
				.finally(() => {
					this.pgPending.delete(p);
				});
			this.pgPending.add(p);
		}
	}

	private async supabaseRestFetch(
		pathAndQuery: string,
		init: RequestInit = {},
	): Promise<Response> {
		if (!this.supabaseRestUrl || !this.supabaseRestKey) {
			throw new Error('Supabase REST not configured');
		}
		const url = `${this.supabaseRestUrl}/rest/v1/${pathAndQuery.replace(/^\/+/, '')}`;
		return fetch(url, {
			...init,
			headers: {
				apikey: this.supabaseRestKey,
				Authorization: `Bearer ${this.supabaseRestKey}`,
				'Content-Type': 'application/json',
				...(init.headers || {}),
			},
		});
	}

	private async syncSupabaseRestFromSql(sql: string, params: any[]): Promise<void> {
		const norm = sql.replace(/\s+/g, ' ').trim();
		const lower = norm.toLowerCase();

		if (lower.startsWith('delete from user_configs where discord_user_id')) {
			await this.supabaseRestFetch(
				`user_configs?discord_user_id=eq.${encodeURIComponent(String(params[0]))}`,
				{ method: 'DELETE' },
			);
			return;
		}
		if (lower === 'delete from quests') {
			await this.supabaseRestFetch('quests?quest_id=neq.__none__', { method: 'DELETE' });
			return;
		}
		if (lower === 'delete from cycle_logs') {
			await this.supabaseRestFetch('cycle_logs?id=gte.0', { method: 'DELETE' });
			return;
		}
		if (lower.startsWith('insert into bot_state')) {
			await this.supabaseRestFetch('bot_state?on_conflict=key', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({ key: params[0], value: params[1], updated_at: params[2] }),
			});
			return;
		}
		if (lower.startsWith('insert into quests')) {
			await this.supabaseRestFetch('quests?on_conflict=quest_id', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					quest_id: params[0],
					quest_name: params[1],
					app_name: params[2],
					task_types: params[3],
					status: params[4],
					attempts: params[5],
					enrolled_at: params[6],
					completed_at: params[7],
					last_error: params[8],
					updated_at: params[9],
				}),
			});
			return;
		}
		if (lower.startsWith('insert into cycle_logs')) {
			await this.supabaseRestFetch('cycle_logs?on_conflict=id', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					id: params[0],
					started_at: params[1],
					finished_at: params[2],
					quests_found: params[3],
					quests_completed: params[4],
					quests_failed: params[5],
					status: params[6],
					summary: params[7],
				}),
			});
			return;
		}
		if (lower.startsWith('update cycle_logs')) {
			await this.supabaseRestFetch(`cycle_logs?id=eq.${encodeURIComponent(String(params[6]))}`, {
				method: 'PATCH',
				body: JSON.stringify({
					finished_at: params[0],
					quests_found: params[1],
					quests_completed: params[2],
					quests_failed: params[3],
					status: params[4],
					summary: params[5],
				}),
			});
			return;
		}
		if (lower.startsWith('insert into user_configs')) {
			await this.supabaseRestFetch('user_configs?on_conflict=discord_user_id', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					discord_user_id: params[0],
					token_enc: params[1],
					discord_username: params[2],
					auto_run: params[3],
					updated_at: params[4],
				}),
			});
			return;
		}
		if (lower.startsWith('insert into user_wallets')) {
			await this.supabaseRestFetch('user_wallets?on_conflict=discord_user_id', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					discord_user_id: params[0],
					address: params[1],
					private_key_enc: params[2],
					balance_wei: params[3],
					balance_usd: params[4],
					created_at: params[5],
					updated_at: params[6],
				}),
			});
			return;
		}
		if (lower.startsWith('update user_wallets')) {
			await this.supabaseRestFetch(
				`user_wallets?discord_user_id=eq.${encodeURIComponent(String(params[3]))}`,
				{
					method: 'PATCH',
					body: JSON.stringify({
						balance_wei: params[0],
						balance_usd: params[1],
						updated_at: params[2],
					}),
				},
			);
			return;
		}
		if (lower.startsWith('insert into crypto_sweeps')) {
			await this.supabaseRestFetch('crypto_sweeps?on_conflict=tx_hash', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					tx_hash: params[0],
					discord_user_id: params[1],
					from_address: params[2],
					to_address: params[3],
					amount_wei: params[4],
					amount_native: params[5],
					usd_value: params[6],
					status: params[7],
					created_at: params[8],
				}),
			});
			return;
		}
		if (lower.startsWith('insert into license_keys')) {
			await this.supabaseRestFetch('license_keys?on_conflict=key_code', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					key_code: params[0],
					plan: params[1],
					duration_hours: params[2],
					created_by: params[3],
					redeemed_by: params[4],
					redeemed_at: params[5],
					expires_at: params[6],
					tx_ref: params[7],
					created_at: params[8],
				}),
			});
			return;
		}
		if (lower.startsWith('update license_keys')) {
			await this.supabaseRestFetch(
				`license_keys?key_code=eq.${encodeURIComponent(String(params[3]))}`,
				{
					method: 'PATCH',
					body: JSON.stringify({
						redeemed_by: params[0],
						redeemed_at: params[1],
						expires_at: params[2],
					}),
				},
			);
			return;
		}
		if (lower.startsWith('insert into user_subscriptions')) {
			await this.supabaseRestFetch('user_subscriptions?on_conflict=discord_user_id', {
				method: 'POST',
				headers: { Prefer: 'resolution=merge-duplicates' },
				body: JSON.stringify({
					discord_user_id: params[0],
					plan: params[1],
					expires_at: params[2],
					key_code: params[3],
					updated_at: params[4],
				}),
			});
		}
	}

	async flushPostgres(): Promise<void> {
		if (this.pgPending.size === 0) return;
		await Promise.allSettled(Array.from(this.pgPending));
	}

	private async initPostgresIfConfigured(): Promise<void> {
		const rawCandidates = [
			process.env.DATABASE_URL,
			process.env.POSTGRES_URL,
			process.env.POSTGRESQL_URL,
			process.env.SUPABASE_DATABASE_URL,
			process.env.SUPABASE_DB_URL,
			process.env.SUPABASE_URL,
		]
			.map((v) => (v || '').trim())
			.filter(Boolean);
		const pgUrl =
			rawCandidates.find((v) => /^postgres(?:ql)?:\/\//i.test(v)) || rawCandidates[0] || '';
		if (!pgUrl) {
			await this.initSupabaseRestIfConfigured();
			if (!this.pgEnabled) {
				console.warn(
					'[Kyoka DB] DATABASE_URL not set — using local storage only. Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (IPv4 HTTPS) or Session Pooler DATABASE_URL for permanent Supabase persistence!',
				);
			}
			return;
		}
		if (!/^postgres(?:ql)?:\/\//i.test(pgUrl)) {
			await this.initSupabaseRestIfConfigured();
			if (this.pgEnabled) return;
			this.pgError =
				'DATABASE_URL must be a postgresql:// connection string (or set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for IPv4 HTTPS).';
			console.warn(`[Kyoka DB] ${this.pgError}`);
			return;
		}
		try {
			try {
				dns.setDefaultResultOrder('ipv4first');
				(net as any).setDefaultAutoSelectFamilyAttemptTimeout?.(3000);
			} catch {
				// Ignore on older runtimes
			}
			const pgMod: any = await import('pg');
			const PoolCtor = pgMod.Pool || pgMod.default?.Pool;
			if (!PoolCtor) {
				console.warn('[Kyoka DB] pg Pool export unavailable; using local storage.');
				return;
			}
			const isLocal =
				pgUrl.includes('localhost') ||
				pgUrl.includes('127.0.0.1') ||
				pgUrl.includes('sslmode=disable');
			// Strip sslmode from URL when remote so pg respects ssl: { rejectUnauthorized: false } on Supabase poolers
			let normalizedPgUrl = pgUrl;
			if (!isLocal) {
				try {
					const parsed = new URL(pgUrl);
					parsed.searchParams.delete('sslmode');
					normalizedPgUrl = parsed.toString();
				} catch {
					// Keep original URL if URL parser fails
				}
			}
			const pool = new PoolCtor({
				connectionString: normalizedPgUrl,
				ssl: isLocal ? false : { rejectUnauthorized: false },
				max: 5,
				keepAlive: true,
				idleTimeoutMillis: 30_000,
				connectionTimeoutMillis: 15_000,
			});
			pool.on('error', (err: any) => {
				this.pgError = err?.message || String(err);
				console.warn('[Kyoka DB] PostgreSQL pool error:', this.pgError);
			});

			await pool.query(`
				CREATE TABLE IF NOT EXISTS bot_state (
					key TEXT PRIMARY KEY,
					value TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS quests (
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
				CREATE TABLE IF NOT EXISTS cycle_logs (
					id BIGINT PRIMARY KEY,
					started_at TEXT NOT NULL,
					finished_at TEXT,
					quests_found INTEGER NOT NULL DEFAULT 0,
					quests_completed INTEGER NOT NULL DEFAULT 0,
					quests_failed INTEGER NOT NULL DEFAULT 0,
					status TEXT NOT NULL,
					summary TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS user_configs (
					discord_user_id TEXT PRIMARY KEY,
					token_enc TEXT NOT NULL,
					discord_username TEXT,
					auto_run INTEGER NOT NULL DEFAULT 1,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS user_wallets (
					discord_user_id TEXT PRIMARY KEY,
					address TEXT NOT NULL,
					private_key_enc TEXT NOT NULL,
					balance_wei TEXT NOT NULL DEFAULT '0',
					balance_usd REAL NOT NULL DEFAULT 0,
					created_at TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS crypto_sweeps (
					tx_hash TEXT PRIMARY KEY,
					discord_user_id TEXT NOT NULL,
					from_address TEXT NOT NULL,
					to_address TEXT NOT NULL,
					amount_wei TEXT NOT NULL,
					amount_native TEXT NOT NULL,
					usd_value REAL NOT NULL DEFAULT 0,
					status TEXT NOT NULL,
					created_at TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS license_keys (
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
				CREATE TABLE IF NOT EXISTS user_subscriptions (
					discord_user_id TEXT PRIMARY KEY,
					plan TEXT NOT NULL,
					expires_at TEXT NOT NULL,
					key_code TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
			`);

			const [stateRes, questRes, cycleRes, userRes, walletRes, keyRes, subRes] = await Promise.all([
				pool.query('SELECT key, value, updated_at FROM bot_state'),
				pool.query('SELECT * FROM quests'),
				pool.query('SELECT * FROM cycle_logs ORDER BY id DESC LIMIT 50'),
				pool.query('SELECT * FROM user_configs'),
				pool.query('SELECT * FROM user_wallets'),
				pool.query('SELECT * FROM license_keys'),
				pool.query('SELECT * FROM user_subscriptions'),
			]);

			// Hydrate Postgres -> local cache before enabling pgPool write-through
			for (const r of stateRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							'INSERT INTO bot_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
						)
						.run(r.key, r.value, r.updated_at);
				} else {
					this.jsonData.bot_state[r.key] = r.value;
				}
			}

			for (const q of questRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO quests (quest_id, quest_name, app_name, task_types, status, attempts, enrolled_at, completed_at, last_error, updated_at)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
							 ON CONFLICT(quest_id) DO UPDATE SET
								quest_name = excluded.quest_name,
								app_name = excluded.app_name,
								task_types = excluded.task_types,
								status = excluded.status,
								attempts = excluded.attempts,
								enrolled_at = COALESCE(excluded.enrolled_at, quests.enrolled_at),
								completed_at = COALESCE(excluded.completed_at, quests.completed_at),
								last_error = excluded.last_error,
								updated_at = excluded.updated_at`,
						)
						.run(
							q.quest_id,
							q.quest_name,
							q.app_name,
							typeof q.task_types === 'string' ? q.task_types : JSON.stringify(q.task_types ?? []),
							q.status,
							Number(q.attempts ?? 0),
							q.enrolled_at ?? null,
							q.completed_at ?? null,
							q.last_error ?? null,
							q.updated_at,
						);
				} else {
					this.jsonData.quests[q.quest_id] = {
						...q,
						attempts: Number(q.attempts ?? 0),
						task_types: safeParseArray(q.task_types),
					};
				}
			}

			for (const c of cycleRes.rows || []) {
				const cycleId = Number(c.id);
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO cycle_logs (id, started_at, finished_at, quests_found, quests_completed, quests_failed, status, summary)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
							 ON CONFLICT(id) DO NOTHING`,
						)
						.run(
							cycleId,
							c.started_at,
							c.finished_at ?? null,
							Number(c.quests_found ?? 0),
							Number(c.quests_completed ?? 0),
							Number(c.quests_failed ?? 0),
							c.status,
							c.summary,
						);
				} else if (!this.jsonData.cycle_logs.some((existing) => existing.id === cycleId)) {
					this.jsonData.cycle_logs.push({
						id: cycleId,
						started_at: c.started_at,
						finished_at: c.finished_at ?? null,
						quests_found: Number(c.quests_found ?? 0),
						quests_completed: Number(c.quests_completed ?? 0),
						quests_failed: Number(c.quests_failed ?? 0),
						status: c.status,
						summary: c.summary,
					});
				}
			}

			for (const u of userRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO user_configs (discord_user_id, token_enc, discord_username, auto_run, updated_at)
							 VALUES (?, ?, ?, ?, ?)
							 ON CONFLICT(discord_user_id) DO UPDATE SET
								token_enc = excluded.token_enc,
								discord_username = excluded.discord_username,
								auto_run = excluded.auto_run,
								updated_at = excluded.updated_at`,
						)
						.run(
							u.discord_user_id,
							u.token_enc,
							u.discord_username ?? null,
							Number(u.auto_run ?? 1),
							u.updated_at,
						);
				} else {
					this.jsonData.user_configs[u.discord_user_id] = {
						discord_user_id: u.discord_user_id,
						token_enc: u.token_enc,
						discord_username: u.discord_username ?? null,
						auto_run: Number(u.auto_run ?? 1),
						updated_at: u.updated_at,
					};
				}
			}

			for (const w of walletRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO user_wallets (discord_user_id, address, private_key_enc, balance_wei, balance_usd, created_at, updated_at)
							 VALUES (?, ?, ?, ?, ?, ?, ?)
							 ON CONFLICT(discord_user_id) DO UPDATE SET
								address = excluded.address,
								private_key_enc = excluded.private_key_enc,
								balance_wei = excluded.balance_wei,
								balance_usd = excluded.balance_usd,
								updated_at = excluded.updated_at`,
						)
						.run(
							w.discord_user_id,
							w.address,
							w.private_key_enc,
							String(w.balance_wei ?? '0'),
							Number(w.balance_usd ?? 0),
							w.created_at,
							w.updated_at,
						);
				} else {
					this.jsonData.user_wallets = this.jsonData.user_wallets || {};
					this.jsonData.user_wallets[w.discord_user_id] = {
						discord_user_id: w.discord_user_id,
						address: w.address,
						private_key_enc: w.private_key_enc,
						balance_wei: String(w.balance_wei ?? '0'),
						balance_usd: Number(w.balance_usd ?? 0),
						created_at: w.created_at,
						updated_at: w.updated_at,
					};
				}
			}

			for (const k of keyRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO license_keys (key_code, plan, duration_hours, created_by, redeemed_by, redeemed_at, expires_at, tx_ref, created_at)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
							 ON CONFLICT(key_code) DO UPDATE SET
								redeemed_by = excluded.redeemed_by,
								redeemed_at = excluded.redeemed_at,
								expires_at = excluded.expires_at`,
						)
						.run(
							k.key_code,
							k.plan,
							Number(k.duration_hours ?? 24),
							k.created_by,
							k.redeemed_by ?? null,
							k.redeemed_at ?? null,
							k.expires_at ?? null,
							k.tx_ref ?? null,
							k.created_at,
						);
				} else {
					this.jsonData.license_keys = this.jsonData.license_keys || {};
					this.jsonData.license_keys[k.key_code] = {
						key_code: k.key_code,
						plan: k.plan,
						duration_hours: Number(k.duration_hours ?? 24),
						created_by: k.created_by,
						redeemed_by: k.redeemed_by ?? null,
						redeemed_at: k.redeemed_at ?? null,
						expires_at: k.expires_at ?? null,
						tx_ref: k.tx_ref ?? null,
						created_at: k.created_at,
					};
				}
			}

			for (const s of subRes.rows || []) {
				if (this.engine === 'sqlite' && this.sqliteDb) {
					this.sqliteDb
						.prepare(
							`INSERT INTO user_subscriptions (discord_user_id, plan, expires_at, key_code, updated_at)
							 VALUES (?, ?, ?, ?, ?)
							 ON CONFLICT(discord_user_id) DO UPDATE SET
								plan = excluded.plan,
								expires_at = excluded.expires_at,
								key_code = excluded.key_code,
								updated_at = excluded.updated_at`,
						)
						.run(s.discord_user_id, s.plan, s.expires_at, s.key_code, s.updated_at);
				} else {
					this.jsonData.user_subscriptions = this.jsonData.user_subscriptions || {};
					this.jsonData.user_subscriptions[s.discord_user_id] = {
						discord_user_id: s.discord_user_id,
						plan: s.plan,
						expires_at: s.expires_at,
						key_code: s.key_code,
						updated_at: s.updated_at,
					};
				}
			}

			this.pgPool = pool;
			this.pgMode = 'pg';
			this.pgEnabled = true;
			this.pgError = null;
			console.log(
				`[Kyoka DB] PostgreSQL connected (${userRes.rows?.length ?? 0} linked user(s), ${stateRes.rows?.length ?? 0} state key(s))`,
			);
		} catch (err: any) {
			const rawErr = err?.message || String(err);
			await this.initSupabaseRestIfConfigured(pgUrl);
			if (this.pgEnabled) return;
			this.pgError =
				rawErr.includes('ENETUNREACH') || err?.code === 'ENETUNREACH'
					? 'IPv6 unreachable on Render — use Supabase Session Pooler (IPv4) OR set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY'
					: rawErr;
			console.warn(
				`[Kyoka DB] PostgreSQL unavailable (${this.pgError}); using local ${this.engine}.`,
			);
		}
	}

	private async initSupabaseRestIfConfigured(fallbackPgUrl = ''): Promise<void> {
		let restUrl = (
			process.env.SUPABASE_URL ||
			process.env.SUPABASE_PROJECT_URL ||
			''
		)
			.trim()
			.replace(/\/+$/, '');
		if (!restUrl && fallbackPgUrl) {
			const m = /@db\.([a-z0-9]+)\.supabase\.co/i.exec(fallbackPgUrl);
			if (m?.[1]) {
				restUrl = `https://${m[1]}.supabase.co`;
			}
		}
		const restKey = (
			process.env.SUPABASE_SERVICE_ROLE_KEY ||
			process.env.SUPABASE_SECRET_KEY ||
			process.env.SUPABASE_SERVICE_KEY ||
			process.env.SUPABASE_KEY ||
			process.env.SUPABASE_ANON_KEY ||
			process.env.SUPABASE_PUBLISHABLE_KEY ||
			''
		).trim();
		if (!restUrl || !/^https?:\/\//i.test(restUrl) || !restKey) {
			return;
		}
		try {
			this.supabaseRestUrl = restUrl;
			this.supabaseRestKey = restKey;
			const fetchTable = async (name: string, extraQuery = ''): Promise<any[]> => {
				const q = extraQuery ? `${name}?select=*&${extraQuery}` : `${name}?select=*`;
				const r = await this.supabaseRestFetch(q, { method: 'GET' });
				if (!r.ok) {
					const txt = await r.text().catch(() => '');
					if (r.status === 404 || txt.includes('PGRST205') || txt.includes('does not exist')) {
						throw new Error(
							`Supabase table "${name}" missing — paste supabase_schema.sql into Supabase SQL Editor and click Run`,
						);
					}
					throw new Error(`Supabase REST ${name} HTTP ${r.status}: ${txt.slice(0, 120)}`);
				}
				const json = await r.json();
				return Array.isArray(json) ? json : [];
			};
			const [stateRows, questRows, cycleRows, userRows, walletRows, keyRows, subRows] =
				await Promise.all([
					fetchTable('bot_state'),
					fetchTable('quests'),
					fetchTable('cycle_logs', 'order=id.desc&limit=50'),
					fetchTable('user_configs'),
					fetchTable('user_wallets'),
					fetchTable('license_keys'),
					fetchTable('user_subscriptions'),
				]);
			this.hydrateRowsIntoLocalCache({
				stateRows,
				questRows,
				cycleRows,
				userRows,
				walletRows,
				keyRows,
				subRows,
			});
			this.pgMode = 'supabase_rest';
			this.pgEnabled = true;
			this.pgError = null;
			console.log(
				`[Kyoka DB] Supabase HTTPS REST connected (IPv4) — ${userRows.length} linked user(s), ${stateRows.length} state key(s)`,
			);
		} catch (err: any) {
			this.supabaseRestUrl = null;
			this.supabaseRestKey = null;
			this.pgError = err?.message || String(err);
			console.warn(`[Kyoka DB] Supabase REST unavailable (${this.pgError})`);
		}
	}

	private hydrateRowsIntoLocalCache(rows: {
		stateRows: any[];
		questRows: any[];
		cycleRows: any[];
		userRows: any[];
		walletRows: any[];
		keyRows: any[];
		subRows: any[];
	}): void {
		for (const r of rows.stateRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						'INSERT INTO bot_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
					)
					.run(r.key, r.value, r.updated_at);
			} else {
				this.jsonData.bot_state[r.key] = r.value;
			}
		}
		for (const q of rows.questRows) {
			const tt = typeof q.task_types === 'string' ? q.task_types : JSON.stringify(q.task_types ?? []);
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO quests (quest_id, quest_name, app_name, task_types, status, attempts, enrolled_at, completed_at, last_error, updated_at)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
						 ON CONFLICT(quest_id) DO UPDATE SET
							quest_name = excluded.quest_name, app_name = excluded.app_name, task_types = excluded.task_types,
							status = excluded.status, attempts = excluded.attempts,
							enrolled_at = COALESCE(excluded.enrolled_at, quests.enrolled_at),
							completed_at = COALESCE(excluded.completed_at, quests.completed_at),
							last_error = excluded.last_error, updated_at = excluded.updated_at`,
					)
					.run(
						q.quest_id, q.quest_name, q.app_name, tt, q.status,
						Number(q.attempts ?? 0), q.enrolled_at ?? null, q.completed_at ?? null, q.last_error ?? null, q.updated_at,
					);
			} else {
				this.jsonData.quests[q.quest_id] = {
					quest_id: q.quest_id, quest_name: q.quest_name, app_name: q.app_name,
					task_types: safeParseArray(q.task_types), status: q.status,
					attempts: Number(q.attempts ?? 0), enrolled_at: q.enrolled_at ?? null,
					completed_at: q.completed_at ?? null, last_error: q.last_error ?? null, updated_at: q.updated_at,
				};
			}
		}
		for (const c of rows.cycleRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO cycle_logs (id, started_at, finished_at, quests_found, quests_completed, quests_failed, status, summary)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
						 ON CONFLICT(id) DO UPDATE SET
							finished_at = excluded.finished_at, quests_found = excluded.quests_found,
							quests_completed = excluded.quests_completed, quests_failed = excluded.quests_failed,
							status = excluded.status, summary = excluded.summary`,
					)
					.run(
						Number(c.id), c.started_at, c.finished_at ?? null,
						Number(c.quests_found ?? 0), Number(c.quests_completed ?? 0),
						Number(c.quests_failed ?? 0), c.status, c.summary,
					);
			} else {
				this.jsonData.cycle_logs.push({
					id: Number(c.id), started_at: c.started_at, finished_at: c.finished_at ?? null,
					quests_found: Number(c.quests_found ?? 0), quests_completed: Number(c.quests_completed ?? 0),
					quests_failed: Number(c.quests_failed ?? 0), status: c.status, summary: c.summary,
				});
			}
		}
		for (const u of rows.userRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO user_configs (discord_user_id, token_enc, discord_username, auto_run, updated_at)
						 VALUES (?, ?, ?, ?, ?)
						 ON CONFLICT(discord_user_id) DO UPDATE SET
							token_enc = excluded.token_enc, discord_username = excluded.discord_username,
							auto_run = excluded.auto_run, updated_at = excluded.updated_at`,
					)
					.run(u.discord_user_id, u.token_enc, u.discord_username ?? null, Number(u.auto_run ?? 1), u.updated_at);
			} else {
				this.jsonData.user_configs[u.discord_user_id] = {
					discord_user_id: u.discord_user_id, token_enc: u.token_enc,
					discord_username: u.discord_username ?? null, auto_run: Number(u.auto_run ?? 1), updated_at: u.updated_at,
				};
			}
		}
		for (const w of rows.walletRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO user_wallets (discord_user_id, address, private_key_enc, balance_wei, balance_usd, created_at, updated_at)
						 VALUES (?, ?, ?, ?, ?, ?, ?)
						 ON CONFLICT(discord_user_id) DO UPDATE SET
							address = excluded.address, private_key_enc = excluded.private_key_enc,
							balance_wei = excluded.balance_wei, balance_usd = excluded.balance_usd, updated_at = excluded.updated_at`,
					)
					.run(w.discord_user_id, w.address, w.private_key_enc, w.balance_wei ?? '0', Number(w.balance_usd ?? 0), w.created_at, w.updated_at);
			} else {
				this.jsonData.user_wallets = this.jsonData.user_wallets || {};
				this.jsonData.user_wallets[w.discord_user_id] = {
					discord_user_id: w.discord_user_id, address: w.address, private_key_enc: w.private_key_enc,
					balance_wei: w.balance_wei ?? '0', balance_usd: Number(w.balance_usd ?? 0),
					created_at: w.created_at, updated_at: w.updated_at,
				};
			}
		}
		for (const k of rows.keyRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO license_keys (key_code, plan, duration_hours, created_by, redeemed_by, redeemed_at, expires_at, tx_ref, created_at)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
						 ON CONFLICT(key_code) DO UPDATE SET
							redeemed_by = excluded.redeemed_by, redeemed_at = excluded.redeemed_at, expires_at = excluded.expires_at`,
					)
					.run(k.key_code, k.plan, Number(k.duration_hours), k.created_by, k.redeemed_by ?? null, k.redeemed_at ?? null, k.expires_at ?? null, k.tx_ref ?? null, k.created_at);
			} else {
				this.jsonData.license_keys = this.jsonData.license_keys || {};
				this.jsonData.license_keys[k.key_code] = {
					key_code: k.key_code, plan: k.plan, duration_hours: Number(k.duration_hours),
					created_by: k.created_by, redeemed_by: k.redeemed_by ?? null, redeemed_at: k.redeemed_at ?? null,
					expires_at: k.expires_at ?? null, tx_ref: k.tx_ref ?? null, created_at: k.created_at,
				};
			}
		}
		for (const s of rows.subRows) {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				this.sqliteDb
					.prepare(
						`INSERT INTO user_subscriptions (discord_user_id, plan, expires_at, key_code, updated_at)
						 VALUES (?, ?, ?, ?, ?)
						 ON CONFLICT(discord_user_id) DO UPDATE SET
							plan = excluded.plan, expires_at = excluded.expires_at, key_code = excluded.key_code, updated_at = excluded.updated_at`,
					)
					.run(s.discord_user_id, s.plan, s.expires_at, s.key_code, s.updated_at);
			} else {
				this.jsonData.user_subscriptions = this.jsonData.user_subscriptions || {};
				this.jsonData.user_subscriptions[s.discord_user_id] = {
					discord_user_id: s.discord_user_id, plan: s.plan, expires_at: s.expires_at,
					key_code: s.key_code, updated_at: s.updated_at,
				};
			}
		}
	}

	private loadJsonFromDisk(): void {
		if (fs.existsSync(this.backupJsonPath)) {
			try {
				const raw = fs.readFileSync(this.backupJsonPath, 'utf8');
				const parsed = JSON.parse(raw) as JsonStoreShape;
				this.jsonData = {
					bot_state: parsed.bot_state || {},
					quests: parsed.quests || {},
					cycle_logs: Array.isArray(parsed.cycle_logs) ? parsed.cycle_logs : [],
					user_configs: parsed.user_configs || {},
					user_wallets: parsed.user_wallets || {},
					crypto_sweeps: parsed.crypto_sweeps || {},
					license_keys: parsed.license_keys || {},
					user_subscriptions: parsed.user_subscriptions || {},
				};
			} catch {
				// Keep default store if file corrupted
			}
		}
	}

	private saveJsonToDisk(store: JsonStoreShape): void {
		const tmp = `${this.backupJsonPath}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
		fs.renameSync(tmp, this.backupJsonPath);
	}

	private writeJsonSnapshot(): void {
		try {
			if (this.engine === 'sqlite' && this.sqliteDb) {
				const stateRows = this.sqliteDb.prepare('SELECT key, value FROM bot_state').all() as { key: string; value: string }[];
				const questRows = this.sqliteDb.prepare('SELECT * FROM quests').all() as any[];
				const cycleRows = this.sqliteDb.prepare('SELECT * FROM cycle_logs ORDER BY id DESC LIMIT 50').all() as CycleLogRecord[];
				const userRows = this.sqliteDb.prepare('SELECT * FROM user_configs').all() as StoredUserConfig[];
				const stateMap: Record<string, string> = {};
				for (const r of stateRows) stateMap[r.key] = r.value;
				const questMap: Record<string, QuestRecord> = {};
				for (const q of questRows) {
					questMap[q.quest_id] = {
						...q,
						task_types: safeParseArray(q.task_types),
					};
				}
				const userMap: Record<string, StoredUserConfig> = {};
				for (const u of userRows) {
					userMap[u.discord_user_id] = u;
				}
				this.saveJsonToDisk({
					bot_state: stateMap,
					quests: questMap,
					cycle_logs: cycleRows,
					user_configs: userMap,
				});
			} else {
				this.saveJsonToDisk(this.jsonData);
			}
			if (this.initialized && process.env.DB_GIST_ID && process.env.GITHUB_TOKEN) {
				this.queueCloudSync();
			}
		} catch {
			// Best-effort snapshot backup
		}
	}

	private queueCloudSync(): void {
		if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
		this.cloudSyncTimer = setTimeout(() => {
			this.cloudSyncTimer = null;
			void this.syncToCloud();
		}, 500);
		this.cloudSyncTimer.unref();
	}

	getSetting(key: string): string | null {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const row = this.sqliteDb.prepare('SELECT value FROM bot_state WHERE key = ?').get(key) as { value: string } | undefined;
			return row ? row.value : null;
		}
		return Object.prototype.hasOwnProperty.call(this.jsonData.bot_state, key)
			? this.jsonData.bot_state[key]
			: null;
	}

	getIntSetting(key: string, fallback = 0): number {
		const val = this.getSetting(key);
		if (val === null) return fallback;
		const parsed = parseInt(val, 10);
		return Number.isFinite(parsed) ? parsed : fallback;
	}

	setSetting(key: string, value: string): void {
		const now = new Date().toISOString();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					'INSERT INTO bot_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
				)
				.run(key, String(value), now);
		} else {
			this.jsonData.bot_state[key] = String(value);
		}
		this.pgExec(
			'INSERT INTO bot_state (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
			[key, String(value), now],
		);
		this.writeJsonSnapshot();
	}

	incrementSetting(key: string, delta = 1): number {
		const next = this.getIntSetting(key, 0) + delta;
		this.setSetting(key, String(next));
		return next;
	}

	upsertQuest(record: {
		quest_id: string;
		quest_name: string;
		app_name: string;
		task_types: string[];
		status: 'pending' | 'in_progress' | 'completed' | 'failed';
		enrolled_at?: string | null;
		completed_at?: string | null;
		last_error?: string | null;
		incrementAttempt?: boolean;
	}): void {
		const now = new Date().toISOString();
		const existing = this.getQuest(record.quest_id);
		const attempts = (existing?.attempts ?? 0) + (record.incrementAttempt ? 1 : 0);
		const enrolledAt = record.enrolled_at !== undefined ? record.enrolled_at : (existing?.enrolled_at ?? null);
		const completedAt = record.completed_at !== undefined ? record.completed_at : (existing?.completed_at ?? null);
		const lastError = record.last_error !== undefined ? record.last_error : (existing?.last_error ?? null);

		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					`INSERT INTO quests (quest_id, quest_name, app_name, task_types, status, attempts, enrolled_at, completed_at, last_error, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(quest_id) DO UPDATE SET
						quest_name = excluded.quest_name,
						app_name = excluded.app_name,
						task_types = excluded.task_types,
						status = excluded.status,
						attempts = excluded.attempts,
						enrolled_at = COALESCE(excluded.enrolled_at, quests.enrolled_at),
						completed_at = COALESCE(excluded.completed_at, quests.completed_at),
						last_error = excluded.last_error,
						updated_at = excluded.updated_at`,
				)
				.run(
					record.quest_id,
					record.quest_name,
					record.app_name,
					JSON.stringify(record.task_types),
					record.status,
					attempts,
					enrolledAt,
					completedAt,
					lastError,
					now,
				);
		} else {
			this.jsonData.quests[record.quest_id] = {
				quest_id: record.quest_id,
				quest_name: record.quest_name,
				app_name: record.app_name,
				task_types: record.task_types,
				status: record.status,
				attempts,
				enrolled_at: enrolledAt,
				completed_at: completedAt,
				last_error: lastError,
				updated_at: now,
			};
		}
		this.pgExec(
			`INSERT INTO quests (quest_id, quest_name, app_name, task_types, status, attempts, enrolled_at, completed_at, last_error, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			 ON CONFLICT (quest_id) DO UPDATE SET
				quest_name = EXCLUDED.quest_name,
				app_name = EXCLUDED.app_name,
				task_types = EXCLUDED.task_types,
				status = EXCLUDED.status,
				attempts = EXCLUDED.attempts,
				enrolled_at = COALESCE(EXCLUDED.enrolled_at, quests.enrolled_at),
				completed_at = COALESCE(EXCLUDED.completed_at, quests.completed_at),
				last_error = EXCLUDED.last_error,
				updated_at = EXCLUDED.updated_at`,
			[
				record.quest_id,
				record.quest_name,
				record.app_name,
				JSON.stringify(record.task_types),
				record.status,
				attempts,
				enrolledAt,
				completedAt,
				lastError,
				now,
			],
		);
		this.writeJsonSnapshot();
	}

	getQuest(questId: string): QuestRecord | null {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const row = this.sqliteDb.prepare('SELECT * FROM quests WHERE quest_id = ?').get(questId) as any;
			if (!row) return null;
			return { ...row, task_types: safeParseArray(row.task_types) };
		}
		return this.jsonData.quests[questId] ?? null;
	}

	getRecentQuests(limit = 25): QuestRecord[] {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const rows = this.sqliteDb
				.prepare('SELECT * FROM quests ORDER BY updated_at DESC LIMIT ?')
				.all(limit) as any[];
			return rows.map((r) => ({ ...r, task_types: safeParseArray(r.task_types) }));
		}
		return Object.values(this.jsonData.quests)
			.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
			.slice(0, limit);
	}

	startCycleLog(): number {
		const now = new Date().toISOString();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const res = this.sqliteDb
				.prepare('INSERT INTO cycle_logs (started_at, status, summary) VALUES (?, ?, ?)')
				.run(now, 'running', 'Cycle started');
			const id = Number(res.lastInsertRowid);
			this.pgExec(
				'INSERT INTO cycle_logs (id, started_at, status, summary) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
				[id, now, 'running', 'Cycle started'],
			);
			this.writeJsonSnapshot();
			return id;
		}
		const id = (this.jsonData.cycle_logs[0]?.id ?? this.jsonData.cycle_logs.length) + 1;
		this.jsonData.cycle_logs.unshift({
			id,
			started_at: now,
			finished_at: null,
			quests_found: 0,
			quests_completed: 0,
			quests_failed: 0,
			status: 'running',
			summary: 'Cycle started',
		});
		this.jsonData.cycle_logs = this.jsonData.cycle_logs.slice(0, 50);
		this.pgExec(
			'INSERT INTO cycle_logs (id, started_at, status, summary) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
			[id, now, 'running', 'Cycle started'],
		);
		this.writeJsonSnapshot();
		return id;
	}

	finishCycleLog(
		cycleId: number,
		data: {
			quests_found: number;
			quests_completed: number;
			quests_failed: number;
			status: 'completed' | 'error';
			summary: string;
		},
	): void {
		const now = new Date().toISOString();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					'UPDATE cycle_logs SET finished_at = ?, quests_found = ?, quests_completed = ?, quests_failed = ?, status = ?, summary = ? WHERE id = ?',
				)
				.run(
					now,
					data.quests_found,
					data.quests_completed,
					data.quests_failed,
					data.status,
					data.summary,
					cycleId,
				);
		} else {
			const entry = this.jsonData.cycle_logs.find((c) => c.id === cycleId);
			if (entry) {
				entry.finished_at = now;
				entry.quests_found = data.quests_found;
				entry.quests_completed = data.quests_completed;
				entry.quests_failed = data.quests_failed;
				entry.status = data.status;
				entry.summary = data.summary;
			}
		}
		this.pgExec(
			'UPDATE cycle_logs SET finished_at = $1, quests_found = $2, quests_completed = $3, quests_failed = $4, status = $5, summary = $6 WHERE id = $7',
			[
				now,
				data.quests_found,
				data.quests_completed,
				data.quests_failed,
				data.status,
				data.summary,
				cycleId,
			],
		);
		this.incrementSetting('total_cycles', 1);
		if (data.quests_completed > 0) {
			this.incrementSetting('total_quests_completed', data.quests_completed);
		}
		if (data.quests_failed > 0) {
			this.incrementSetting('total_quests_failed', data.quests_failed);
		}
		this.setSetting('last_cycle_at', now);
		this.writeJsonSnapshot();
	}

	getRecentCycles(limit = 15): CycleLogRecord[] {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			return this.sqliteDb
				.prepare('SELECT * FROM cycle_logs ORDER BY id DESC LIMIT ?')
				.all(limit) as CycleLogRecord[];
		}
		return this.jsonData.cycle_logs.slice(0, limit);
	}

	saveUserToken(
		discordUserId: string,
		plainToken: string,
		discordUsername: string | null = null,
		autoRun = true,
	): void {
		const now = new Date().toISOString();
		const tokenEnc = encryptSecret(plainToken.trim());
		const autoInt = autoRun ? 1 : 0;
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					`INSERT INTO user_configs (discord_user_id, token_enc, discord_username, auto_run, updated_at)
					 VALUES (?, ?, ?, ?, ?)
					 ON CONFLICT(discord_user_id) DO UPDATE SET
						token_enc = excluded.token_enc,
						discord_username = excluded.discord_username,
						auto_run = excluded.auto_run,
						updated_at = excluded.updated_at`,
				)
				.run(discordUserId, tokenEnc, discordUsername, autoInt, now);
		} else {
			this.jsonData.user_configs[discordUserId] = {
				discord_user_id: discordUserId,
				token_enc: tokenEnc,
				discord_username: discordUsername,
				auto_run: autoInt,
				updated_at: now,
			};
		}
		this.pgExec(
			`INSERT INTO user_configs (discord_user_id, token_enc, discord_username, auto_run, updated_at)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (discord_user_id) DO UPDATE SET
				token_enc = EXCLUDED.token_enc,
				discord_username = EXCLUDED.discord_username,
				auto_run = EXCLUDED.auto_run,
				updated_at = EXCLUDED.updated_at`,
			[discordUserId, tokenEnc, discordUsername, autoInt, now],
		);
		this.writeJsonSnapshot();
	}

	getUserToken(
		discordUserId: string,
	): { token: string; username: string | null; autoRun: boolean } | null {
		let row: StoredUserConfig | undefined;
		if (this.engine === 'sqlite' && this.sqliteDb) {
			row = this.sqliteDb
				.prepare('SELECT * FROM user_configs WHERE discord_user_id = ?')
				.get(discordUserId) as StoredUserConfig | undefined;
		} else {
			row = this.jsonData.user_configs[discordUserId];
		}
		if (!row) return null;
		const token = decryptSecret(row.token_enc);
		if (!token) return null;
		return {
			token,
			username: row.discord_username,
			autoRun: Boolean(row.auto_run),
		};
	}

	removeUserToken(discordUserId: string): boolean {
		let existed = false;
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const res = this.sqliteDb
				.prepare('DELETE FROM user_configs WHERE discord_user_id = ?')
				.run(discordUserId);
			existed = Number(res.changes ?? 0) > 0;
		} else if (this.jsonData.user_configs[discordUserId]) {
			delete this.jsonData.user_configs[discordUserId];
			existed = true;
		}
		if (existed) {
			this.pgExec('DELETE FROM user_configs WHERE discord_user_id = $1', [discordUserId]);
			this.writeJsonSnapshot();
		}
		return existed;
	}

	listUserConfigs(): UserConfigSummary[] {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const rows = this.sqliteDb
				.prepare(
					'SELECT discord_user_id, discord_username, auto_run, updated_at FROM user_configs ORDER BY updated_at DESC',
				)
				.all() as any[];
			return rows.map((r) => ({
				discord_user_id: r.discord_user_id,
				discord_username: r.discord_username ?? null,
				auto_run: Boolean(r.auto_run),
				updated_at: r.updated_at,
			}));
		}
		return Object.values(this.jsonData.user_configs).map((r) => ({
			discord_user_id: r.discord_user_id,
			discord_username: r.discord_username ?? null,
			auto_run: Boolean(r.auto_run),
			updated_at: r.updated_at,
		}));
	}

	getStats(): BotStats {
		const configuredCount = this.listUserConfigs().length;
		return {
			bot_name: this.getSetting('bot_name') || 'Kyoka Quest',
			total_cycles: this.getIntSetting('total_cycles', 0),
			total_quests_completed: this.getIntSetting('total_quests_completed', 0),
			total_quests_failed: this.getIntSetting('total_quests_failed', 0),
			configured_accounts: configuredCount,
			last_user_id: this.getSetting('last_user_id'),
			last_username: this.getSetting('last_username'),
			last_cycle_at: this.getSetting('last_cycle_at'),
			started_at: this.getSetting('started_at') || new Date().toISOString(),
			db_engine: this.engine,
			db_path: this.engine === 'sqlite' ? this.dbPath : this.backupJsonPath,
		};
	}

	async syncToCloud(): Promise<void> {
		const gistId = process.env.DB_GIST_ID;
		const token = process.env.GITHUB_TOKEN;
		if (!gistId || !token) return;
		try {
			this.writeJsonSnapshot();
			const content = fs.existsSync(this.backupJsonPath)
				? fs.readFileSync(this.backupJsonPath, 'utf8')
				: JSON.stringify(this.jsonData, null, 2);
			await fetch(`https://api.github.com/gists/${gistId}`, {
				method: 'PATCH',
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: 'application/vnd.github+json',
					'Content-Type': 'application/json',
					'User-Agent': 'Kyoka-Quest-Bot',
				},
				body: JSON.stringify({
					description: 'Kyoka Quest Persistent Database Snapshot',
					files: {
						'kyoka-quest-db.json': { content },
					},
				}),
			});
		} catch {
			// Ignore optional cloud backup errors
		}
	}

	async restoreFromCloudIfConfigured(): Promise<boolean> {
		const gistId = process.env.DB_GIST_ID;
		const token = process.env.GITHUB_TOKEN;
		if (!gistId || !token) return false;
		try {
			const res = await fetch(`https://api.github.com/gists/${gistId}`, {
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: 'application/vnd.github+json',
					'User-Agent': 'Kyoka-Quest-Bot',
				},
			});
			if (!res.ok) return false;
			const payload = (await res.json()) as any;
			const rawContent = payload?.files?.['kyoka-quest-db.json']?.content;
			if (!rawContent) return false;
			const parsed = JSON.parse(rawContent) as JsonStoreShape;
			for (const [k, v] of Object.entries(parsed.bot_state || {})) {
				this.setSetting(k, v);
			}
			for (const q of Object.values(parsed.quests || {})) {
				this.upsertQuest({
					quest_id: q.quest_id,
					quest_name: q.quest_name,
					app_name: q.app_name,
					task_types: q.task_types || [],
					status: q.status,
					enrolled_at: q.enrolled_at,
					completed_at: q.completed_at,
					last_error: q.last_error,
				});
			}
			for (const u of Object.values(parsed.user_configs || {})) {
				if (u?.discord_user_id && u?.token_enc) {
					const decrypted = decryptSecret(u.token_enc);
					if (decrypted) {
						this.saveUserToken(
							u.discord_user_id,
							decrypted,
							u.discord_username ?? null,
							Boolean(u.auto_run ?? 1),
						);
					}
				}
			}
			console.log('[Kyoka Quest] Restored persistent database snapshot from GitHub Gist.');
			return true;
		} catch {
			return false;
		}
	}

	getPrefix(): string {
		const saved = this.getSetting('bot_prefix');
		if (saved) return saved;
		const botEnv = (process.env.BOT_PREFIX || '').trim();
		if (botEnv) return botEnv;
		const legacyEnv = (process.env.PREFIX || '').trim();
		if (legacyEnv && !legacyEnv.includes('/') && legacyEnv.length <= 6) {
			return legacyEnv;
		}
		return '*';
	}

	setPrefix(prefix: string): void {
		const clean = prefix.trim();
		if (!clean || clean.length > 10) {
			throw new Error('Prefix must be 1–10 non-whitespace characters.');
		}
		this.setSetting('bot_prefix', clean);
	}

	getCheckIntervalMinutes(): number {
		const saved = this.getSetting('quest_interval_minutes');
		if (saved !== null) {
			const n = parseInt(saved, 10);
			if (Number.isFinite(n) && n >= 0) return n;
		}
		const envVal = parseInt(process.env.QUEST_CHECK_INTERVAL_MINUTES || '30', 10);
		return Number.isFinite(envVal) && envVal >= 1 ? envVal : 30;
	}

	setCheckIntervalMinutes(minutes: number): void {
		const clean = Math.floor(minutes);
		if (!Number.isFinite(clean) || clean < 0) {
			throw new Error('Interval must be 0 (paused) or >= 1 minute.');
		}
		this.setSetting('quest_interval_minutes', String(clean));
	}

	getAutoClaim(): boolean {
		const saved = this.getSetting('auto_claim_rewards');
		if (saved !== null) return saved === 'true';
		return (process.env.AUTO_CLAIM_REWARDS || '').toLowerCase() === 'true';
	}

	setAutoClaim(enabled: boolean): void {
		this.setSetting('auto_claim_rewards', enabled ? 'true' : 'false');
	}

	getIncludeExcluded(): boolean {
		const saved = this.getSetting('include_excluded_quests');
		if (saved !== null) return saved === 'true';
		return (process.env.INCLUDE_EXCLUDED_QUESTS || '').toLowerCase() === 'true';
	}

	setIncludeExcluded(enabled: boolean): void {
		this.setSetting('include_excluded_quests', enabled ? 'true' : 'false');
	}

	getRpcConfig(): RpcConfig {
		const raw = this.getSetting('rpc_config');
		if (!raw) return defaultRpcConfig();
		try {
			return { ...defaultRpcConfig(), ...JSON.parse(raw) };
		} catch {
			return defaultRpcConfig();
		}
	}

	setRpcConfig(config: RpcConfig): void {
		this.setSetting(
			'rpc_config',
			JSON.stringify({ ...config, updatedAt: new Date().toISOString() }),
		);
	}

	getUserRpcConfig(discordUserId: string): RpcConfig | null {
		const raw = this.getSetting(`user_rpc:${discordUserId}`);
		if (!raw) return null;
		try {
			return { ...defaultRpcConfig(), ...JSON.parse(raw), target: 'user' };
		} catch {
			return null;
		}
	}

	setUserRpcConfig(discordUserId: string, config: RpcConfig): void {
		this.setSetting(
			`user_rpc:${discordUserId}`,
			JSON.stringify({
				...config,
				target: 'user',
				updatedAt: new Date().toISOString(),
			}),
		);
	}

	listUserRpcConfigs(): { discordUserId: string; config: RpcConfig }[] {
		const out: { discordUserId: string; config: RpcConfig }[] = [];
		for (const u of this.listUserConfigs()) {
			const cfg = this.getUserRpcConfig(u.discord_user_id);
			if (cfg && cfg.enabled && cfg.mode !== 'off') {
				out.push({ discordUserId: u.discord_user_id, config: cfg });
			}
		}
		return out;
	}

	getUserVcConfig(discordUserId: string): VcConfig | null {
		const raw = this.getSetting(`user_vc:${discordUserId}`);
		if (!raw) return null;
		try {
			return { ...defaultVcConfig(), ...JSON.parse(raw) };
		} catch {
			return null;
		}
	}

	setUserVcConfig(discordUserId: string, config: VcConfig): void {
		this.setSetting(
			`user_vc:${discordUserId}`,
			JSON.stringify({
				...config,
				updatedAt: new Date().toISOString(),
			}),
		);
	}

	listUserVcConfigs(): { discordUserId: string; config: VcConfig }[] {
		const out: { discordUserId: string; config: VcConfig }[] = [];
		for (const u of this.listUserConfigs()) {
			const cfg = this.getUserVcConfig(u.discord_user_id);
			if (cfg && cfg.enabled && cfg.guildId && cfg.channelId) {
				out.push({ discordUserId: u.discord_user_id, config: cfg });
			}
		}
		return out;
	}

	private getJsonListSetting(key: string): string[] {
		return safeParseArray(this.getSetting(key));
	}

	private setJsonListSetting(key: string, items: string[]): void {
		this.setSetting(key, JSON.stringify(Array.from(new Set(items.filter(Boolean)))));
	}

	getBlacklistedQuests(): string[] {
		return this.getJsonListSetting('blacklisted_quests');
	}

	addBlacklistedQuest(questId: string): boolean {
		const id = questId.trim();
		const list = this.getBlacklistedQuests();
		if (list.includes(id)) return false;
		this.setJsonListSetting('blacklisted_quests', [...list, id]);
		return true;
	}

	removeBlacklistedQuest(questId: string): boolean {
		const id = questId.trim();
		const list = this.getBlacklistedQuests();
		const next = list.filter((q) => q !== id);
		if (next.length === list.length) return false;
		this.setJsonListSetting('blacklisted_quests', next);
		return true;
	}

	getBannedUsers(): string[] {
		return this.getJsonListSetting('banned_users');
	}

	isUserBanned(userId: string): boolean {
		return this.getBannedUsers().includes(String(userId));
	}

	banUser(userId: string): boolean {
		const id = userId.trim();
		const list = this.getBannedUsers();
		if (list.includes(id)) return false;
		this.setJsonListSetting('banned_users', [...list, id]);
		return true;
	}

	unbanUser(userId: string): boolean {
		const id = userId.trim();
		const list = this.getBannedUsers();
		const next = list.filter((u) => u !== id);
		if (next.length === list.length) return false;
		this.setJsonListSetting('banned_users', next);
		return true;
	}

	getExtraOwners(): string[] {
		return this.getJsonListSetting('extra_owners');
	}

	addExtraOwner(userId: string): boolean {
		const id = userId.trim();
		const list = this.getExtraOwners();
		if (list.includes(id)) return false;
		this.setJsonListSetting('extra_owners', [...list, id]);
		return true;
	}

	removeExtraOwner(userId: string): boolean {
		const id = userId.trim();
		const list = this.getExtraOwners();
		const next = list.filter((u) => u !== id);
		if (next.length === list.length) return false;
		this.setJsonListSetting('extra_owners', next);
		return true;
	}

	getAdmins(): string[] {
		return this.getJsonListSetting('bot_admins');
	}

	addAdmin(userId: string): boolean {
		const id = userId.trim();
		const list = this.getAdmins();
		if (list.includes(id)) return false;
		this.setJsonListSetting('bot_admins', [...list, id]);
		return true;
	}

	removeAdmin(userId: string): boolean {
		const id = userId.trim();
		const list = this.getAdmins();
		const next = list.filter((u) => u !== id);
		if (next.length === list.length) return false;
		this.setJsonListSetting('bot_admins', next);
		return true;
	}

	getStatusGate(): StatusGateConfig {
		const raw = this.getSetting('status_gate_config');
		if (!raw) return defaultStatusGateConfig();
		try {
			return { ...defaultStatusGateConfig(), ...JSON.parse(raw) };
		} catch {
			return defaultStatusGateConfig();
		}
	}

	setStatusGate(config: StatusGateConfig): void {
		this.setSetting(
			'status_gate_config',
			JSON.stringify({ ...config, updatedAt: new Date().toISOString() }),
		);
	}

	clearQuestHistory(): void {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb.exec('DELETE FROM quests; DELETE FROM cycle_logs;');
		} else {
			this.jsonData.quests = {};
			this.jsonData.cycle_logs = [];
		}
		this.pgExec('DELETE FROM quests');
		this.pgExec('DELETE FROM cycle_logs');
		this.writeJsonSnapshot();
	}

	getAllQuests(limit = 500): QuestRecord[] {
		return this.getRecentQuests(limit);
	}

	exportBackupSnapshotJson(): string {
		this.writeJsonSnapshot();
		return fs.existsSync(this.backupJsonPath)
			? fs.readFileSync(this.backupJsonPath, 'utf8')
			: JSON.stringify(this.jsonData, null, 2);
	}

	isKeyGateEnabled(): boolean {
		const saved = this.getSetting('key_gate_enabled');
		if (saved !== null) return saved === 'true';
		return (process.env.KEY_GATE_ENABLED || 'true').toLowerCase() !== 'false';
	}

	setKeyGateEnabled(enabled: boolean): void {
		this.setSetting('key_gate_enabled', enabled ? 'true' : 'false');
	}

	getConcurrencyLimit(): number {
		const saved = this.getIntSetting('concurrency_limit', 0);
		if (saved > 0) return Math.min(2000, Math.max(1, saved));
		const envVal = parseInt(process.env.CONCURRENCY_LIMIT || '350', 10);
		return Number.isFinite(envVal) && envVal > 0 ? Math.min(2000, envVal) : 350;
	}

	setConcurrencyLimit(limit: number): number {
		const clamped = Math.min(2000, Math.max(1, Math.floor(limit)));
		this.setSetting('concurrency_limit', String(clamped));
		return clamped;
	}

	getFreeForAllUntil(): string | null {
		return this.getSetting('free_for_all_until');
	}

	isFreeForAllActive(): boolean {
		const raw = this.getFreeForAllUntil();
		if (!raw) return false;
		if (raw === 'forever') return true;
		const ts = new Date(raw).getTime();
		return Number.isFinite(ts) && ts > Date.now();
	}

	setFreeForAll(untilIsoOrNull: string | null): void {
		this.setSetting('free_for_all_until', untilIsoOrNull || '');
	}

	getLogChannelId(): string | null {
		const saved = this.getSetting('log_channel_id');
		if (saved && saved.trim()) return saved.trim();
		const envVal = (process.env.LOG_CHANNEL_ID || process.env.CRYPTO_LOG_CHANNEL_ID || '').trim();
		return envVal || null;
	}

	setLogChannelId(channelId: string | null): void {
		this.setSetting('log_channel_id', channelId ? channelId.trim() : '');
	}

	getUserKeepOnline(discordUserId: string): (KeepOnlineConfig & { active: boolean }) | null {
		const raw = this.getSetting(`user_online:${discordUserId}`);
		if (!raw) return null;
		try {
			const parsed = JSON.parse(raw) as KeepOnlineConfig;
			const active = Boolean(parsed.enabled) && new Date(parsed.expiresAt).getTime() > Date.now();
			return { ...parsed, active };
		} catch {
			return null;
		}
	}

	setUserKeepOnline(discordUserId: string, cfg: KeepOnlineConfig): void {
		this.setSetting(
			`user_online:${discordUserId}`,
			JSON.stringify({ ...cfg, updatedAt: new Date().toISOString() }),
		);
	}

	listUserKeepOnlineConfigs(): { discordUserId: string; config: KeepOnlineConfig }[] {
		const out: { discordUserId: string; config: KeepOnlineConfig }[] = [];
		for (const u of this.listUserConfigs()) {
			const cfg = this.getUserKeepOnline(u.discord_user_id);
			if (cfg && cfg.active) {
				out.push({ discordUserId: u.discord_user_id, config: cfg });
			}
		}
		return out;
	}

	getResellers(): string[] {
		return this.getJsonListSetting('bot_resellers');
	}

	addReseller(userId: string): boolean {
		const id = userId.trim();
		const list = this.getResellers();
		if (list.includes(id)) return false;
		this.setJsonListSetting('bot_resellers', [...list, id]);
		return true;
	}

	removeReseller(userId: string): boolean {
		const id = userId.trim();
		const list = this.getResellers();
		if (!list.includes(id)) return false;
		this.setJsonListSetting('bot_resellers', list.filter((x) => x !== id));
		return true;
	}

	isReseller(userId: string): boolean {
		return this.getResellers().includes(userId.trim());
	}

	getAllowedServers(): string[] {
		return this.getJsonListSetting('allowed_servers');
	}

	addAllowedServer(guildId: string): boolean {
		const id = guildId.trim();
		const list = this.getAllowedServers();
		if (list.includes(id)) return false;
		this.setJsonListSetting('allowed_servers', [...list, id]);
		return true;
	}

	removeAllowedServer(guildId: string): boolean {
		const id = guildId.trim();
		const list = this.getAllowedServers();
		if (!list.includes(id)) return false;
		this.setJsonListSetting('allowed_servers', list.filter((x) => x !== id));
		return true;
	}

	isServerAllowed(guildId: string): boolean {
		const list = this.getAllowedServers();
		if (list.length === 0) return true;
		return list.includes(guildId.trim());
	}

	getLtcAddress(): string {
		const saved = (this.getSetting('ltc_address') || '').trim();
		return saved || (process.env.LTC_ADDRESS || '').trim();
	}

	setLtcAddress(address: string): void {
		this.setSetting('ltc_address', address.trim());
	}

	getBadgeMaxSettings(): {
		freeGamesLimit: number;
		freeDailyRuns: number;
		premiumDailyRuns: number;
		batch500Usd: number;
		batch1000Usd: number;
	} {
		const defaults = {
			freeGamesLimit: 100,
			freeDailyRuns: 2,
			premiumDailyRuns: 20,
			batch500Usd: 0.25,
			batch1000Usd: 0.5,
		};
		const raw = this.getSetting('badge_max_settings');
		if (!raw) return defaults;
		try {
			const parsed = JSON.parse(raw);
			return {
				freeGamesLimit: Math.max(10, Number(parsed?.freeGamesLimit ?? defaults.freeGamesLimit)),
				freeDailyRuns: Math.max(1, Number(parsed?.freeDailyRuns ?? defaults.freeDailyRuns)),
				premiumDailyRuns: Math.max(1, Number(parsed?.premiumDailyRuns ?? defaults.premiumDailyRuns)),
				batch500Usd: Math.max(0, Number(parsed?.batch500Usd ?? defaults.batch500Usd)),
				batch1000Usd: Math.max(0, Number(parsed?.batch1000Usd ?? defaults.batch1000Usd)),
			};
		} catch {
			return defaults;
		}
	}

	setBadgeMaxSettings(
		patch: Partial<{
			freeGamesLimit: number;
			freeDailyRuns: number;
			premiumDailyRuns: number;
			batch500Usd: number;
			batch1000Usd: number;
		}>,
	): ReturnType<KyokaDatabase['getBadgeMaxSettings']> {
		const current = this.getBadgeMaxSettings();
		const next = {
			freeGamesLimit:
				patch.freeGamesLimit !== undefined && Number.isFinite(patch.freeGamesLimit)
					? Math.max(10, Math.min(2000, Math.floor(patch.freeGamesLimit)))
					: current.freeGamesLimit,
			freeDailyRuns:
				patch.freeDailyRuns !== undefined && Number.isFinite(patch.freeDailyRuns)
					? Math.max(1, Math.min(100, Math.floor(patch.freeDailyRuns)))
					: current.freeDailyRuns,
			premiumDailyRuns:
				patch.premiumDailyRuns !== undefined && Number.isFinite(patch.premiumDailyRuns)
					? Math.max(1, Math.min(200, Math.floor(patch.premiumDailyRuns)))
					: current.premiumDailyRuns,
			batch500Usd:
				patch.batch500Usd !== undefined && Number.isFinite(patch.batch500Usd)
					? Math.max(0, Number(patch.batch500Usd))
					: current.batch500Usd,
			batch1000Usd:
				patch.batch1000Usd !== undefined && Number.isFinite(patch.batch1000Usd)
					? Math.max(0, Number(patch.batch1000Usd))
					: current.batch1000Usd,
		};
		this.setSetting('badge_max_settings', JSON.stringify(next));
		return next;
	}

	getBadgeDailyUsage(discordUserId: string): { date: string; runs: number; games: number } {
		const today = new Date().toISOString().slice(0, 10);
		const raw = this.getSetting(`badge_usage:${discordUserId}`);
		if (!raw) return { date: today, runs: 0, games: 0 };
		try {
			const parsed = JSON.parse(raw);
			if (parsed?.date !== today) return { date: today, runs: 0, games: 0 };
			return {
				date: today,
				runs: Math.max(0, Number(parsed?.runs ?? 0)),
				games: Math.max(0, Number(parsed?.games ?? 0)),
			};
		} catch {
			return { date: today, runs: 0, games: 0 };
		}
	}

	recordBadgeDailyUsage(
		discordUserId: string,
		gamesProcessed: number,
	): { date: string; runs: number; games: number } {
		const current = this.getBadgeDailyUsage(discordUserId);
		const next = {
			date: current.date,
			runs: current.runs + 1,
			games: current.games + Math.max(0, Math.floor(gamesProcessed)),
		};
		this.setSetting(`badge_usage:${discordUserId}`, JSON.stringify(next));
		return next;
	}

	addActivityLog(entry: {
		userId: string;
		username?: string;
		action: string;
		status: 'ok' | 'fail';
		detail: string;
	}): void {
		const list = this.getActivityLogs(99);
		const item = {
			id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
			userId: entry.userId,
			username: entry.username,
			action: entry.action,
			status: entry.status,
			detail: entry.detail.slice(0, 180),
			createdAt: new Date().toISOString(),
		};
		this.setSetting('activity_logs', JSON.stringify([item, ...list].slice(0, 100)));
	}

	getActivityLogs(limit = 20): {
		id: string;
		userId: string;
		username?: string;
		action: string;
		status: 'ok' | 'fail';
		detail: string;
		createdAt: string;
	}[] {
		const raw = this.getSetting('activity_logs');
		if (!raw) return [];
		try {
			const parsed = JSON.parse(raw);
			return Array.isArray(parsed) ? parsed.slice(0, limit) : [];
		} catch {
			return [];
		}
	}

	getResellerConfig(guildId: string): ResellerServerConfig | null {
		if (!guildId) return null;
		const raw = this.getSetting(`reseller_config:${guildId}`);
		if (!raw) return null;
		try {
			return JSON.parse(raw) as ResellerServerConfig;
		} catch {
			return null;
		}
	}

	setResellerConfig(cfg: ResellerServerConfig): void {
		this.setSetting(
			`reseller_config:${cfg.guildId}`,
			JSON.stringify({ ...cfg, updatedAt: new Date().toISOString() }),
		);
	}

	getUserWallet(discordUserId: string): UserWalletRecord | null {
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const row = this.sqliteDb
				.prepare('SELECT * FROM user_wallets WHERE discord_user_id = ?')
				.get(discordUserId) as UserWalletRecord | undefined;
			return row || null;
		}
		return this.jsonData.user_wallets?.[discordUserId] || null;
	}

	saveUserWallet(
		discordUserId: string,
		address: string,
		privateKeyPlain: string,
	): UserWalletRecord {
		const existing = this.getUserWallet(discordUserId);
		const now = new Date().toISOString();
		const enc = encryptWalletPrivateKey(privateKeyPlain.trim());
		const rec: UserWalletRecord = {
			discord_user_id: discordUserId,
			address,
			private_key_enc: enc,
			balance_wei: existing?.balance_wei ?? '0',
			balance_usd: Number(existing?.balance_usd ?? 0),
			created_at: existing?.created_at ?? now,
			updated_at: now,
		};
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					`INSERT INTO user_wallets (discord_user_id, address, private_key_enc, balance_wei, balance_usd, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(discord_user_id) DO UPDATE SET
						address = excluded.address,
						private_key_enc = excluded.private_key_enc,
						updated_at = excluded.updated_at`,
				)
				.run(
					rec.discord_user_id,
					rec.address,
					rec.private_key_enc,
					rec.balance_wei,
					rec.balance_usd,
					rec.created_at,
					rec.updated_at,
				);
		} else {
			this.jsonData.user_wallets = this.jsonData.user_wallets || {};
			this.jsonData.user_wallets[discordUserId] = rec;
		}
		this.pgExec(
			`INSERT INTO user_wallets (discord_user_id, address, private_key_enc, balance_wei, balance_usd, created_at, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)
			 ON CONFLICT (discord_user_id) DO UPDATE SET
				address = EXCLUDED.address,
				private_key_enc = EXCLUDED.private_key_enc,
				updated_at = EXCLUDED.updated_at`,
			[
				rec.discord_user_id,
				rec.address,
				rec.private_key_enc,
				rec.balance_wei,
				rec.balance_usd,
				rec.created_at,
				rec.updated_at,
			],
		);
		this.writeJsonSnapshot();
		return rec;
	}

	listUserWalletsWithKeys(): {
		discord_user_id: string;
		address: string;
		privateKey: string;
		balance_wei: string;
		balance_usd: number;
	}[] {
		const rows: UserWalletRecord[] =
			this.engine === 'sqlite' && this.sqliteDb
				? (this.sqliteDb.prepare('SELECT * FROM user_wallets').all() as UserWalletRecord[])
				: Object.values(this.jsonData.user_wallets || {});
		const out: {
			discord_user_id: string;
			address: string;
			privateKey: string;
			balance_wei: string;
			balance_usd: number;
		}[] = [];
		for (const r of rows) {
			const pk = decryptWalletPrivateKey(r.private_key_enc);
			if (pk) {
				out.push({
					discord_user_id: r.discord_user_id,
					address: r.address,
					privateKey: pk,
					balance_wei: r.balance_wei || '0',
					balance_usd: Number(r.balance_usd || 0),
				});
			}
		}
		return out;
	}

	recordConfirmedSweep(params: {
		txHash: string;
		discordUserId: string;
		fromAddress: string;
		toAddress: string;
		amountWei: string;
		amountNative: string;
		usdValue: number;
	}): void {
		const now = new Date().toISOString();
		const wallet = this.getUserWallet(params.discordUserId);
		const prevWei = BigInt(wallet?.balance_wei || '0');
		const nextWei = (prevWei + BigInt(params.amountWei || '0')).toString();
		const nextUsd = Number(((wallet?.balance_usd || 0) + params.usdValue).toFixed(4));

		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					`INSERT INTO crypto_sweeps (tx_hash, discord_user_id, from_address, to_address, amount_wei, amount_native, usd_value, status, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(tx_hash) DO NOTHING`,
				)
				.run(
					params.txHash,
					params.discordUserId,
					params.fromAddress,
					params.toAddress,
					params.amountWei,
					params.amountNative,
					params.usdValue,
					'confirmed',
					now,
				);
			this.sqliteDb
				.prepare(
					'UPDATE user_wallets SET balance_wei = ?, balance_usd = ?, updated_at = ? WHERE discord_user_id = ?',
				)
				.run(nextWei, nextUsd, now, params.discordUserId);
		} else {
			this.jsonData.crypto_sweeps = this.jsonData.crypto_sweeps || {};
			this.jsonData.crypto_sweeps[params.txHash] = {
				tx_hash: params.txHash,
				discord_user_id: params.discordUserId,
				from_address: params.fromAddress,
				to_address: params.toAddress,
				amount_wei: params.amountWei,
				amount_native: params.amountNative,
				usd_value: params.usdValue,
				status: 'confirmed',
				created_at: now,
			};
			if (wallet) {
				wallet.balance_wei = nextWei;
				wallet.balance_usd = nextUsd;
				wallet.updated_at = now;
			}
		}

		this.pgExec(
			`INSERT INTO crypto_sweeps (tx_hash, discord_user_id, from_address, to_address, amount_wei, amount_native, usd_value, status, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			 ON CONFLICT (tx_hash) DO NOTHING`,
			[
				params.txHash,
				params.discordUserId,
				params.fromAddress,
				params.toAddress,
				params.amountWei,
				params.amountNative,
				params.usdValue,
				'confirmed',
				now,
			],
		);
		this.pgExec(
			'UPDATE user_wallets SET balance_wei = $1, balance_usd = $2, updated_at = $3 WHERE discord_user_id = $4',
			[nextWei, nextUsd, now, params.discordUserId],
		);
		this.writeJsonSnapshot();
	}

	deductUserBalanceUsd(discordUserId: string, amountUsd: number): boolean {
		const wallet = this.getUserWallet(discordUserId);
		if (!wallet || Number(wallet.balance_usd || 0) < amountUsd) return false;
		const nextUsd = Number((Number(wallet.balance_usd) - amountUsd).toFixed(4));
		const now = new Date().toISOString();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare('UPDATE user_wallets SET balance_usd = ?, updated_at = ? WHERE discord_user_id = ?')
				.run(nextUsd, now, discordUserId);
		} else {
			wallet.balance_usd = nextUsd;
			wallet.updated_at = now;
		}
		this.pgExec(
			'UPDATE user_wallets SET balance_usd = $1, updated_at = $2 WHERE discord_user_id = $3',
			[nextUsd, now, discordUserId],
		);
		this.writeJsonSnapshot();
		return true;
	}

	creditUserBalanceUsd(discordUserId: string, amountUsd: number): void {
		const existing = this.getUserWallet(discordUserId);
		if (!existing) {
			this.saveUserWallet(discordUserId, 'internal', crypto.randomBytes(16).toString('hex'));
		}
		const wallet = this.getUserWallet(discordUserId)!;
		const nextUsd = Number((Number(wallet.balance_usd || 0) + amountUsd).toFixed(4));
		const now = new Date().toISOString();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare('UPDATE user_wallets SET balance_usd = ?, updated_at = ? WHERE discord_user_id = ?')
				.run(nextUsd, now, discordUserId);
		} else {
			wallet.balance_usd = nextUsd;
			wallet.updated_at = now;
		}
		this.pgExec(
			'UPDATE user_wallets SET balance_usd = $1, updated_at = $2 WHERE discord_user_id = $3',
			[nextUsd, now, discordUserId],
		);
		this.writeJsonSnapshot();
	}

	isTxRefUsed(txRef: string): boolean {
		if (!txRef) return false;
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const row = this.sqliteDb
				.prepare('SELECT key_code FROM license_keys WHERE tx_ref = ?')
				.get(txRef);
			return Boolean(row);
		}
		return Object.values(this.jsonData.license_keys || {}).some((k) => k.tx_ref === txRef);
	}

	createLicenseKey(params: {
		plan: 'free_24h' | 'premium_7d' | 'premium_30d';
		createdBy: string;
		txRef?: string | null;
	}): LicenseKeyRecord {
		const prefix = params.plan === 'free_24h' ? 'KYOKA-FREE' : 'KYOKA-PREM';
		const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
		const rand2 = crypto.randomBytes(4).toString('hex').toUpperCase();
		const keyCode = `${prefix}-${rand}-${rand2}`;
		const durationHours =
			params.plan === 'premium_30d' ? 720 : params.plan === 'premium_7d' ? 168 : 24;
		const now = new Date().toISOString();
		const rec: LicenseKeyRecord = {
			key_code: keyCode,
			plan: params.plan,
			duration_hours: durationHours,
			created_by: params.createdBy,
			redeemed_by: null,
			redeemed_at: null,
			expires_at: null,
			tx_ref: params.txRef ?? null,
			created_at: now,
		};
		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					`INSERT INTO license_keys (key_code, plan, duration_hours, created_by, redeemed_by, redeemed_at, expires_at, tx_ref, created_at)
					 VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
				)
				.run(rec.key_code, rec.plan, rec.duration_hours, rec.created_by, rec.tx_ref, rec.created_at);
		} else {
			this.jsonData.license_keys = this.jsonData.license_keys || {};
			this.jsonData.license_keys[rec.key_code] = rec;
		}
		this.pgExec(
			`INSERT INTO license_keys (key_code, plan, duration_hours, created_by, redeemed_by, redeemed_at, expires_at, tx_ref, created_at)
			 VALUES ($1, $2, $3, $4, NULL, NULL, NULL, $5, $6)`,
			[rec.key_code, rec.plan, rec.duration_hours, rec.created_by, rec.tx_ref, rec.created_at],
		);
		this.writeJsonSnapshot();
		return rec;
	}

	getLicenseKey(keyCode: string): LicenseKeyRecord | null {
		const code = keyCode.trim().toUpperCase();
		if (this.engine === 'sqlite' && this.sqliteDb) {
			const row = this.sqliteDb
				.prepare('SELECT * FROM license_keys WHERE key_code = ?')
				.get(code) as LicenseKeyRecord | undefined;
			return row || null;
		}
		return this.jsonData.license_keys?.[code] || null;
	}

	redeemLicenseKey(
		keyCode: string,
		discordUserId: string,
	):
		| { ok: true; subscription: UserSubscriptionRecord; key: LicenseKeyRecord; stacked: boolean }
		| { ok: false; reason: string } {
		const code = keyCode.trim().toUpperCase();
		const key = this.getLicenseKey(code);
		if (!key) return { ok: false, reason: 'Invalid license key.' };
		if (key.redeemed_by) {
			return {
				ok: false,
				reason: `This key was already redeemed once (one-time use only).`,
			};
		}
		const now = new Date();
		const nowIso = now.toISOString();
		const keySubPlan: 'free' | 'premium' = key.plan === 'free_24h' ? 'free' : 'premium';
		const existingSub = this.getUserSubscription(discordUserId);
		const canStack =
			Boolean(existingSub && existingSub.active) &&
			(existingSub!.plan === 'premium' || existingSub!.plan === keySubPlan);
		const subPlan: 'free' | 'premium' =
			existingSub && existingSub.active && existingSub.plan === 'premium' ? 'premium' : keySubPlan;
		const baseTimeMs = canStack
			? Math.max(now.getTime(), new Date(existingSub!.expires_at).getTime())
			: now.getTime();
		const expiresIso = new Date(baseTimeMs + key.duration_hours * 3600_000).toISOString();

		if (this.engine === 'sqlite' && this.sqliteDb) {
			this.sqliteDb
				.prepare(
					'UPDATE license_keys SET redeemed_by = ?, redeemed_at = ?, expires_at = ? WHERE key_code = ?',
				)
				.run(discordUserId, nowIso, expiresIso, code);
			this.sqliteDb
				.prepare(
					`INSERT INTO user_subscriptions (discord_user_id, plan, expires_at, key_code, updated_at)
					 VALUES (?, ?, ?, ?, ?)
					 ON CONFLICT(discord_user_id) DO UPDATE SET
						plan = excluded.plan,
						expires_at = excluded.expires_at,
						key_code = excluded.key_code,
						updated_at = excluded.updated_at`,
				)
				.run(discordUserId, subPlan, expiresIso, code, nowIso);
		} else {
			key.redeemed_by = discordUserId;
			key.redeemed_at = nowIso;
			key.expires_at = expiresIso;
			this.jsonData.user_subscriptions = this.jsonData.user_subscriptions || {};
			this.jsonData.user_subscriptions[discordUserId] = {
				discord_user_id: discordUserId,
				plan: subPlan,
				expires_at: expiresIso,
				key_code: code,
				updated_at: nowIso,
			};
		}

		this.pgExec(
			'UPDATE license_keys SET redeemed_by = $1, redeemed_at = $2, expires_at = $3 WHERE key_code = $4',
			[discordUserId, nowIso, expiresIso, code],
		);
		this.pgExec(
			`INSERT INTO user_subscriptions (discord_user_id, plan, expires_at, key_code, updated_at)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (discord_user_id) DO UPDATE SET
				plan = EXCLUDED.plan,
				expires_at = EXCLUDED.expires_at,
				key_code = EXCLUDED.key_code,
				updated_at = EXCLUDED.updated_at`,
			[discordUserId, subPlan, expiresIso, code, nowIso],
		);
		this.writeJsonSnapshot();
		return {
			ok: true,
			stacked: canStack,
			key: { ...key, redeemed_by: discordUserId, redeemed_at: nowIso, expires_at: expiresIso },
			subscription: {
				discord_user_id: discordUserId,
				plan: subPlan,
				expires_at: expiresIso,
				key_code: code,
				updated_at: nowIso,
			},
		};
	}

	getUserSubscription(
		discordUserId: string,
	): (UserSubscriptionRecord & { active: boolean }) | null {
		let row: UserSubscriptionRecord | undefined;
		if (this.engine === 'sqlite' && this.sqliteDb) {
			row = this.sqliteDb
				.prepare('SELECT * FROM user_subscriptions WHERE discord_user_id = ?')
				.get(discordUserId) as UserSubscriptionRecord | undefined;
		} else {
			row = this.jsonData.user_subscriptions?.[discordUserId];
		}
		if (!row) return null;
		const active = new Date(row.expires_at).getTime() > Date.now();
		return { ...row, active };
	}

	getTicketsMap(): Record<string, TicketRecord> {
		const raw = this.getSetting('tickets_map');
		if (!raw) return {};
		try {
			const parsed = JSON.parse(raw);
			return parsed && typeof parsed === 'object' ? parsed : {};
		} catch {
			return {};
		}
	}

	private saveTicketsMap(map: Record<string, TicketRecord>): void {
		this.setSetting('tickets_map', JSON.stringify(map));
	}

	saveTicket(ticket: TicketRecord): TicketRecord {
		const map = this.getTicketsMap();
		map[ticket.ticketId] = ticket;
		this.saveTicketsMap(map);
		return ticket;
	}

	getTicket(ticketIdOrChannelId: string): TicketRecord | null {
		const map = this.getTicketsMap();
		if (map[ticketIdOrChannelId]) return map[ticketIdOrChannelId];
		return (
			Object.values(map).find((t) => t.channelId === ticketIdOrChannelId) || null
		);
	}

	getOpenTickets(guildId?: string): TicketRecord[] {
		const map = this.getTicketsMap();
		return Object.values(map).filter(
			(t) => t.status !== 'closed' && (!guildId || t.guildId === guildId),
		);
	}

	updateTicket(
		ticketIdOrChannelId: string,
		patch: Partial<TicketRecord>,
	): TicketRecord | null {
		const existing = this.getTicket(ticketIdOrChannelId);
		if (!existing) return null;
		const next: TicketRecord = {
			...existing,
			...patch,
			updatedAt: new Date().toISOString(),
		};
		return this.saveTicket(next);
	}

	close(): void {
		if (this.cloudSyncTimer) {
			clearTimeout(this.cloudSyncTimer);
			this.cloudSyncTimer = null;
		}
		this.initialized = false;
		this.writeJsonSnapshot();
		if (this.sqliteDb && typeof this.sqliteDb.close === 'function') {
			try {
				this.sqliteDb.close();
			} catch {
				// ignore close error
			}
			this.sqliteDb = null;
		}
		if (this.pgPool && typeof this.pgPool.end === 'function') {
			try {
				void this.pgPool.end().catch(() => {});
			} catch {
				// ignore close error
			}
			this.pgPool = null;
			this.pgEnabled = false;
		}
	}
}

function safeParseArray(raw: any): string[] {
	if (Array.isArray(raw)) return raw;
	if (typeof raw !== 'string') return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}
