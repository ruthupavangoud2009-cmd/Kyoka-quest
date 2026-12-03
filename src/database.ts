import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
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

interface JsonStoreShape {
	bot_state: Record<string, string>;
	quests: Record<string, QuestRecord>;
	cycle_logs: CycleLogRecord[];
	user_configs: Record<string, StoredUserConfig>;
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
	try {
		const iv = Buffer.from(parts[2], 'base64');
		const tag = Buffer.from(parts[3], 'base64');
		const data = Buffer.from(parts[4], 'base64');
		const decipher = crypto.createDecipheriv('aes-256-gcm', deriveSecretKey(), iv);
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
	private sqliteDb: any = null;
	private pgPool: any = null;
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
		if (!this.pgPool) return;
		void this.pgPool.query(sql, params).catch((err: any) => {
			console.warn('[Kyoka DB] PostgreSQL write error:', err?.message || err);
		});
	}

	private async initPostgresIfConfigured(): Promise<void> {
		const pgUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
		if (!pgUrl) return;
		try {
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
			const pool = new PoolCtor({
				connectionString: pgUrl,
				ssl: isLocal ? false : { rejectUnauthorized: false },
				max: 5,
				connectionTimeoutMillis: 10_000,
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
			`);

			const [stateRes, questRes, cycleRes, userRes] = await Promise.all([
				pool.query('SELECT key, value, updated_at FROM bot_state'),
				pool.query('SELECT * FROM quests'),
				pool.query('SELECT * FROM cycle_logs ORDER BY id DESC LIMIT 50'),
				pool.query('SELECT * FROM user_configs'),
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

			this.pgPool = pool;
			this.pgEnabled = true;
			console.log(
				`[Kyoka DB] PostgreSQL connected (${userRes.rows?.length ?? 0} linked user(s), ${stateRes.rows?.length ?? 0} state key(s))`,
			);
		} catch (err: any) {
			console.warn(
				`[Kyoka DB] PostgreSQL unavailable (${err?.message || err}); using local ${this.engine}.`,
			);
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
