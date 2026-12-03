import * as fs from 'node:fs';
import * as path from 'node:path';
import { GatewayDispatchEvents } from 'discord-api-types/v10';
import { WebSocketShardEvents } from '@discordjs/ws';
import { ClientQuest } from './src/client';
import { KyokaDatabase } from './src/database';
import { detectDiscordAccount, REQUIRED_KYOKA_QUEST_INTENTS } from './src/intents';
import { handleInteraction, registerSlashCommands } from './src/commands';
import {
	executeQuestsForUserToken,
	executeQuestsOnUserClient,
	isUserRunActive,
	scanQuestsForUserToken,
} from './src/questRunner';
import { startKyokaServer, type ServerRuntimeStatus } from './src/server';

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

function getEnvUserToken(): string {
	return normalizeToken(
		process.env.USER_TOKEN || process.env.DISCORD_USER_TOKEN,
	);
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
	registeredCommands: [],
	activeQuests: [],
};

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processCycle(
	client: ClientQuest,
	db: KyokaDatabase,
): Promise<void> {
	if (client.accountMode === 'user') {
		await executeQuestsOnUserClient(client, db, runtime);
		return;
	}

	// Hybrid Bot Mode: automate quests for USER_TOKEN and/or saved /set-token accounts
	const candidateTokens: string[] = [];
	const seenTokens = new Set<string>();

	const envUserToken = getEnvUserToken();
	if (envUserToken) {
		seenTokens.add(envUserToken);
		candidateTokens.push(envUserToken);
	}

	for (const summary of db.listUserConfigs()) {
		if (!summary.auto_run) continue;
		const saved = db.getUserToken(summary.discord_user_id);
		if (saved?.token && !seenTokens.has(saved.token)) {
			seenTokens.add(saved.token);
			candidateTokens.push(saved.token);
		}
	}

	if (candidateTokens.length === 0) {
		runtime.status = 'online';
		runtime.currentTask =
			'Online 24/7 • Slash commands active (use /set-token or /script)';
		return;
	}

	for (const userTok of candidateTokens) {
		try {
			await executeQuestsForUserToken(userTok, db, runtime);
		} catch (err: any) {
			console.warn(
				`[${BOT_NAME}] Hybrid user quest cycle warning:`,
				err?.message || String(err),
			);
		}
	}
}

async function connectAndAwaitReady(
	token: string,
	db: KyokaDatabase,
): Promise<ClientQuest> {
	runtime.currentTask = 'Validating Discord token & Gateway intents...';
	const account = await detectDiscordAccount(token);
	runtime.accountMode = account.mode;
	console.log(
		`[${BOT_NAME}] Account verified: @${account.username} (${account.userId}) | Type: ${account.mode.toUpperCase()}`,
	);

	const client = new ClientQuest(token, {
		mode: account.mode,
		authorizedPrivilegedIntents: account.authorizedPrivilegedIntents,
		requestedIntents: REQUIRED_KYOKA_QUEST_INTENTS,
	});

	if (account.mode === 'bot') {
		const fallbackAppId = account.userId;
		client.on(GatewayDispatchEvents.InteractionCreate, ({ data }) => {
			void handleInteraction(client, data, {
				db,
				runtime,
				applicationId: String((data as any)?.application_id || fallbackAppId),
				getEnvUserToken,
				detectAccount: detectDiscordAccount,
				scanQuests: scanQuestsForUserToken,
				executeQuests: executeQuestsForUserToken,
				isRunActive: isUserRunActive,
			});
		});
	}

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
			finish(
				new Error(
					'Timed out waiting 90s for Discord Gateway Ready event. Check TOKEN validity.',
				),
			);
		}, 90_000);

		client.once(GatewayDispatchEvents.Ready, async ({ data }) => {
			runtime.discordConnected = true;
			runtime.status = 'online';
			runtime.lastError = null;
			db.setSetting('last_user_id', data.user.id);
			db.setSetting('last_username', data.user.username);

			if (account.mode === 'bot') {
				const appId = String(
					(data as any).application?.id || account.userId,
				);
				try {
					runtime.registeredCommands = await registerSlashCommands(
						client,
						appId,
					);
				} catch (cmdErr: any) {
					console.error(
						`[${BOT_NAME}] Slash command sync error:`,
						cmdErr?.message || cmdErr,
					);
				}
			}

			if (process.env.GITHUB_ACTIONS === 'true') {
				console.log(`[${BOT_NAME}] Logged in!`);
			} else {
				console.log(
					`[${BOT_NAME}] Online 24/7 as @${data.user.username} (${data.user.id}) [${account.mode.toUpperCase()}]`,
				);
			}
			finish();
		});

		client.websocketManager.on(WebSocketShardEvents.Error, (err: any) => {
			const msg = err?.error?.message || err?.message || String(err);
			lastGatewayErr = msg;
		});

		client.websocketManager.on(WebSocketShardEvents.Closed, (ev: any) => {
			const code =
				typeof ev === 'number'
					? ev
					: ev?.code ?? ev?.data?.code ?? 'unknown';
			runtime.discordConnected = false;
			if (!settled) {
				const detail = lastGatewayErr ? ` (${lastGatewayErr})` : '';
				finish(
					new Error(
						`Discord Gateway closed during login (code ${code})${detail}.`,
					),
				);
			} else {
				console.warn(
					`[${BOT_NAME}] Discord Gateway disconnected (code ${code}). Will reconnect automatically.`,
				);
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
		console.log(
			`[${BOT_NAME}] Received ${signal}. Saving database and shutting down...`,
		);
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
		runtime.lastError =
			'Set TOKEN in .env or Render Environment Variables.';
		console.error(
			`[${BOT_NAME}] ERROR: TOKEN environment variable is missing!`,
		);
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
			await processCycle(activeClient, db);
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

			await processCycle(activeClient, db);
			if (shuttingDown) break;

			const nextTime = new Date(Date.now() + intervalMs);
			runtime.status = runtime.discordConnected ? 'online' : 'idle';
			runtime.nextCycleAt = nextTime.toISOString();
			runtime.currentTask =
				activeClient.accountMode === 'bot'
					? `Online 24/7 • ${(runtime.registeredCommands || []).length} slash cmd(s) active`
					: `Online 24/7 • Next quest scan in ${intervalMinutes}m`;
			console.log(
				`[${BOT_NAME}] Staying ONLINE 24/7. Next cycle at ${runtime.nextCycleAt}...`,
			);

			// Wake early if Discord disconnects while sleeping
			const endWait = Date.now() + intervalMs;
			while (
				!shuttingDown &&
				runtime.discordConnected &&
				Date.now() < endWait
			) {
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
	console.error(
		`[${BOT_NAME}] Unhandled Rejection:`,
		reason?.message || reason,
	);
});

process.on('uncaughtException', (error) => {
	console.error(`[${BOT_NAME}] Uncaught Exception:`, error.message);
});

void main();
