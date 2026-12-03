import { GatewayDispatchEvents } from 'discord-api-types/v10';
import { ClientQuest } from './src/client';
import { KyokaDatabase } from './src/database';
import { startKyokaServer, ServerRuntimeStatus } from './src/server';

const BOT_NAME = 'Kyoka Quest';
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
	currentTask: 'Initializing Kyoka Quest database & web dashboard...',
	nextCycleAt: null,
	lastError: null,
	bootedAt: Date.now(),
};

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSingleCycle(
	token: string,
	db: KyokaDatabase,
): Promise<void> {
	const cycleId = db.startCycleLog();
	runtime.status = 'running_cycle';
	runtime.currentTask = 'Connecting to Discord Gateway...';
	runtime.lastError = null;

	const client = new ClientQuest(token);

	let questsFound = 0;
	let questsCompleted = 0;
	let questsFailed = 0;
	let summary = 'No valid quests available.';

	try {
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			const finish = (err?: Error) => {
				if (settled) return;
				settled = true;
				if (err) reject(err);
				else resolve();
			};

			const safetyTimeout = setTimeout(() => {
				finish(new Error('Quest cycle timed out waiting for Discord Ready event.'));
			}, 150_000);

			client.once(GatewayDispatchEvents.Ready, async ({ data }) => {
				clearTimeout(safetyTimeout);
				try {
					db.setSetting('last_user_id', data.user.id);
					db.setSetting('last_username', data.user.username);
					if (process.env.GITHUB_ACTIONS === 'true') {
						console.log(`[${BOT_NAME}] Logged in!`);
					} else {
						console.log(`[${BOT_NAME}] Logged in as @${data.user.username}`);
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
							: 'No new quests to complete';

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
								completed_at:
									q.userStatus?.completed_at || new Date().toISOString(),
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
					console.log(`[${BOT_NAME}] All quests processed (${summary}). Disconnecting gateway...`);
					finish();
				} catch (innerErr: any) {
					finish(innerErr instanceof Error ? innerErr : new Error(String(innerErr)));
				}
			});

			client.connect().catch((err) => {
				clearTimeout(safetyTimeout);
				finish(err instanceof Error ? err : new Error(String(err)));
			});
		});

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
		runtime.status = 'error';
		console.error(`[${BOT_NAME}] Cycle error:`, message);
		db.finishCycleLog(cycleId, {
			quests_found: questsFound,
			quests_completed: questsCompleted,
			quests_failed: questsFailed,
			status: 'error',
			summary: message,
		});
		await db.syncToCloud();
	} finally {
		try {
			await client.destroy();
		} catch {
			// Ignore disconnect cleanup error
		}
	}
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

	let shuttingDown = false;
	const shutdown = async (signal: string) => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.log(`[${BOT_NAME}] Received ${signal}. Saving database and shutting down...`);
		await db.syncToCloud();
		db.close();
		if (web) await web.stop();
		process.exit(0);
	};

	process.on('SIGINT', () => void shutdown('SIGINT'));
	process.on('SIGTERM', () => void shutdown('SIGTERM'));

	const token = process.env.TOKEN?.trim();
	if (!token) {
		runtime.status = 'error';
		runtime.currentTask = 'Missing TOKEN environment variable!';
		runtime.lastError = 'Set TOKEN in .env or Render Environment Variables.';
		console.error(`[${BOT_NAME}] ERROR: TOKEN environment variable is missing!`);
		if (runOnce) {
			db.close();
			process.exit(1);
		}
		// Keep Render HTTP server alive so healthcheck doesn't trigger crash loop while waiting for TOKEN config
		while (!shuttingDown) {
			await sleep(60_000);
		}
		return;
	}

	if (runOnce) {
		await runSingleCycle(token, db);
		db.close();
		process.exit(0);
	}

	// 24/7 continuous scheduler loop for Render
	while (!shuttingDown) {
		await runSingleCycle(token, db);
		if (shuttingDown) break;
		const nextTime = new Date(Date.now() + intervalMs);
		runtime.status = 'idle';
		runtime.nextCycleAt = nextTime.toISOString();
		runtime.currentTask = `Sleeping until next cycle (${intervalMinutes}m interval)`;
		console.log(`[${BOT_NAME}] Sleeping ${intervalMinutes} minute(s) until ${runtime.nextCycleAt}...`);
		await sleep(intervalMs);
	}
}

process.on('unhandledRejection', (reason: any) => {
	console.error(`[${BOT_NAME}] Unhandled Rejection:`, reason?.message || reason);
});

process.on('uncaughtException', (error) => {
	console.error(`[${BOT_NAME}] Uncaught Exception:`, error.message);
});

void main();
