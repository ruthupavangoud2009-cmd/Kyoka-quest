import * as fs from 'node:fs';
import * as path from 'node:path';
import { GatewayDispatchEvents } from 'discord-api-types/v10';
import { WebSocketShardEvents } from '@discordjs/ws';
import { UserStatusBioStore } from './src/bioGate';
import { ClientQuest } from './src/client';
import {
	type CommandRuntimeContext,
	DEFAULT_OWNER_IDS,
	handleInteraction,
	registerSlashCommands,
} from './src/commands';
import { type KeepOnlineConfig, KyokaDatabase } from './src/database';
import { syncApplicationEmojis } from './src/emojis';
import {
	PRIVILEGED_INTENT_BITS,
	REQUIRED_KYOKA_QUEST_INTENTS,
	detectDiscordAccount,
	selectBotGatewayIntents,
} from './src/intents';
import { handlePrefixMessage } from './src/prefix';
import {
	claimQuestsForUserToken,
	executeQuestsForUserToken,
	executeQuestsOnUserClient,
	isUserRunActive,
	scanQuestsForUserToken,
} from './src/questRunner';
import { type RpcConfig, applyGatewayPresence } from './src/rpc';
import { startKyokaServer, type ServerRuntimeStatus } from './src/server';
import { type VcConfig, applyGatewayVoiceState } from './src/voice';
import { startCryptoSweeperLoop } from './src/crypto';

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

function collectCandidateUserTokens(db: KyokaDatabase): string[] {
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
	return candidateTokens;
}

async function runAllConfiguredAccounts(
	client: ClientQuest,
	db: KyokaDatabase,
): Promise<{ accountsRun: number; totalCompleted: number; summary: string }> {
	if (client.accountMode === 'user') {
		const res = await executeQuestsOnUserClient(client, db, runtime);
		return {
			accountsRun: 1,
			totalCompleted: res.questsCompleted,
			summary: res.summary,
		};
	}

	const candidateTokens = collectCandidateUserTokens(db);
	if (candidateTokens.length === 0) {
		runtime.status = 'online';
		runtime.currentTask = `Online 24/7 • Prefix ${db.getPrefix()} & Slash commands active`;
		return {
			accountsRun: 0,
			totalCompleted: 0,
			summary: 'No USER_TOKEN or /set-token accounts configured.',
		};
	}

	const limit = db.getConcurrencyLimit();
	let accountsRun = 0;
	let totalCompleted = 0;
	let cursor = 0;
	const workerCount = Math.min(limit, candidateTokens.length);

	const worker = async () => {
		while (cursor < candidateTokens.length) {
			const idx = cursor++;
			const userTok = candidateTokens[idx];
			try {
				const res = await executeQuestsForUserToken(userTok, db, runtime);
				accountsRun++;
				totalCompleted += res.questsCompleted;
			} catch (err: any) {
				console.warn(
					`[${BOT_NAME}] Hybrid user quest cycle warning:`,
					err?.message || String(err),
				);
			}
		}
	};

	await Promise.all(Array.from({ length: workerCount }, () => worker()));
	return {
		accountsRun,
		totalCompleted,
		summary: `Processed ${accountsRun}/${candidateTokens.length} account(s) concurrently (limit ${limit}), completed ${totalCompleted} quest(s).`,
	};
}

async function main() {
	console.log(`⚡ Starting ${BOT_NAME}...`);
	const db = new KyokaDatabase();
	await db.init();
	runtime.prefix = db.getPrefix();
	runtime.rpcConfig = db.getRpcConfig();
	const stats = db.getStats();
	console.log(
		`[${BOT_NAME}] Database ready (${stats.db_engine.toUpperCase()} @ ${stats.db_path}) | Past Completed: ${stats.total_quests_completed} | Prefix: ${runtime.prefix}`,
	);

	const web = runOnce ? null : startKyokaServer(db, runtime);
	const statusBioStore = new UserStatusBioStore();
	let activeClient: ClientQuest | null = null;
	const userRpcClients = new Map<string, ClientQuest>();
	let activeOwnerIds: string[] = [];
	let shuttingDown = false;
	let reconnectRequested = false;

	const destroyUserRpcClient = async (targetUserId?: string) => {
		if (targetUserId) {
			const existing = userRpcClients.get(targetUserId);
			if (existing) {
				try {
					await existing.destroy();
				} catch {
					// Ignore
				}
				userRpcClients.delete(targetUserId);
			}
			return;
		}
		for (const [uid, existing] of userRpcClients.entries()) {
			try {
				await existing.destroy();
			} catch {
				// Ignore
			}
			userRpcClients.delete(uid);
		}
	};

	const ensureUserGatewayClient = async (
		key: string,
		userToken: string,
	): Promise<ClientQuest> => {
		let userClient = userRpcClients.get(key);
		if (userClient) return userClient;

		if (userToken.trim().startsWith('Bot ')) {
			throw new Error('Linked account token is not a Discord User session.');
		}
		userClient = new ClientQuest(userToken, {
			mode: 'user',
			authorizedPrivilegedIntents: 0,
			requestedIntents: 0,
		});
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(
				() => reject(new Error('Timed out connecting User Gateway client.')),
				15_000,
			);
			userClient!.once(GatewayDispatchEvents.Ready, () => {
				clearTimeout(timer);
				resolve();
			});
			userClient!.connect().catch((err) => {
				clearTimeout(timer);
				reject(err);
			});
		});

		const reapplyUserState = () => {
			if (!userClient) return;
			const latestRpc = db.getUserRpcConfig(key);
			if (latestRpc && latestRpc.enabled && latestRpc.mode !== 'off') {
				void applyGatewayPresence(
					userClient.websocketManager,
					latestRpc,
					fetch,
					userToken,
				).catch(() => {});
			}
			const latestVc = db.getUserVcConfig(key);
			if (latestVc && latestVc.enabled && latestVc.guildId && latestVc.channelId) {
				void applyGatewayVoiceState(userClient.websocketManager, latestVc).catch(
					() => {},
				);
			}
			const latestOnline = db.getUserKeepOnline(key);
			if (latestOnline && latestOnline.active && (!latestRpc || !latestRpc.enabled || latestRpc.mode === 'off')) {
				void userClient.websocketManager
					.send(0, {
						op: 3,
						d: { since: 0, activities: [], status: latestOnline.status || 'online', afk: false },
					})
					.catch(() => {});
			}
		};
		userClient.on(GatewayDispatchEvents.Ready, reapplyUserState);
		userClient.on(GatewayDispatchEvents.Resumed, reapplyUserState);
		userClient.on(GatewayDispatchEvents.VoiceStateUpdate, (vs: any) => {
			if (!userClient) return;
			const uid = String(vs?.user_id || vs?.member?.user?.id || '');
			if (uid && uid !== key) return;
			if (!vs?.channel_id) {
				const latestVc = db.getUserVcConfig(key);
				if (latestVc && latestVc.enabled && latestVc.guildId && latestVc.channelId) {
					setTimeout(() => {
						const stillEnabled = db.getUserVcConfig(key);
						if (stillEnabled && stillEnabled.enabled && userRpcClients.get(key) === userClient) {
							void applyGatewayVoiceState(userClient.websocketManager, stillEnabled).catch(
								() => {},
							);
						}
					}, 1500);
				}
			}
		});
		userRpcClients.set(key, userClient);
		return userClient;
	};

	const applyRpc = async (cfg: RpcConfig, userId?: string): Promise<void> => {
		if (!activeClient) return;

		if (activeClient.accountMode === 'bot' && cfg.target === 'user') {
			const key = userId || 'env_user';
			if (!cfg.enabled || cfg.mode === 'off') {
				const vcActive = db.getUserVcConfig(key)?.enabled;
				const onlineActive = db.getUserKeepOnline(key)?.active;
				if ((vcActive || onlineActive) && userRpcClients.has(key)) {
					await applyGatewayPresence(userRpcClients.get(key)!.websocketManager, cfg);
				} else {
					await destroyUserRpcClient(key);
				}
				return;
			}
			const saved = userId ? db.getUserToken(userId)?.token : undefined;
			const userToken = saved || getEnvUserToken();
			if (!userToken) {
				throw new Error(
					'Link your Discord User token with /link (or *link in DM) first to run User RPC.',
				);
			}
			const userClient = await ensureUserGatewayClient(key, userToken);
			await applyGatewayPresence(userClient.websocketManager, cfg, fetch, userToken);
			return;
		}

		runtime.rpcConfig = cfg;
		await applyGatewayPresence(activeClient.websocketManager, cfg);
	};

	const applyVc = async (cfg: VcConfig, userId?: string): Promise<void> => {
		const key = userId || 'env_user';
		const saved = userId ? db.getUserToken(userId)?.token : undefined;
		const userToken = saved || getEnvUserToken();
		if (!userToken) {
			throw new Error(
				'Link your Discord User token with /link (or *link in DM) first to join a Voice Channel.',
			);
		}
		if (!cfg.enabled || !cfg.channelId) {
			const existing = userRpcClients.get(key);
			if (existing) {
				await applyGatewayVoiceState(existing.websocketManager, cfg);
				const rpcCfg = db.getUserRpcConfig(key);
				const onlineActive = db.getUserKeepOnline(key)?.active;
				if (!onlineActive && (!rpcCfg || !rpcCfg.enabled || rpcCfg.mode === 'off')) {
					await destroyUserRpcClient(key);
				}
			}
			return;
		}
		const userClient = await ensureUserGatewayClient(key, userToken);
		await applyGatewayVoiceState(userClient.websocketManager, cfg);
	};

	const applyKeepOnline = async (cfg: KeepOnlineConfig, userId?: string): Promise<void> => {
		const key = userId || 'env_user';
		const saved = userId ? db.getUserToken(userId)?.token : undefined;
		const userToken = saved || getEnvUserToken();
		if (!userToken) {
			throw new Error('Link your Discord User token with /link first to keep your account online.');
		}
		if (!cfg.enabled || new Date(cfg.expiresAt).getTime() <= Date.now()) {
			const rpcCfg = db.getUserRpcConfig(key);
			const vcActive = db.getUserVcConfig(key)?.enabled;
			if (!vcActive && (!rpcCfg || !rpcCfg.enabled || rpcCfg.mode === 'off')) {
				await destroyUserRpcClient(key);
			}
			return;
		}
		const userClient = await ensureUserGatewayClient(key, userToken);
		const existingRpc = db.getUserRpcConfig(key);
		if (existingRpc && existingRpc.enabled && existingRpc.mode !== 'off') {
			await applyGatewayPresence(
				userClient.websocketManager,
				{ ...existingRpc, status: cfg.status },
				fetch,
				userToken,
			);
		} else {
			await userClient.websocketManager.send(0, {
				op: 3,
				d: { since: 0, activities: [], status: cfg.status || 'online', afk: false },
			});
		}
	};

	const connectAndAwaitReady = async (token: string): Promise<ClientQuest> => {
		runtime.currentTask = 'Validating Discord token & Gateway intents...';
		const account = await detectDiscordAccount(token);
		runtime.accountMode = account.mode;
		activeOwnerIds = account.ownerIds || [];

		const requestedIntents =
			account.mode === 'bot'
				? selectBotGatewayIntents(account.authorizedPrivilegedIntents)
				: REQUIRED_KYOKA_QUEST_INTENTS;

		console.log(
			`[${BOT_NAME}] Account verified: @${account.username} (${account.userId}) | Type: ${account.mode.toUpperCase()}`,
		);
		if (account.mode === 'bot') {
			const hasMsgContent =
				(requestedIntents & PRIVILEGED_INTENT_BITS.MessageContent) !== 0;
			console.log(
				hasMsgContent
					? `[${BOT_NAME}] Prefix commands (${db.getPrefix()}) active in ALL server channels & DMs (Message Content Intent authorized).`
					: `[${BOT_NAME}] Prefix commands (${db.getPrefix()}) active in DMs & @mentions (enable Message Content Intent in Discord Developer Portal for unmentioned channel prefix messages).`,
			);
		}

		const client = new ClientQuest(token, {
			mode: account.mode,
			authorizedPrivilegedIntents: account.authorizedPrivilegedIntents,
			requestedIntents,
		});

		const makeCommandContext = (appId: string): CommandRuntimeContext => ({
			db,
			runtime,
			applicationId: appId,
			accountMode: account.mode,
			getEnvUserToken,
			getStaticOwnerIds: () => activeOwnerIds,
			detectAccount: detectDiscordAccount,
			scanQuests: scanQuestsForUserToken,
			executeQuests: executeQuestsForUserToken,
			claimQuests: claimQuestsForUserToken,
			isRunActive: isUserRunActive,
			applyRpc,
			applyVc,
			applyKeepOnline,
			statusBioStore,
			getBotToken: () => (account.mode === 'bot' ? token : ''),
			syncCommands:
				account.mode === 'bot'
					? () => registerSlashCommands(client, appId)
					: undefined,
			requestReconnect: async () => {
				reconnectRequested = true;
			},
			runAllAccounts: () => runAllConfiguredAccounts(client, db),
		});

		let resolvedAppId = account.userId;

		if (account.mode === 'bot') {
			const alertCooldowns = new Map<string, number>();
			const notifyOwnerAlert = async (alertKey: string, title: string, detail: string) => {
				const last = alertCooldowns.get(alertKey) || 0;
				if (Date.now() - last < 5 * 60_000) return;
				alertCooldowns.set(alertKey, Date.now());
				const owners = Array.from(
					new Set([
						...DEFAULT_OWNER_IDS,
						...activeOwnerIds,
						...db.getExtraOwners(),
						...String(process.env.OWNER_ID || '').split(',').map((s) => s.trim()).filter(Boolean),
					]),
				);
				for (const oid of owners) {
					try {
						const dm = await (client.api as any).users.createDM(oid);
						if (dm?.id) {
							await (client.api as any).channels.createMessage(dm.id, {
								embeds: [{ title, color: 0xed4245, description: detail, timestamp: new Date().toISOString() }],
							});
						}
					} catch {
						// Ignore if owner DMs are closed
					}
				}
			};
			if (!db.pgEnabled) {
				void notifyOwnerAlert(
					'supabase_down',
					'🚨 Kyoka Alert: Supabase Disconnected',
					`Supabase is NOT connected (\`${db.pgError || 'Missing SUPABASE_URL + SUPABASE_SECRET_KEY'}\`).\n` +
						`Fix: Set \`SUPABASE_URL\` + \`SUPABASE_SECRET_KEY\` (or \`SUPABASE_SERVICE_ROLE_KEY\`) in Render Environment and run \`supabase_schema.sql\` in Supabase SQL Editor.`,
				);
			}
			try {
				(client.rest as any)?.on?.('rateLimited', (info: any) => {
					void notifyOwnerAlert(
						'rate_limit',
						'⚠️ Kyoka Alert: Discord Rate Limit',
						`Route: \`${info?.route || 'unknown'}\` • Retry after: \`${info?.timeToReset ?? info?.retryAfter ?? '?'}ms\``,
					);
				});
			} catch {
				// Ignore if rest emitter unavailable
			}
			client.on(GatewayDispatchEvents.InteractionCreate, ({ data }) => {
				const appId = String((data as any)?.application_id || resolvedAppId);
				void handleInteraction(client, data, makeCommandContext(appId));
			});
			client.on(GatewayDispatchEvents.PresenceUpdate, ({ data }) => {
				statusBioStore.ingestPresence(data);
			});
			client.on(GatewayDispatchEvents.GuildCreate, ({ data }) => {
				statusBioStore.ingestGuildCreate(data);
			});
		}

		client.on(GatewayDispatchEvents.MessageCreate, ({ data }) => {
			void handlePrefixMessage(
				client,
				data,
				makeCommandContext(resolvedAppId),
				account.userId,
			);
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
					resolvedAppId = String(
						(data as any).application?.id || account.userId,
					);
					try {
						await syncApplicationEmojis(client.rest, resolvedAppId);
						runtime.registeredCommands = await registerSlashCommands(
							client,
							resolvedAppId,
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
	};

	const shutdown = async (signal: string) => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.log(
			`[${BOT_NAME}] Received ${signal}. Saving database and shutting down...`,
		);
		await destroyUserRpcClient();
		if (activeClient) {
			try {
				await activeClient.destroy();
			} catch {
				// Ignore
			}
		}
		await db.syncToCloud();
		await db.flushPostgres();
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
			activeClient = await connectAndAwaitReady(token);
			await runAllConfiguredAccounts(activeClient, db);
		} finally {
			await destroyUserRpcClient();
			if (activeClient) {
				await activeClient.destroy().catch(() => {});
			}
			await db.flushPostgres();
			db.close();
		}
		process.exit(0);
	}

	// Persistent 24/7 loop: keeps Gateway online, reapplies saved RPC, runs quests dynamically
	while (!shuttingDown) {
		try {
			if (!activeClient || !runtime.discordConnected || reconnectRequested) {
				reconnectRequested = false;
				await destroyUserRpcClient();
				if (activeClient) {
					await activeClient.destroy().catch(() => {});
					activeClient = null;
				}
				runtime.status = 'starting';
				runtime.currentTask = 'Connecting to Discord Gateway...';
				activeClient = await connectAndAwaitReady(token);

				const savedRpc = db.getRpcConfig();
				if (savedRpc.enabled && savedRpc.mode !== 'off') {
					await applyRpc(savedRpc).catch((rpcErr) => {
						console.warn(
							`[${BOT_NAME}] Could not restore saved Bot RPC:`,
							rpcErr?.message || rpcErr,
						);
					});
				}
				for (const item of db.listUserRpcConfigs()) {
					void applyRpc(item.config, item.discordUserId).catch((err) => {
						console.warn(
							`[${BOT_NAME}] Could not restore RPC for user ${item.discordUserId}:`,
							err?.message || err,
						);
					});
				}
				for (const item of db.listUserVcConfigs()) {
					void applyVc(item.config, item.discordUserId).catch((err) => {
						console.warn(
							`[${BOT_NAME}] Could not restore VC for user ${item.discordUserId}:`,
							err?.message || err,
						);
					});
				}
				for (const item of db.listUserKeepOnlineConfigs()) {
					void applyKeepOnline(item.config, item.discordUserId).catch((err) => {
						console.warn(
							`[${BOT_NAME}] Could not restore Keep-Online for user ${item.discordUserId}:`,
							err?.message || err,
						);
					});
				}
				setInterval(() => {
					for (const item of db.listUserVcConfigs()) {
						if (!userRpcClients.has(item.discordUserId)) {
							void applyVc(item.config, item.discordUserId).catch(() => {});
						}
					}
					for (const item of db.listUserRpcConfigs()) {
						if (!userRpcClients.has(item.discordUserId)) {
							void applyRpc(item.config, item.discordUserId).catch(() => {});
						}
					}
					for (const item of db.listUserKeepOnlineConfigs()) {
						if (!userRpcClients.has(item.discordUserId)) {
							void applyKeepOnline(item.config, item.discordUserId).catch(() => {});
						}
					}
				}, 45_000);
				startCryptoSweeperLoop(db, {
					intervalMs: 60_000,
					onSweepLog: async (msg) => {
						const logChan = db.getLogChannelId();
						if (logChan && activeClient?.accountMode === 'bot') {
							await (activeClient.api as any).channels.createMessage(logChan, {
								content: msg,
							});
						}
					},
				});
			}

			const intervalMinutes = db.getCheckIntervalMinutes();
			if (intervalMinutes > 0) {
				await runAllConfiguredAccounts(activeClient, db);
			} else {
				runtime.status = 'online';
				runtime.currentTask = `Online 24/7 (auto-scan paused) • Prefix ${db.getPrefix()}`;
			}
			if (shuttingDown) break;

			const sleepMinutes = Math.max(1, db.getCheckIntervalMinutes() || 5);
			const nextTime = new Date(Date.now() + sleepMinutes * 60_000);
			runtime.status = runtime.discordConnected ? 'online' : 'idle';
			runtime.nextCycleAt =
				db.getCheckIntervalMinutes() === 0
					? 'Paused (manual /run only)'
					: nextTime.toISOString();
			runtime.currentTask =
				activeClient.accountMode === 'bot'
					? `Online 24/7 • Prefix ${db.getPrefix()} & ${(runtime.registeredCommands || []).length} / cmds`
					: `Online 24/7 • Next quest scan in ${sleepMinutes}m`;
			console.log(
				`[${BOT_NAME}] Staying ONLINE 24/7. Next cycle check at ${runtime.nextCycleAt}...`,
			);

			const endWait = Date.now() + sleepMinutes * 60_000;
			while (
				!shuttingDown &&
				!reconnectRequested &&
				runtime.discordConnected &&
				Date.now() < endWait
			) {
				await sleep(Math.min(5_000, endWait - Date.now()));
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
			await destroyUserRpcClient();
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
