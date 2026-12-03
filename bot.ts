import * as fs from 'node:fs';
import * as path from 'node:path';
import { GatewayDispatchEvents } from 'discord-api-types/v10';
import { WebSocketShardEvents } from '@discordjs/ws';
import { ClientQuest } from './src/client';
import { KyokaDatabase } from './src/database';
import { startKyokaServer, ServerRuntimeStatus } from './src/server';
import { detectDiscordAccount, REQUIRED_KYOKA_QUEST_INTENTS } from './src/intents';

const BOT_NAME = 'Kyoka Quest';

/** Load .env manually so any Node.js version (20/22/24/26) works without CLI flags. */
function loadDotEnvSafe(): void {
	const envPath = path.join(process.cwd(), '.env');
	if (!fs.existsSync(envPath)) return;
	try {
		const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith('#')) continue;
			const eqIdx = trimmed.indexOf('=');
			if (eqIdx <= 0) continue;
			const key = trimmed.slice(0, eqIdx).trim();
			let val = trimmed.slice(eqIdx + 1).trim();
			if (
				(val.startsWith('"') && val.endsWith('"')) ||
				(val.startsWith("'") && val.endsWith("'"))
			) {
				val = val.slice(1, -1);
			}
			if (process.env[key] === undefined || process.env[key] === '') {
				process.env[key] = val;
			}
		}
	} catch {
		// Ignore malformed .env
	}
}

loadDotEnvSafe();

function normalizeToken(raw: string | undefined): string {
	if (!raw) return '';
	let clean = raw.trim();
	if (
		(clean.startsWith('"') && clean.endsWith('"')) ||
		(clean.startsWith("'") && clean.endsWith("'"))
	) {
		clean = clean.slice(1, -1).trim();
	}
	return clean.replace(/^Bot\s+/i, '').trim();
}

const runOnce =
	process.argv.includes('--once') ||
	process.env.GITHUB_ACTIONS === 'true' ||
	process.env.KEEP_ALIVE === 'false';

const intervalMinutes = Math.max(
	5,
	Number(process.env.QUEST_CHECK_INTERVAL_MINUTES) || 30,
);
const intervalMs = intervalMinutes * 60 * 1000;

const runtime: ServerRuntimeStatus = {
	status: 'starting',
	discordConnected: false,
	currentTask: 'Initializing Kyoka Quest database & web dashboard...',
	nextCycleAt: null,
	lastError: null,
	bootedAt: Date.now(),
};

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processQuestsOnClient(
	client: ClientQuest,
	db: KyokaDatabase,
): Promise<void> {
	const cycleId = db.startCycleLog();
	runtime.status = 'running_cycle';
	runtime.lastError = null;

	let questsFound = 0;
	let questsCompleted = 0;
	let questsFailed = 0;
	let summary = 'No valid quests available.';

	try {
		if (client.accountMode === 'bot') {
			summary = 'Online as Discord Bot application (Quests REST /quests/@me requires a user account token).';
			runtime.currentTask = 'Online 24/7 as Bot • Waiting for user-token quest mode';
			console.log(`[${BOT_NAME}] Connected cleanly as Bot account. Note: Discord /quests/@me API is only accessible with a User token; Gateway stays online 24/7 cleanly.`);
			db.finishCycleLog(cycleId, {
				quests_found: 0,
				quests_completed: 0,
				quests_failed: 0,
				status: 'completed',
				summary,
			});
			await db.syncToCloud();
			return;
		}

		runtime.currentTask = 'Fetching available Discord quests...';
		await client.fetchQuests(false);
		const questsValid = client.questManager!.filterQuestsValidToDo();
		questsFound = questsValid.length;
		console.log(`[${BOT_NAME}] Found ${questsValid.length} valid quests to do.`);

		for (const q of questsValid) {
			const taskTypes = Object.keys(q.config.task_config_v2?.tasks || {});
			db.upsertQuest({
				quest_id: q.id,
				quest_name: q.config.messages.quest_name,
				app_name: q.config.application.name,
				task_types: taskTypes,
				status: 'in_progress',
				enrolled_at: q.userStatus?.enrolled_at || new Date().toISOString(),
				incrementAttempt: true,
			});
		}

		runtime.currentTask =
			questsValid.length > 0
				? `Completing ${questsValid.length} active quest(s)...`
				: 'Online & monitoring quests';

		const results = await Promise.allSettled(
			questsValid.map((quest) =>
				client.questManager!.doingQuest(quest).then(() => quest),
			),
		);

		for (let i = 0; i < results.length; i++) {
			const q = questsValid[i];
			const r = results[i];
			const taskTypes = Object.keys(q.config.task_config_v2?.tasks || {});
			if (r.status === 'fulfilled' && q.isCompleted()) {
				questsCompleted++;
				db.upsertQuest({
					quest_id: q.id,
					quest_name: q.config.messages.quest_name,
					app_name: q.config.application.name,
					task_types: taskTypes,
					status: 'completed',
					completed_at: q.userStatus?.completed_at || new Date().toISOString(),
					last_error: null,
				});
			} else if (r.status === 'rejected') {
				questsFailed++;
				db.upsertQuest({
					quest_id: q.id,
					quest_name: q.config.messages.quest_name,
					app_name: q.config.application.name,
					task_types: taskTypes,
					status: 'failed',
					last_error: String(r.reason?.message || r.reason || 'Unknown error'),
				});
			} else {
				db.upsertQuest({
					quest_id: q.id,
					quest_name: q.config.messages.quest_name,
					app_name: q.config.application.name,
					task_types: taskTypes,
					status: q.isCompleted() ? 'completed' : 'pending',
					completed_at: q.userStatus?.completed_at || null,
				});
				if (q.isCompleted()) questsCompleted++;
			}
		}

		summary = `Found ${questsFound}, completed ${questsCompleted}, failed ${questsFailed}.`;
		if (questsCompleted > 0) {
			client.sendWebhookMessage(
				`⚡ **${BOT_NAME}** completed **${questsCompleted}** quest(s)! (Total all-time: **${db.getStats().total_quests_completed + questsCompleted}**)`,
			);
		}
		console.log(`[${BOT_NAME}] Cycle complete (${summary}).`);

		db.finishCycleLog(cycleId, {
			quests_found: questsFound,
			quests_completed: questsCompleted,
			quests_failed: questsFailed,
			status: 'completed',
			summary,
		});
		await db.syncToCloud();
	} catch (err: any) {
		const message = err instanceof Error ? err.message : String(err);
		runtime.lastError = message;
		console.error(`[${BOT_NAME}] Quest cycle error:`, message);
		db.finishCycleLog(cycleId, {
			quests_found: questsFound,
			quests_completed: questsCompleted,
			quests_failed: questsFailed,
			status: 'error',
			summary: message,
		});
		await db.syncToCloud();
	}
}

async function connectAndAwaitReady(
	token: string,
	db: KyokaDatabase,
): Promise<ClientQuest> {
	runtime.currentTask = 'Validating Discord token & Gateway intents...';
	const account = await detectDiscordAccount(token);
	console.log(
		`[${BOT_NAME}] Account verified: @${account.username} (${account.userId}) | Type: ${account.mode.toUpperCase()}`,
	);

	const client = new ClientQuest(token, {
		mode: account.mode,
		authorizedPrivilegedIntents: account.authorizedPrivilegedIntents,
		requestedIntents: REQUIRED_KYOKA_QUEST_INTENTS,
	});

	await new Promise<void>((resolve, reject) => {
		let settled = false;
		let lastGatewayErr: string | null = null;
		const finish = (err?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(safetyTimeout);
			if (err) reject(err);
			else resolve();
		};

		const safetyTimeout = setTimeout(() => {
			finish(new Error('Timed out waiting 90s for Discord Gateway Ready event. Check TOKEN validity.'));
		}, 90_000);

		client.once(GatewayDispatchEvents.Ready, ({ data }) => {
			runtime.discordConnected = true;
			runtime.status = 'online';
			runtime.lastError = null;
			db.setSetting('last_user_id', data.user.id);
			db.setSetting('last_username', data.user.username);
			if (process.env.GITHUB_ACTIONS === 'true') {
				console.log(`[${BOT_NAME}] Logged in!`);
			} else {
				console.log(`[${BOT_NAME}] Online 24/7 as @${data.user.username} (${data.user.id})`);
			}
			finish();
		});

		client.websocketManager.on(WebSocketShardEvents.Error, (err: any) => {
			const msg = err?.error?.message || err?.message || String(err);
			lastGatewayErr = msg;
		});

		client.websocketManager.on(WebSocketShardEvents.Closed, (ev: any) => {
			const code = typeof ev === 'number' ? ev : ev?.code ?? ev?.data?.code ?? 'unknown';
			runtime.discordConnected = false;
			if (!settled) {
				const detail = lastGatewayErr ? ` (${lastGatewayErr})` : '';
				finish(new Error(`Discord Gateway closed during login (code ${code})${detail}.`));
			} else {
				console.warn(`[${BOT_NAME}] Discord Gateway disconnected (code ${code}). Will reconnect automatically.`);
				runtime.status = 'error';
				runtime.currentTask = 'Reconnecting to Discord Gateway...';
			}
		});

		client.connect().catch((err) => {
			finish(err instanceof Error ? err : new Error(String(err)));
		});
	});

	return client;
}

async function main() {
	console.log(`⚡ Starting ${BOT_NAME}...`);
	const db = new KyokaDatabase();
	await db.init();
	const stats = db.getStats();
	console.log(
		`[${BOT_NAME}] Database ready (${stats.db_engine.toUpperCase()} @ ${stats.db_path}) | Past Completed: ${stats.total_quests_completed} | Past Cycles: ${stats.total_cycles}`,
	);

	const web = runOnce ? null : startKyokaServer(db, runtime);
	let activeClient: ClientQuest | null = null;
	let shuttingDown = false;

	const shutdown = async (signal: string) => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.log(`[${BOT_NAME}] Received ${signal}. Saving database and shutting down...`);
		if (activeClient) {
			try {
				await activeClient.destroy();
			} catch {
				// Ignore
			}
		}
		await db.syncToCloud();
		db.close();
		if (web) await web.stop();
		process.exit(0);
	};

	process.on('SIGINT', () => void shutdown('SIGINT'));
	process.on('SIGTERM', () => void shutdown('SIGTERM'));

	const token = normalizeToken(process.env.TOKEN || process.env.DISCORD_TOKEN);
	if (!token) {
		runtime.status = 'error';
		runtime.discordConnected = false;
		runtime.currentTask = 'Missing TOKEN environment variable!';
		runtime.lastError = 'Set TOKEN in .env or Render Environment Variables.';
		console.error(`[${BOT_NAME}] ERROR: TOKEN environment variable is missing!`);
		if (runOnce) {
			db.close();
			process.exit(1);
		}
		while (!shuttingDown) {
			await sleep(60_000);
		}
		return;
	}

	if (runOnce) {
		try {
			activeClient = await connectAndAwaitReady(token, db);
			await processQuestsOnClient(activeClient, db);
		} finally {
			if (activeClient) {
				await activeClient.destroy().catch(() => {});
			}
			db.close();
		}
		process.exit(0);
	}

	// Persistent 24/7 mode: keep Discord Gateway connected online continuously & auto-reconnect if dropped!
	while (!shuttingDown) {
		try {
			if (!activeClient || !runtime.discordConnected) {
				if (activeClient) {
					await activeClient.destroy().catch(() => {});
					activeClient = null;
				}
				runtime.status = 'starting';
				runtime.currentTask = 'Connecting to Discord Gateway...';
				activeClient = await connectAndAwaitReady(token, db);
			}

			await processQuestsOnClient(activeClient, db);
			if (shuttingDown) break;

			const nextTime = new Date(Date.now() + intervalMs);
			runtime.status = runtime.discordConnected ? 'online' : 'idle';
			runtime.nextCycleAt = nextTime.toISOString();
			runtime.currentTask = `Online 24/7 • Next quest scan in ${intervalMinutes}m`;
			console.log(`[${BOT_NAME}] Staying ONLINE 24/7. Next quest scan at ${runtime.nextCycleAt}...`);

			// Wake early if Discord disconnects while sleeping
			const endWait = Date.now() + intervalMs;
			while (!shuttingDown && runtime.discordConnected && Date.now() < endWait) {
				await sleep(Math.min(10_000, endWait - Date.now()));
			}
		} catch (err: any) {
			const msg = err instanceof Error ? err.message : String(err);
			const isFatalAuthOrIntent =
				msg.includes('401') ||
				msg.includes('4004') ||
				msg.includes('4013') ||
				msg.includes('4014') ||
				msg.includes('invalid intents') ||
				msg.includes('Startup intent validation failed');
			const retrySeconds = isFatalAuthOrIntent ? 300 : 20;
			runtime.discordConnected = false;
			runtime.status = 'error';
			runtime.lastError = msg;
			runtime.currentTask = `Connection error (${msg}). Retrying in ${retrySeconds}s...`;
			console.error(`[${BOT_NAME}] Connection error:`, msg);
			if (activeClient) {
				await activeClient.destroy().catch(() => {});
				activeClient = null;
			}
			await sleep(retrySeconds * 1000);
		}
	}
}

process.on('unhandledRejection', (reason: any) => {
	console.error(`[${BOT_NAME}] Unhandled Rejection:`, reason?.message || reason);
});

process.on('uncaughtException', (error) => {
	console.error(`[${BOT_NAME}] Uncaught Exception:`, error.message);
});

void main();
