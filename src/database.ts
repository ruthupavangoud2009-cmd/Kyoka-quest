import * as fs from 'node:fs';
import * as path from 'node:path';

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

export interface BotStats {
	bot_name: string;
	total_cycles: number;
	total_quests_completed: number;
	total_quests_failed: number;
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
}

export class KyokaDatabase {
	public readonly dbPath: string;
	public readonly backupJsonPath: string;
	public engine: 'sqlite' | 'json' = 'sqlite';
	private sqliteDb: any = null;
	private jsonData: JsonStoreShape = {
		bot_state: {},
		quests: {},
		cycle_logs: [],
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
			`);
			this.engine = 'sqlite';
		} catch {
			this.engine = 'json';
			this.loadJsonFromDisk();
		}

		// Optionally restore snapshot from GitHub Gist if local DB is empty (helpful on Render ephemeral disks)
		if (this.getIntSetting('total_cycles', 0) === 0) {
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
		this.writeJsonSnapshot();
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
				const stateMap: Record<string, string> = {};
				for (const r of stateRows) stateMap[r.key] = r.value;
				const questMap: Record<string, QuestRecord> = {};
				for (const q of questRows) {
					questMap[q.quest_id] = {
						...q,
						task_types: safeParseArray(q.task_types),
					};
				}
				this.saveJsonToDisk({ bot_state: stateMap, quests: questMap, cycle_logs: cycleRows });
			} else {
				this.saveJsonToDisk(this.jsonData);
			}
		} catch {
			// Best-effort snapshot backup
		}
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
			this.writeJsonSnapshot();
			return Number(res.lastInsertRowid);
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

	getStats(): BotStats {
		return {
			bot_name: this.getSetting('bot_name') || 'Kyoka Quest',
			total_cycles: this.getIntSetting('total_cycles', 0),
			total_quests_completed: this.getIntSetting('total_quests_completed', 0),
			total_quests_failed: this.getIntSetting('total_quests_failed', 0),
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
			console.log('[Kyoka Quest] Restored persistent database snapshot from GitHub Gist.');
			return true;
		} catch {
			return false;
		}
	}

	close(): void {
		this.writeJsonSnapshot();
		if (this.sqliteDb && typeof this.sqliteDb.close === 'function') {
			try {
				this.sqliteDb.close();
			} catch {
				// ignore close error
			}
			this.sqliteDb = null;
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
