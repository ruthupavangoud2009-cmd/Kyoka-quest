import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { KyokaDatabase } from '../src/database.ts';
import { startKyokaServer } from '../src/server.ts';
import {
	REQUIRED_KYOKA_QUEST_INTENTS,
	BASE_BOT_PREFIX_INTENTS,
	DISCORD_INTENT_BITS,
	PRIVILEGED_INTENT_BITS,
	validateGatewayIntents,
	selectBotGatewayIntents,
	privilegedMaskFromAppFlags,
	buildIdentifyData,
	detectDiscordAccount,
} from '../src/intents.ts';
import {
	IGNORED_PROMO_QUEST_IDS,
	QUEST_DB,
	extractQuestDetails,
	formatDuration,
	getAutoQuestScript,
	renderProgressBar,
} from '../src/questCatalog.ts';
import {
	COMMAND_DOCS,
	KYOKA_SLASH_COMMANDS,
	getDiscordBadges,
	handleInteraction,
	registerSlashCommands,
	type CommandRuntimeContext,
} from '../src/commands.ts';
import { HELP_SELECT_ID, QUEST_SELECT_ID, RPC_SELECT_ID } from '../src/helpUi.ts';
import { handlePrefixMessage, tokenizePrefixArgs } from '../src/prefix.ts';
import {
	RPC_PRESETS,
	buildPresetRpcConfig,
	buildPresencePayload,
	generateDesktopRpcScript,
	resolveExternalRpcAssets,
} from '../src/rpc.ts';
import { applyGatewayVoiceState } from '../src/voice.ts';
import { UserStatusBioStore } from '../src/bioGate.ts';

test('KyokaDatabase persists state, quests, and cycles across restarts', async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-quest-db-'));
	const dbPath = path.join(tmpDir, 'kyoka-quest.db');

	try {
		const db1 = new KyokaDatabase(dbPath);
		await db1.init();

		assert.equal(db1.engine, 'sqlite');
		assert.equal(db1.getSetting('bot_name'), 'Kyoka Quest');

		const cycleId = db1.startCycleLog();
		db1.upsertQuest({
			quest_id: 'q-1001',
			quest_name: 'Play Test Game',
			app_name: 'Test Game',
			task_types: ['PLAY_ON_DESKTOP'],
			status: 'completed',
			completed_at: '2026-12-03T12:00:00.000Z',
			incrementAttempt: true,
		});
		db1.setSetting('last_username', 'kyoka_user');
		db1.finishCycleLog(cycleId, {
			quests_found: 1,
			quests_completed: 1,
			quests_failed: 0,
			status: 'completed',
			summary: 'Found 1, completed 1, failed 0.',
		});
		db1.close();

		// Re-open database in a fresh instance simulating a Render restart
		const db2 = new KyokaDatabase(dbPath);
		await db2.init();
		const stats = db2.getStats();
		assert.equal(stats.bot_name, 'Kyoka Quest');
		assert.equal(stats.total_cycles, 1);
		assert.equal(stats.total_quests_completed, 1);
		assert.equal(stats.last_username, 'kyoka_user');

		const quest = db2.getQuest('q-1001');
		assert.ok(quest);
		assert.equal(quest.status, 'completed');
		assert.deepEqual(quest.task_types, ['PLAY_ON_DESKTOP']);
		assert.equal(quest.attempts, 1);
		assert.equal(db2.getRecentCycles(5).length, 1);
		db2.close();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('Kyoka Quest HTTP keep-alive server serves /health, /api/stats, and HTML dashboard', async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-quest-srv-'));
	const dbPath = path.join(tmpDir, 'kyoka-quest.db');
	const db = new KyokaDatabase(dbPath);
	await db.init();

	const srv = startKyokaServer(
		db,
		{
			status: 'online',
			discordConnected: true,
			currentTask: 'Online 24/7 • Monitoring quests',
			nextCycleAt: '2026-12-03T12:30:00.000Z',
			lastError: null,
			bootedAt: Date.now() - 5000,
		},
		0, // OS-assigned ephemeral port
	);

	try {
		await new Promise<void>((resolve) => {
			if (srv.server.listening) resolve();
			else srv.server.once('listening', () => resolve());
		});
		const addr = srv.server.address();
		assert.ok(addr && typeof addr === 'object');
		const baseUrl = `http://127.0.0.1:${addr.port}`;

		const healthRes = await fetch(`${baseUrl}/health`);
		assert.equal(healthRes.status, 200);
		const healthJson = (await healthRes.json()) as any;
		assert.equal(healthJson.ok, true);
		assert.equal(healthJson.bot, 'Kyoka Quest');
		assert.equal(healthJson.status, 'online');
		assert.equal(healthJson.discordConnected, true);

		const statsRes = await fetch(`${baseUrl}/api/stats`);
		assert.equal(statsRes.status, 200);
		const statsJson = (await statsRes.json()) as any;
		assert.equal(statsJson.bot, 'Kyoka Quest');
		assert.equal(statsJson.stats.bot_name, 'Kyoka Quest');

		const htmlRes = await fetch(`${baseUrl}/`);
		assert.equal(htmlRes.status, 200);
		const html = await htmlRes.text();
		assert.ok(html.includes('Kyoka Quest'));
		assert.ok(html.includes('All Slash &amp; Prefix Commands (46)'));
		assert.ok(html.includes('Live Quest Countdown'));
		assert.ok(html.includes('Persisted Quest History'));

		const commandsRes = await fetch(`${baseUrl}/commands`);
		assert.equal(commandsRes.status, 200);
		const commandsJson = (await commandsRes.json()) as any;
		assert.equal(commandsJson.total, 46);
		assert.equal(commandsJson.commands.length, 46);

		// Private scripts must return 403 publicly, and 200 only with matching DASHBOARD_KEY
		const publicRpcScriptRes = await fetch(`${baseUrl}/rpc-script`);
		assert.equal(publicRpcScriptRes.status, 403);
		const publicScriptRes = await fetch(`${baseUrl}/script`);
		assert.equal(publicScriptRes.status, 403);

		process.env.DASHBOARD_KEY = 'secret-key-99';
		const authRpcScriptRes = await fetch(`${baseUrl}/rpc-script?key=secret-key-99`);
		assert.equal(authRpcScriptRes.status, 200);
		assert.ok((await authRpcScriptRes.text()).includes('discord-rpc'));
		const authScriptRes = await fetch(`${baseUrl}/script?key=secret-key-99`);
		assert.equal(authScriptRes.status, 200);
		assert.ok((await authScriptRes.text()).includes('QuestsStore'));
		delete process.env.DASHBOARD_KEY;
	} finally {
		await srv.stop();
		db.close();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('Project metadata, Render blueprint, and rebranding checks', () => {
	const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
	const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
	assert.equal(pkg.name, 'kyoka-quest');
	assert.equal(pkg.scripts.start, 'tsx bot.ts');
	assert.ok(pkg.dependencies.tsx, 'tsx must be in dependencies for production Render builds');
	assert.ok(pkg.dependencies['discord-api-types'], 'discord-api-types must be in dependencies');

	const renderYaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
	assert.ok(renderYaml.includes('name: kyoka-quest'));
	assert.ok(renderYaml.includes('healthCheckPath: /health'));

	const readme = fs.readFileSync(path.join(root, 'readme.md'), 'utf8');
	assert.ok(readme.includes('Kyoka Quest'));
});

test('validateGatewayIntents enforces Discord supported & privileged intents accurately', () => {
	assert.equal(REQUIRED_KYOKA_QUEST_INTENTS, 0);

	// Baseline required intents (0) always pass without privileged grants
	const minimal = validateGatewayIntents(REQUIRED_KYOKA_QUEST_INTENTS, 0);
	assert.equal(minimal.valid, true);
	assert.equal(minimal.sanitizedIntents, 0);
	assert.deepEqual(minimal.errors, []);

	// Valid unprivileged intents pass cleanly
	const unpriv = validateGatewayIntents(
		DISCORD_INTENT_BITS.Guilds | DISCORD_INTENT_BITS.DirectMessages,
		0,
	);
	assert.equal(unpriv.valid, true);
	assert.deepEqual(unpriv.requestedNames, ['Guilds', 'DirectMessages']);

	// Unsupported bit triggers 4013 explanation & strips bit
	const unsupported = validateGatewayIntents(1 << 19, 0);
	assert.equal(unsupported.valid, false);
	assert.deepEqual(unsupported.invalidBits, [19]);
	assert.ok(unsupported.errors.some((e) => e.includes('4013')));
	assert.equal(unsupported.sanitizedIntents, 0);

	// Negative / non-integer intents trigger clear validation error
	const negative = validateGatewayIntents(-5, 0);
	assert.equal(negative.valid, false);
	assert.equal(negative.sanitizedIntents, 0);

	// Unauthorized privileged intents trigger 4014 explanation & strip privileged bits
	const unauthPriv = validateGatewayIntents(
		DISCORD_INTENT_BITS.Guilds |
			PRIVILEGED_INTENT_BITS.GuildMembers |
			PRIVILEGED_INTENT_BITS.MessageContent,
		0,
	);
	assert.equal(unauthPriv.valid, false);
	assert.deepEqual(unauthPriv.unauthorizedPrivileged, ['GuildMembers', 'MessageContent']);
	assert.ok(unauthPriv.errors.some((e) => e.includes('4014')));
	assert.equal(unauthPriv.sanitizedIntents, DISCORD_INTENT_BITS.Guilds);

	// Authorized privileged intents via ApplicationFlags pass cleanly
	const authMask = privilegedMaskFromAppFlags((1 << 14) | (1 << 18));
	const authPriv = validateGatewayIntents(
		PRIVILEGED_INTENT_BITS.GuildMembers | PRIVILEGED_INTENT_BITS.MessageContent,
		authMask,
	);
	assert.equal(authPriv.valid, true);
	assert.equal(
		authPriv.sanitizedIntents,
		PRIVILEGED_INTENT_BITS.GuildMembers | PRIVILEGED_INTENT_BITS.MessageContent,
	);
});

test('buildIdentifyData formats Bot vs User Gateway Identify payloads correctly', () => {
	const botIdentify = buildIdentifyData(
		{ token: 'bot-tok', compress: false, presence: { status: 'online' } },
		'bot',
		REQUIRED_KYOKA_QUEST_INTENTS,
	);
	assert.equal(botIdentify.intents, 0);
	assert.equal('capabilities' in botIdentify, false);
	assert.equal(botIdentify.properties.browser, 'Kyoka Quest');

	const userIdentify = buildIdentifyData(
		{ token: 'user-tok', compress: true, presence: { status: 'idle' } },
		'user',
		REQUIRED_KYOKA_QUEST_INTENTS,
	);
	assert.equal(userIdentify.capabilities, 0);
	assert.equal('intents' in userIdentify, false);
	assert.equal(userIdentify.gateway_connect_reasons, undefined);
	assert.equal(userIdentify.properties.gateway_connect_reasons, 'AppSkeleton');
});

test('detectDiscordAccount distinguishes Bot tokens, User tokens, and 401 errors', async () => {
	// Bot token path with GuildMembers authorized flag (1 << 14)
	const botInfo = await detectDiscordAccount('Bot sample-bot-token', (async (url: string) => {
		if (url.endsWith('/users/@me')) {
			return new Response(JSON.stringify({ id: '123', username: 'KyokaBot', bot: true }), {
				status: 200,
			});
		}
		return new Response(JSON.stringify({ id: '123', flags: 1 << 14 }), { status: 200 });
	}) as typeof fetch);
	assert.equal(botInfo.mode, 'bot');
	assert.equal(botInfo.username, 'KyokaBot');
	assert.equal(botInfo.authorizedPrivilegedIntents, PRIVILEGED_INTENT_BITS.GuildMembers);

	// User token path (Bot auth 401 -> User auth 200)
	const userInfo = await detectDiscordAccount('sample-user-token', (async (
		_url: string,
		init?: RequestInit,
	) => {
		const auth = (init?.headers as Record<string, string>)?.Authorization || '';
		if (auth.startsWith('Bot ')) {
			return new Response('Unauthorized', { status: 401 });
		}
		return new Response(JSON.stringify({ id: '999', username: 'kyoka_user' }), { status: 200 });
	}) as typeof fetch);
	assert.equal(userInfo.mode, 'user');
	assert.equal(userInfo.username, 'kyoka_user');
	assert.equal(userInfo.authorizedPrivilegedIntents, 0);

	// Invalid token rejects clearly with HTTP 401 guidance
	await assert.rejects(
		() =>
			detectDiscordAccount('bad-token', (async () =>
				new Response('Unauthorized', { status: 401 })) as typeof fetch),
		/HTTP 401 Unauthorized/,
	);

	// Cloudflare WAF HTTP 403 on /users/@me (with Bot 401) falls back cleanly to user mode using token ID
	const b64Id = Buffer.from('123456789012345678').toString('base64');
	const wafInfo = await detectDiscordAccount(`${b64Id}.XyzAbc.HmacPart`, (async (
		_url: string,
		init?: RequestInit,
	) => {
		const auth = (init?.headers as Record<string, string>)?.Authorization || '';
		if (auth.startsWith('Bot ')) {
			return new Response('Unauthorized', { status: 401 });
		}
		return new Response('Forbidden', { status: 403 });
	}) as typeof fetch);
	assert.equal(wafInfo.mode, 'user');
	assert.equal(wafInfo.userId, '123456789012345678');
});

test('KyokaDatabase encrypts user_configs tokens and persists across restarts', async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-quest-utok-'));
	const dbPath = path.join(tmpDir, 'kyoka-quest.db');

	try {
		const db1 = new KyokaDatabase(dbPath);
		await db1.init();
		const sampleSecret = 'mfa.very-secret-test-user-token-value';
		db1.saveUserToken('user-42', sampleSecret, 'kyoka_tester', true);

		assert.equal(db1.getStats().configured_accounts, 1);
		assert.deepEqual(db1.listUserConfigs().map((c) => c.discord_user_id), ['user-42']);
		assert.equal(db1.getUserToken('user-42')?.token, sampleSecret);
		db1.close();

		// Ensure plaintext token is never stored in JSON backup snapshot
		const jsonSnapshot = fs.readFileSync(`${dbPath}.json`, 'utf8');
		assert.equal(jsonSnapshot.includes(sampleSecret), false);
		assert.ok(jsonSnapshot.includes('enc:v1:'));

		// Re-open database and verify decrypt + deletion
		const db2 = new KyokaDatabase(dbPath);
		await db2.init();
		assert.equal(db2.getUserToken('user-42')?.username, 'kyoka_tester');
		assert.equal(db2.removeUserToken('user-42'), true);
		assert.equal(db2.getUserToken('user-42'), null);
		db2.close();
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('questCatalog formats countdowns, extracts task/reward metadata, and loads code.js', () => {
	assert.equal(IGNORED_PROMO_QUEST_IDS.has('1412491570820812933'), true);
	assert.ok(QUEST_DB['1432436088508780675']);
	assert.equal(formatDuration(0), 'DONE');
	assert.equal(formatDuration(905), '15m 5s');
	assert.equal(formatDuration(3661), '1h 1m 1s');
	assert.ok(renderProgressBar(45, 90, 10).includes('50%'));

	const details = extractQuestDetails({
		id: 'q-test-1',
		config: {
			id: 'q-test-1',
			messages: { quest_name: 'Watch Trailer Quest' },
			application: { id: 'app-1', name: 'Test Game' },
			task_config_v2: {
				tasks: {
					WATCH_VIDEO: { type: 'WATCH_VIDEO', target: 120 },
				},
			},
			rewards_config: {
				rewards: [{ orb_quantity: 500 }],
			},
		},
		userStatus: {
			enrolled_at: '2026-01-01T00:00:00.000Z',
			completed_at: null,
			progress: { WATCH_VIDEO: { value: 30 } },
		},
		isCompleted: () => false,
	} as any);

	assert.equal(details.name, 'Watch Trailer Quest');
	assert.equal(details.taskType, 'WATCH_VIDEO');
	assert.equal(details.reward, '500 Orbs');
	assert.equal(details.doneSeconds, 30);
	assert.equal(details.remainingSeconds, 90);
	assert.equal(details.status, 'Pending');

	const script = getAutoQuestScript();
	assert.ok(script.includes('QuestsStore'));
	assert.ok(script.includes('WATCH_VIDEO'));
});

test('Discord slash commands, modular help UI, RPC presets, prefix & owner gate work properly', async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-cmds-'));
	const dbPath = path.join(tmpDir, 'kyoka-quest.db');
	const db = new KyokaDatabase(dbPath);
	await db.init();

	try {
		assert.equal(KYOKA_SLASH_COMMANDS.length, 46);
		for (const cmd of KYOKA_SLASH_COMMANDS) {
			assert.ok(cmd.description.length <= 100, `Description too long for /${cmd.name}`);
			let seenOptional = false;
			for (const opt of cmd.options || []) {
				if (opt.required) {
					assert.equal(seenOptional, false, `Required option ${opt.name} after optional in /${cmd.name}`);
				} else {
					seenOptional = true;
				}
				if ('choices' in opt && Array.isArray(opt.choices)) {
					assert.ok(opt.choices.length <= 25, `Too many choices (${opt.choices.length}) in /${cmd.name}.${opt.name}`);
				}
			}
		}
		assert.deepEqual(
			COMMAND_DOCS.map((c) => c.name).sort(),
			KYOKA_SLASH_COMMANDS.map((c) => c.name).sort(),
		);

		assert.equal(
			selectBotGatewayIntents(0),
			BASE_BOT_PREFIX_INTENTS,
		);
		assert.equal(
			selectBotGatewayIntents(PRIVILEGED_INTENT_BITS.MessageContent | PRIVILEGED_INTENT_BITS.GuildPresences),
			BASE_BOT_PREFIX_INTENTS | PRIVILEGED_INTENT_BITS.MessageContent | PRIVILEGED_INTENT_BITS.GuildPresences,
		);

		const globalCalls: any[] = [];
		const guildCalls: any[] = [];
		const replies: any[] = [];
		const updates: any[] = [];
		const modals: any[] = [];
		const defers: any[] = [];
		const edits: any[] = [];
		const followUps: any[] = [];
		const messagesCreated: any[] = [];
		const messagesDeleted: any[] = [];
		const appliedRpcs: any[] = [];
		const appliedVcs: any[] = [];

		const mockClient: any = {
			api: {
				applicationCommands: {
					bulkOverwriteGlobalCommands: async (appId: string, body: any[]) => {
						globalCalls.push({ appId, body });
						return body;
					},
					bulkOverwriteGuildCommands: async (appId: string, guildId: string, body: any[]) => {
						guildCalls.push({ appId, guildId, body });
						return body;
					},
				},
				interactions: {
					reply: async (id: string, token: string, payload: any) => {
						replies.push({ id, token, payload });
					},
					updateMessage: async (id: string, token: string, payload: any) => {
						updates.push({ id, token, payload });
					},
					createModal: async (id: string, token: string, modal: any) => {
						modals.push({ id, token, modal });
					},
					defer: async (id: string, token: string, payload?: any) => {
						defers.push({ id, token, payload });
					},
					editReply: async (appId: string, token: string, payload: any) => {
						edits.push({ appId, token, payload });
					},
					followUp: async (appId: string, token: string, payload: any) => {
						followUps.push({ appId, token, payload });
					},
				},
				channels: {
					createMessage: async (channelId: string, payload: any) => {
						messagesCreated.push({ channelId, payload });
						return { id: `msg-${messagesCreated.length}` };
					},
					editMessage: async () => {},
					showTyping: async () => {},
					deleteMessage: async (channelId: string, messageId: string) => {
						messagesDeleted.push({ channelId, messageId });
					},
				},
			},
		};

		delete process.env.GUILD_ID;
		const syncedGlobal = await registerSlashCommands(mockClient, 'app-123');
		assert.equal(syncedGlobal.length, 46);
		assert.equal(globalCalls.length, 1);

		process.env.GUILD_ID = 'guild-777';
		const syncedGuild = await registerSlashCommands(mockClient, 'app-123');
		delete process.env.GUILD_ID;
		assert.equal(syncedGuild.length, 46);
		assert.equal(guildCalls.length, 1);

		const statusBioStore = new UserStatusBioStore();
		const runtime = {
			status: 'online' as const,
			discordConnected: true,
			currentTask: 'Online 24/7',
			nextCycleAt: null,
			lastError: null,
			bootedAt: Date.now() - 12_000,
			accountMode: 'bot' as const,
			registeredCommands: syncedGlobal,
			activeQuests: [
				{
					questId: 'q1',
					name: 'Demo Quest',
					applicationName: 'Kyoka App',
					taskType: 'WATCH_VIDEO',
					reward: '250 Orbs',
					totalSeconds: 100,
					doneSeconds: 50,
					remainingSeconds: 50,
					status: 'Running' as const,
					updatedAt: new Date().toISOString(),
				},
			],
		};

		const context: CommandRuntimeContext = {
			db,
			runtime,
			applicationId: 'app-123',
			accountMode: 'bot',
			getEnvUserToken: () => '',
			getStaticOwnerIds: () => ['owner-1'],
			statusBioStore,
			detectAccount: async (tok) => {
				if (tok === 'bot-tok') return { mode: 'bot', userId: 'b1', username: 'BotAcc' };
				return { mode: 'user', userId: 'u1', username: 'Tester' };
			},
			scanQuests: async () => ({
				userId: 'u1',
				username: 'Tester',
				totalQuests: 1,
				validQuests: [runtime.activeQuests[0]],
				claimableQuests: [runtime.activeQuests[0]],
				completedQuests: [],
			}),
			executeQuests: async () => ({
				userId: 'u1',
				username: 'Tester',
				questsFound: 1,
				questsCompleted: 1,
				questsFailed: 0,
				questsClaimed: 0,
				summary: 'Found 1, completed 1, claimed 0, failed 0.',
				details: runtime.activeQuests,
			}),
			claimQuests: async () => ({
				userId: 'u1',
				username: 'Tester',
				claimableCount: 1,
				claimedCount: 1,
				failedCount: 0,
				details: ['✅ Claimed **Demo Quest**'],
			}),
			isRunActive: () => false,
			applyRpc: async (cfg, userId) => {
				appliedRpcs.push({ ...cfg, userId });
			},
			applyVc: async (cfg, userId) => {
				appliedVcs.push({ ...cfg, userId });
			},
			getOrCreateWallet: async (userId) => {
				db.saveUserWallet(userId, '0x1111111111111111111111111111111111111111', '0x' + 'a'.repeat(64));
				return { address: '0x1111111111111111111111111111111111111111', isNew: true };
			},
			transferFunds: async (toAddress, amountNative) => ({
				txHash: '0x' + 'f'.repeat(64),
				fromAddress: '0x2222222222222222222222222222222222222222',
				toAddress,
				amountNative,
			}),
			verifyLtc: async () => ({
				ok: true,
				txid: 'ltc-tx-999',
				amountLtc: 0.01,
				amountUsd: 0.8,
			}),
		};

		const makeIx = (name: string, options: any[] = [], uid = 'u-caller') => ({
			type: 2,
			id: `ix-${name}`,
			token: `tok-${name}`,
			application_id: 'app-123',
			user: { id: uid, username: 'Caller' },
			data: { name, options },
		});

		// Modular /help hub: Creator, Bot Ping, and all modules (no Stored Tokens)
		await handleInteraction(mockClient, makeIx('help'), context);
		const helpReply = replies.at(-1);
		assert.ok(helpReply.payload.embeds[0].title.includes('Kyokaquester — Help Home'));
		assert.ok(helpReply.payload.embeds[0].description.includes('1505515188991033409'));
		assert.ok(helpReply.payload.embeds[0].description.includes('Ping:'));
		assert.ok(!helpReply.payload.embeds[0].description.includes('Stored Tokens:'));
		assert.equal(helpReply.payload.components[0].components[0].custom_id, HELP_SELECT_ID);

		// /buy Store Panel + Free 1-by-1 vs Premium ($0.50/wk • $0.80/mo) + 1-time key redeem + /deposit + /balance + /transfer
		await handleInteraction(mockClient, makeIx('buy', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.embeds[0].title.includes('Store & Access Panel'));

		// Without key or status tag, u-caller is blocked from /run
		await handleInteraction(mockClient, makeIx('run', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Access Required'));

		// Deposit wallet + confirmed sweep credit -> /balance -> buy 1-month Premium ($0.80) -> /redeem (1-time)
		await handleInteraction(mockClient, makeIx('deposit', [], 'u-caller'), context);
		assert.ok(edits.at(-1).payload.content.includes('0x1111111111111111111111111111111111111111'));
		db.recordConfirmedSweep({
			txHash: '0xsweep1',
			discordUserId: 'u-caller',
			fromAddress: '0x1111111111111111111111111111111111111111',
			toAddress: '0xMaster',
			amountWei: '10000000000000000',
			amountNative: '0.01',
			usdValue: 2.0,
		});
		await handleInteraction(mockClient, makeIx('balance', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.embeds[0].fields[0].value.includes('$2.00 USD'));

		// Redeem 1-time Premium key (and verify second redeem fails)
		const premKey = db.createLicenseKey({ plan: 'premium_30d', createdBy: 'owner-1' });
		await handleInteraction(mockClient, makeIx('redeem', [{ name: 'key', value: premKey.key_code }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.embeds[0].title.includes('Key Redeemed Successfully'));
		await handleInteraction(mockClient, makeIx('redeem', [{ name: 'key', value: premKey.key_code }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('already redeemed once'));

		// /transfer is strictly owner-only
		await handleInteraction(mockClient, makeIx('transfer', [{ name: 'to_address', value: '0xDest' }, { name: 'amount', value: '0.01' }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Owner Only'));
		await handleInteraction(mockClient, makeIx('transfer', [{ name: 'to_address', value: '0xDest' }, { name: 'amount', value: '0.01' }], 'owner-1'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Owner Transfer Confirmed'));

		await handleInteraction(mockClient, makeIx('quest-info', [{ name: 'query', value: 'Minecraft' }]), context);
		await handleInteraction(mockClient, makeIx('countdown'), context);

		// /script MUST be private & owner-only (blocked for regular user, ephemeral for owner)
		await handleInteraction(mockClient, makeIx('script', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Private Owner Command'));
		assert.equal((replies.at(-1).payload.flags & 64), 64);

		await handleInteraction(mockClient, makeIx('script', [], 'owner-1'), context);
		assert.equal((replies.at(-1).payload.flags & 64), 64);
		assert.equal(replies.at(-1).payload.files[0].name, 'kyoka-auto-quest.js');

		await handleInteraction(mockClient, makeIx('ping'), context);

		// /welcome panel & Quest Selector Dropdown (pick specific quest or Run ALL)
		await handleInteraction(mockClient, makeIx('welcome', [], 'owner-1'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Welcome to Kyoka Quest'));

		// Save user token (even with accidental quotes/spaces) -> shows Logged In embed
		await handleInteraction(mockClient, makeIx('set-token', [{ name: 'token', value: ' "user-tok" ' }]), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Logged In'));
		assert.equal(db.getUserToken('u-caller')?.token, 'user-tok');
		await handleInteraction(mockClient, makeIx('welcome'), context);
		assert.equal(edits.at(-1).payload.components[0].components[0].custom_id, QUEST_SELECT_ID);

		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'sel-q1',
				token: 'tok-sel-q1',
				application_id: 'app-123',
				user: { id: 'u-caller', username: 'Caller' },
				data: { custom_id: QUEST_SELECT_ID, values: ['quest:q1'] },
			},
			context,
		);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Started 1 Quest(s)'));

		// Owner backup snapshot export
		await handleInteraction(mockClient, makeIx('owner', [{ name: 'action', value: 'backup' }], 'owner-1'), context);
		assert.equal(replies.at(-1).payload.files[0].name, 'kyoka-quest-backup.json');
		assert.equal((replies.at(-1).payload.flags & 64), 64);

		// Regular linked user gets THEIR OWN User RPC (target: 'user'), cannot change Bot RPC/status
		await handleInteraction(mockClient, makeIx('rpc', [{ name: 'preset', value: 'gta6_troll' }], 'u-caller'), context);
		assert.equal(appliedRpcs.at(-1).target, 'user');
		assert.equal(appliedRpcs.at(-1).userId, 'u-caller');
		assert.equal(appliedRpcs.at(-1).preset, 'gta6_troll');
		assert.equal(db.getUserRpcConfig('u-caller')?.preset, 'gta6_troll');

		await handleInteraction(mockClient, makeIx('rpc', [{ name: 'preset', value: 'gta6_troll' }, { name: 'target', value: 'bot' }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Only Bot Owner and Bot Admins'));

		await handleInteraction(mockClient, makeIx('status', [{ name: 'value', value: 'dnd' }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Only Bot Owner and Bot Admins'));

		// Owner & Bot Admin can change Bot RPC/status when target='bot', while /rpc without target defaults to 'user'
		await handleInteraction(
			mockClient,
			makeIx('owner', [{ name: 'action', value: 'botadmin' }, { name: 'value', value: 'add' }, { name: 'extra', value: 'admin-9' }], 'owner-1'),
			context,
		);
		await handleInteraction(mockClient, makeIx('link', [{ name: 'token', value: 'token-admin-9' }], 'admin-9'), context);
		await handleInteraction(mockClient, makeIx('rpc', [{ name: 'preset', value: 'gta6_troll' }], 'admin-9'), context);
		assert.equal(appliedRpcs.at(-1).target, 'user');
		assert.equal(appliedRpcs.at(-1).userId, 'admin-9');
		assert.equal(appliedRpcs.at(-1).preset, 'gta6_troll');

		await handleInteraction(mockClient, makeIx('rpc', [{ name: 'preset', value: 'gta6_troll' }, { name: 'target', value: 'bot' }], 'admin-9'), context);
		assert.equal(appliedRpcs.at(-1).target, 'bot');
		assert.equal(appliedRpcs.at(-1).preset, 'gta6_troll');

		const gtaPayload = await buildPresencePayload(buildPresetRpcConfig('gta6_troll', { target: 'user' })!);
		assert.equal(gtaPayload.activities[0].details, 'Multiplayer Mode');
		assert.equal(gtaPayload.activities[0].party.size[1], 32);
		assert.ok(generateDesktopRpcScript(appliedRpcs.at(-1)).includes('1540711673889824928'));
		assert.ok(generateDesktopRpcScript(appliedRpcs.at(-1)).includes('Get GTA VI'));

		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'btn-wiz',
				token: 'tok-wiz',
				application_id: 'app-123',
				user: { id: 'owner-1', username: 'Owner' },
				data: { custom_id: 'kyoka_rpc:wizard' },
			},
			context,
		);
		assert.equal(modals.at(-1).modal.custom_id, 'kyoka_modal:rpc');

		// Status/Bio Gate: block user without tag, unlock when user puts tag in Discord status or bio, owner disables
		await handleInteraction(
			mockClient,
			makeIx('owner', [{ name: 'action', value: 'gatetext' }, { name: 'value', value: '.gg/kyoka' }], 'owner-1'),
			context,
		);
		assert.equal(db.getStatusGate().enabled, true);

		await handleInteraction(mockClient, makeIx('stats', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('.gg/kyoka'));

		statusBioStore.ingestPresence({
			user: { id: 'u-caller' },
			activities: [{ type: 4, state: 'Chilling in .gg/kyoka!' }],
		});
		await handleInteraction(mockClient, makeIx('stats', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.embeds[0].title.includes('Persistent Stats'));

		// Owner disables gate cleanly
		await handleInteraction(
			mockClient,
			makeIx('owner', [{ name: 'action', value: 'gate' }, { name: 'value', value: 'off' }], 'owner-1'),
			context,
		);
		assert.equal(db.getStatusGate().enabled, false);

		// /set-token -> /quests -> /run -> /claim -> /remove-token
		await handleInteraction(mockClient, makeIx('set-token', [{ name: 'token', value: 'user-tok' }]), context);
		assert.equal(db.getUserToken('u-caller')?.token, 'user-tok');
		await handleInteraction(mockClient, makeIx('quests'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('@Tester'));
		await handleInteraction(mockClient, makeIx('claim'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Reward Claim Summary'));
		await handleInteraction(mockClient, makeIx('remove-token'), context);
		assert.equal(db.getUserToken('u-caller'), null);

		// Default prefix '*' + hardcoded Owner 1505515188991033409 + *botadmin add @mention + *link + *prefix ! + RPC dropdown
		assert.equal(db.getPrefix(), '*');
		await handlePrefixMessage(
			mockClient,
			{ id: 'm0', channel_id: 'ch1', guild_id: 'g1', content: '*botadmin add <@998877665544332211>', author: { id: '1505515188991033409', username: 'MainOwner' } },
			context,
			'app-123',
		);
		assert.ok(db.getAdmins().includes('998877665544332211'));

		await handleInteraction(
			mockClient,
			makeIx('link', [{ name: 'token', value: 'token-added-admin' }], '998877665544332211'),
			context,
		);
		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'sel-rpc-preset',
				token: 'tok-sel-rpc-preset',
				application_id: 'app-123',
				user: { id: '998877665544332211', username: 'AddedAdmin' },
				data: { custom_id: RPC_SELECT_ID, values: ['preset:minecraft'] },
			},
			context,
		);
		assert.equal(appliedRpcs.at(-1).preset, 'minecraft');
		assert.equal(appliedRpcs.at(-1).target, 'user');
		assert.equal(appliedRpcs.at(-1).userId, '998877665544332211');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm1', channel_id: 'ch1', guild_id: 'g1', content: '*prefix !', author: { id: '1505515188991033409', username: 'MainOwner' } },
			context,
			'app-123',
		);
		assert.equal(db.getPrefix(), '!');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm2', channel_id: 'ch1', guild_id: 'g1', content: '!link leaked-token', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.equal(messagesDeleted.length, 1);

		await handlePrefixMessage(
			mockClient,
			{ id: 'm2b', channel_id: 'dm1', content: '!profile', author: { id: '1505515188991033409', username: 'MainOwner' } },
			context,
			'app-123',
		);
		assert.ok(messagesCreated.at(-1).payload.embeds[0].title.includes('1505515188991033409'));

		// /botadmin add @user (Owner only) + /genkeys 1month (Owner & Bot Admin) + redeemable by anyone
		await handleInteraction(mockClient, makeIx('botadmin', [{ name: 'action', value: 'add' }, { name: 'user', value: '777777777777777777' }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Owner Only'));
		await handleInteraction(mockClient, makeIx('botadmin', [{ name: 'action', value: 'add' }, { name: 'user', value: '777777777777777777' }], 'owner-1'), context);
		assert.ok(db.getAdmins().includes('777777777777777777'));

		await handleInteraction(mockClient, makeIx('genkeys', [{ name: 'plan', value: '1month' }], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Bot Admins'));

		await handleInteraction(mockClient, makeIx('genkeys', [{ name: 'plan', value: '1month' }, { name: 'count', value: 2 }], '777777777777777777'), context);
		const genDesc = String(replies.at(-1).payload.embeds[0].description);
		const generatedKeys = genDesc.match(/KYOKA-PREM-[A-F0-9]+-[A-F0-9]+/g) || [];
		assert.equal(generatedKeys.length, 2);
		await handleInteraction(mockClient, makeIx('redeem', [{ name: 'key', value: generatedKeys[0] }], 'u-other-user'), context);
		assert.ok(replies.at(-1).payload.embeds[0].title.includes('Key Redeemed Successfully'));
		assert.equal(db.getUserSubscription('u-other-user')?.plan, 'premium');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm3', channel_id: 'ch1', guild_id: 'g1', content: '<@app-123> help rpc', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(messagesCreated.at(-1).payload.embeds[0].title.includes('/rpc'));

		// *pannel rpc #channel & *panel all #channel deploy self-service panels without commands
		const beforePanels = messagesCreated.length;
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-pan1', channel_id: 'ch1', guild_id: 'g1', content: '!pannel rpc <#999999999999999999>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.ok(
			messagesCreated
				.slice(beforePanels)
				.some(
					(m) =>
						m.channelId === '999999999999999999' &&
						m.payload.components?.[0]?.type === 17 &&
						JSON.stringify(m.payload.components).includes('PANEL RPC'),
				),
		);

		const beforeAllPanels = messagesCreated.length;
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-pan2', channel_id: 'ch1', guild_id: 'g1', content: '!panel all <#888888888888888888>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(messagesCreated.slice(beforeAllPanels).filter((m) => m.channelId === '888888888888888888').length, 7);

		const beforeHub = messagesCreated.length;
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-pan3', channel_id: 'ch1', guild_id: 'g1', content: '!panel <#777777777777777777>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.ok(
			messagesCreated
				.slice(beforeHub)
				.some(
					(m) =>
						m.channelId === '777777777777777777' &&
						m.payload.components?.[0]?.type === 17 &&
						JSON.stringify(m.payload.components).includes('All-in-One Control Panel'),
				),
		);

		// /keygate off & on toggle + /offsecurity (Owner only)
		await handleInteraction(mockClient, makeIx('keygate', [{ name: 'mode', value: 'off' }], 'owner-1'), context);
		assert.equal(db.isKeyGateEnabled(), false);
		await handleInteraction(mockClient, makeIx('keygate', [{ name: 'mode', value: 'on' }], 'owner-1'), context);
		assert.equal(db.isKeyGateEnabled(), true);

		await handleInteraction(mockClient, makeIx('offsecurity', [], 'u-caller'), context);
		assert.ok(replies.at(-1).payload.content.includes('Owner Only'));
		await handleInteraction(mockClient, makeIx('offsecurity', [], 'owner-1'), context);
		assert.equal(db.isKeyGateEnabled(), false);
		assert.equal(db.getStatusGate().enabled, false);

		// /setlimit 500 (default 350+)
		assert.equal(db.getConcurrencyLimit(), 350);
		await handleInteraction(mockClient, makeIx('setlimit', [{ name: 'limit', value: 500 }], 'owner-1'), context);
		assert.equal(db.getConcurrencyLimit(), 500);

		// *freeforall 1day unlocks access without key, *freeforall off restores gate
		await handleInteraction(mockClient, makeIx('keygate', [{ name: 'mode', value: 'on' }], 'owner-1'), context);
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-ffa1', channel_id: 'ch1', guild_id: 'g1', content: '!freeforall 1day', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.isFreeForAllActive(), true);
		await handleInteraction(mockClient, makeIx('link', [{ name: 'token', value: 'tok-ffa' }], 'u-ffa-user'), context);
		await handleInteraction(mockClient, makeIx('run', [], 'u-ffa-user'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Started 1 Quest(s)'));
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-ffa2', channel_id: 'ch1', guild_id: 'g1', content: '!freeforall off', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.isFreeForAllActive(), false);

		// *freeaccess24 gg.kyoka + *myacconline 7days + public panel click responds ephemerally (flags: 64)
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-fa24', channel_id: 'ch1', guild_id: 'g1', content: '!freeaccess24 gg.kyoka', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getStatusGate().requiredText, 'gg.kyoka');
		assert.equal(db.getStatusGate().enabled, true);

		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'pub-pan-click',
				token: 'tok-pub-pan',
				application_id: 'app-123',
				user: { id: 'u-caller', username: 'Caller' },
				message: { id: 'panel-msg-1', flags: 0 },
				data: { custom_id: 'kyoka_panel:open_rpc' },
			},
			context,
		);
		assert.equal((replies.at(-1).payload.flags & 64), 64);

		// Voice Channel Join + Live Stream (prefix & slash) + persistence + *myacconline 7days + /badges
		await handleInteraction(
			mockClient,
			makeIx('link', [{ name: 'token', value: 'token-vc-user' }], 'u-caller'),
			context,
		);
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-online7', channel_id: 'ch1', guild_id: 'g1', content: '!myacconline 7days', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.equal(db.getUserKeepOnline('u-caller')?.active, true);

		assert.ok(getDiscordBadges(1 | 64 | 512 | 131072).some((b) => b.includes('Discord Staff')));
		assert.ok(getDiscordBadges(1 | 64 | 512 | 131072).some((b) => b.includes('Early Supporter')));
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-badges', channel_id: 'ch1', guild_id: 'g1', content: '!badges', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(messagesCreated.at(-1).payload.embeds[0].title.includes('Discord Badges'));

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-hca', channel_id: 'ch1', guild_id: 'g1', content: '!hca', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(messagesCreated.at(-1).payload.embeds[0].title.includes('All Kyoka Quest Commands (46 Commands)'));

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-setfreq', channel_id: 'ch1', guild_id: 'g1', content: '!setfreerequirment .gg/omyjointhis', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getStatusGate().requiredText, '.gg/omyjointhis');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-allowsrv', channel_id: 'ch1', guild_id: 'g1', content: '!allowserver 999888777666555444', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.isServerAllowed('999888777666555444'), true);
		assert.equal(db.isServerAllowed('111'), false);

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-unauth', channel_id: 'ch1', guild_id: 'unauth-999', content: '!ping', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(String(messagesCreated.at(-1).payload.content || '').includes('Server Not Authorized'));

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-addsrv', channel_id: 'ch1', guild_id: 'g1', content: '!addserver g1', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.isServerAllowed('g1'), true);

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-addres', channel_id: 'ch1', guild_id: 'g1', content: '!addreseller <@555444333222111000>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.isReseller('555444333222111000'), true);

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-ltc', channel_id: 'ch1', guild_id: 'g1', content: '!ltc LtcMainAddy123', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getLtcAddress(), 'LtcMainAddy123');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-respanel', channel_id: 'ch1', guild_id: 'g1', content: '!resellerpannel 1m:0.5$ 7days:0.3$ freeaccess24:.gg/reseller ltc:LtcReseller99', author: { id: '555444333222111000', username: 'Reseller' } },
			context,
			'app-123',
		);
		assert.equal(db.getResellerConfig('g1')?.price1mUsd, 0.5);
		assert.equal(db.getResellerConfig('g1')?.price7dUsd, 0.3);
		assert.equal(db.getResellerConfig('g1')?.ltcAddress, 'LtcReseller99');

		await handleInteraction(
			mockClient,
			{
				type: 5,
				id: 'ix-ltc-modal',
				token: 'tok-ltc-modal',
				application_id: 'app-123',
				guild_id: 'g1',
				user: { id: 'u-buyer-ltc', username: 'LtcBuyer' },
				data: {
					custom_id: 'kyoka_modal:ltc_tx:30d',
					components: [{ type: 1, components: [{ type: 4, custom_id: 'txid', value: 'ltc-tx-999' }] }],
				},
			},
			context,
		);
		assert.equal(db.getUserSubscription('u-buyer-ltc')?.plan, 'premium');

		// Key stacking: 7d + 7d = ~14d remaining
		const stackKey1 = db.createLicenseKey({ plan: 'premium_7d', createdBy: 'owner-1' });
		const stackKey2 = db.createLicenseKey({ plan: 'premium_7d', createdBy: 'owner-1' });
		const red1 = db.redeemLicenseKey(stackKey1.key_code, 'u-stack-test');
		assert.equal(red1.ok, true);
		if (red1.ok) assert.equal(red1.stacked, false);
		const red2 = db.redeemLicenseKey(stackKey2.key_code, 'u-stack-test');
		assert.equal(red2.ok, true);
		if (red2.ok) {
			assert.equal(red2.stacked, true);
			const remainingDays =
				(new Date(red2.subscription.expires_at).getTime() - Date.now()) / (24 * 3600_000);
			assert.ok(remainingDays >= 13.9 && remainingDays <= 14.1);
		}

		// Owner-only *ownerrpc + *botinfo
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-ownerrpc-deny', channel_id: 'ch1', guild_id: 'g1', content: '!ownerrpc', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(String(messagesCreated.at(-1).payload.content || '').includes('Access denied'));

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-ownerrpc-ok', channel_id: 'ch1', guild_id: 'g1', content: '!ownerrpc dnd', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getUserRpcConfig('owner-1')?.name, 'Kyoka Quester');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-botinfo', channel_id: 'ch1', guild_id: 'g1', content: '!botinfo', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.ok(messagesCreated.at(-1).payload.embeds[0].title.includes('System Profile'));

		// BadgeMaxxer: *setbadgelimit, *badgemax panel, run:100 daily quota, and *botlogs
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-setblim', channel_id: 'ch1', guild_id: 'g1', content: '!setbadgelimit free_games:100 daily_limit:3 batch_500:0.25 batch_1000:0.50', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getBadgeMaxSettings().freeGamesLimit, 100);
		assert.equal(db.getBadgeMaxSettings().freeDailyRuns, 3);
		assert.equal(db.getBadgeMaxSettings().batch500Usd, 0.25);

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-bmax-panel', channel_id: 'ch1', guild_id: 'g1', content: '!badgemax', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.equal(messagesCreated.at(-1).payload.components?.[0]?.type, 17);

		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'ix-bmax-100',
				token: 'tok-bmax-100',
				application_id: 'app-123',
				user: { id: 'u-caller', username: 'Caller' },
				message: { flags: 32768 },
				data: { component_type: 2, custom_id: 'kyoka_bmax:run:100' },
			},
			context,
		);
		assert.equal(db.getBadgeDailyUsage('u-caller').runs, 1);
		assert.ok(db.getActivityLogs(10).length >= 1);

		// Free user 100 games/day limit enforcement + custom game count
		db.saveUserToken('u-free-bmax', 'free-bmax-tok', 'FreeBmax', true);
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-bmax-free1', channel_id: 'ch1', guild_id: 'g1', content: '!badge 100', author: { id: 'u-free-bmax', username: 'FreeBmax' } },
			context,
			'app-123',
		);
		assert.equal(db.getBadgeDailyUsage('u-free-bmax').games, 100);
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-bmax-free2', channel_id: 'ch1', guild_id: 'g1', content: '!badge 50', author: { id: 'u-free-bmax', username: 'FreeBmax' } },
			context,
			'app-123',
		);
		assert.ok(String(messagesCreated.at(-1).payload.content || '').includes('100 games per day'));

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-setlogs', channel_id: 'ch1', guild_id: 'g1', content: '!setlogschannel <#555666777888999000>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.equal(db.getLogChannelId(), '555666777888999000');

		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'ix-bmax-streamer',
				token: 'tok-bmax-streamer',
				application_id: 'app-123',
				user: { id: 'u-caller', username: 'Caller' },
				message: { flags: 32768 },
				data: { component_type: 2, custom_id: 'kyoka_bmax:streamer' },
			},
			context,
		);
		assert.equal(db.getUserRpcConfig('u-caller')?.mode, 'twitch');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm-botlogs', channel_id: 'ch1', guild_id: 'g1', content: '!botlogs', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.ok(JSON.stringify(messagesCreated.at(-1).payload.components).includes('AUDIT LOGS'));

		const beforeOwnerPanel = messagesCreated.length;
		await handlePrefixMessage(
			mockClient,
			{ id: 'm-pan-owner', channel_id: 'ch1', guild_id: 'g1', content: '!panel owner <#111222333444555666>', author: { id: 'owner-1', username: 'Owner' } },
			context,
			'app-123',
		);
		assert.ok(
			messagesCreated
				.slice(beforeOwnerPanel)
				.some(
					(m) =>
						m.channelId === '111222333444555666' &&
						m.payload.components?.[0]?.type === 17 &&
						JSON.stringify(m.payload.components).includes('OWNER & ADMIN CONTROL PANEL'),
				),
		);
		await handlePrefixMessage(
			mockClient,
			{ id: 'm4', channel_id: 'ch1', guild_id: 'g1', content: '!vc 111111111111111111 222222222222222222 stream mute', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.equal(appliedVcs.at(-1).enabled, true);
		assert.equal(appliedVcs.at(-1).guildId, '111111111111111111');
		assert.equal(appliedVcs.at(-1).channelId, '222222222222222222');
		assert.equal(appliedVcs.at(-1).stream, true);
		assert.equal(appliedVcs.at(-1).selfMute, true);
		assert.equal(db.getUserVcConfig('u-caller')?.stream, true);

		const sentVoiceOps: any[] = [];
		await applyGatewayVoiceState(
			{ send: async (_s: number, p: any) => { sentVoiceOps.push(p); } },
			db.getUserVcConfig('u-caller')!,
		);
		assert.equal(sentVoiceOps[0].op, 4);
		assert.equal(sentVoiceOps[1].op, 18);
		assert.equal(sentVoiceOps[1].d.type, 'guild');

		await handlePrefixMessage(
			mockClient,
			{ id: 'm5', channel_id: 'ch1', guild_id: 'g1', content: '!leavevc', author: { id: 'u-caller', username: 'Caller' } },
			context,
			'app-123',
		);
		assert.equal(appliedVcs.at(-1).enabled, false);

		// External asset proxy resolves real mp:external/... logo paths when image_url is given, & preserves gamelogo/twitch/spotify
		const gtaCfg = buildPresetRpcConfig('gta6_troll', { target: 'user', largeImageUrl: 'https://example.com/gta6.png' })!;
		const resolvedGta = await resolveExternalRpcAssets(
			gtaCfg,
			'mock-user-token',
			(async () => ({
				ok: true,
				json: async () => [{ url: gtaCfg.largeImageUrl, external_asset_path: 'external/abc123/gta6.png' }],
			})) as any,
		);
		assert.equal(resolvedGta.largeImageKey, 'mp:external/abc123/gta6.png');

		const twitchCfg = buildPresetRpcConfig('twitch', { target: 'user' })!;
		const resolvedTwitch = await resolveExternalRpcAssets(twitchCfg);
		assert.equal(resolvedTwitch.largeImageKey, 'twitch:rockstargames');
	} finally {
		db.close();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('Supabase HTTPS REST (IPv4) full CRUD & restart persistence across all tables', async () => {
	const tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-supa-1-'));
	const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-supa-2-'));
	const origFetch = globalThis.fetch;
	const origSupaUrl = process.env.SUPABASE_URL;
	const origSupaKey = process.env.SUPABASE_SECRET_KEY;

	// Stateful simulated Supabase PostgREST tables
	const remoteTables: Record<string, Map<string, any>> = {
		bot_state: new Map([['bot_prefix', { key: 'bot_prefix', value: '!', updated_at: new Date().toISOString() }]]),
		quests: new Map(),
		cycle_logs: new Map(),
		user_configs: new Map(),
		user_wallets: new Map(),
		crypto_sweeps: new Map(),
		license_keys: new Map(),
		user_subscriptions: new Map(),
	};
	const pkMap: Record<string, string> = {
		bot_state: 'key',
		quests: 'quest_id',
		cycle_logs: 'id',
		user_configs: 'discord_user_id',
		user_wallets: 'discord_user_id',
		crypto_sweeps: 'tx_hash',
		license_keys: 'key_code',
		user_subscriptions: 'discord_user_id',
	};

	globalThis.fetch = (async (url: any, init?: any) => {
		const u = String(url);
		if (u.includes('.supabase.co/rest/v1/')) {
			const method = String(init?.method || 'GET').toUpperCase();
			const afterV1 = u.split('/rest/v1/')[1] || '';
			const [table, queryStr = ''] = afterV1.split('?');
			const store = remoteTables[table];
			const pk = pkMap[table];
			if (!store || !pk) return { ok: false, status: 404, text: async () => 'Not found' } as any;

			if (method === 'GET') {
				return { ok: true, json: async () => Array.from(store.values()) } as any;
			}
			if (method === 'POST') {
				const body = JSON.parse(String(init?.body || '{}'));
				store.set(String(body[pk]), body);
				return { ok: true, json: async () => [body] } as any;
			}
			if (method === 'PATCH') {
				const body = JSON.parse(String(init?.body || '{}'));
				const eqMatch = /=eq\.([^&]+)/.exec(queryStr);
				const idVal = eqMatch ? decodeURIComponent(eqMatch[1]) : '';
				const prev = store.get(idVal) || {};
				store.set(idVal, { ...prev, ...body });
				return { ok: true, json: async () => [] } as any;
			}
			if (method === 'DELETE') {
				const eqMatch = /=eq\.([^&]+)/.exec(queryStr);
				if (eqMatch) {
					store.delete(decodeURIComponent(eqMatch[1]));
				} else {
					store.clear();
				}
				return { ok: true, json: async () => [] } as any;
			}
		}
		return origFetch(url, init);
	}) as any;

	process.env.SUPABASE_URL = 'https://mockproj.supabase.co';
	process.env.SUPABASE_SECRET_KEY = 'sb_secret_mock_key';

	const db1 = new KyokaDatabase(path.join(tmpDir1, 'kyoka-quest.db'));
	const db2 = new KyokaDatabase(path.join(tmpDir2, 'kyoka-quest.db'));
	try {
		await db1.init();
		assert.equal(db1.pgEnabled, true);
		assert.equal(db1.pgMode, 'supabase_rest');
		assert.equal(db1.getPrefix(), '!');

		// Insert across all domains
		db1.saveUserToken('u100', 'user-tok-1', 'User100', true);
		db1.saveUserToken('u200', 'user-tok-2', 'User200', true);
		db1.addReseller('reseller-1');
		db1.setResellerConfig({
			guildId: 'g-1',
			ownerId: 'reseller-1',
			price7dUsd: 0.3,
			price1mUsd: 0.5,
			freeTag: '.gg/test',
			ltcAddress: 'ltc1qreseller',
			botName: 'ResellerBot',
			updatedAt: new Date().toISOString(),
		});
		db1.addAllowedServer('g-1');
		const key = db1.createLicenseKey({ plan: 'premium_7d', createdBy: 'reseller-1' });
		const red = db1.redeemLicenseKey(key.key_code, 'u100');
		assert.equal(red.ok, true);
		db1.saveTicket({
			ticketId: 'tkt_1',
			channelId: 'ch_1',
			guildId: 'g-1',
			userId: 'u100',
			plan: 'premium_7d',
			priceUsd: 0.3,
			ltcAddress: 'ltc1qreseller',
			resellerId: 'reseller-1',
			status: 'open',
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		});
		db1.upsertQuest({ quest_id: 'q_1', quest_name: 'Play Game', app_name: 'App1', task_types: ['PLAY_ON_DESKTOP'], status: 'completed' });
		db1.addActivityLog({ userId: 'u100', username: 'User100', action: 'Hours Played', status: 'ok', detail: '50h' });
		db1.saveUserWallet('u100', '0xabc', 'privkey123');
		db1.recordConfirmedSweep({
			txHash: '0xtx1',
			discordUserId: 'u100',
			fromAddress: '0xabc',
			toAddress: '0xmaster',
			amountWei: '1000',
			amountNative: '0.001',
			usdValue: 2.5,
		});

		// Update & Delete
		db1.updateTicket('tkt_1', { status: 'paid', keyCode: key.key_code });
		db1.removeUserToken('u200');
		await db1.flushPostgres();
		db1.close();

		// Restart simulation with a fresh local DB path (hydrates 100% from Supabase)
		await db2.init();
		assert.equal(db2.pgEnabled, true);
		assert.equal(db2.getStats().db_engine, 'supabase');
		assert.equal(db2.getUserToken('u100')?.token, 'user-tok-1');
		assert.equal(db2.getUserToken('u200'), null); // deleted!
		assert.equal(db2.isReseller('reseller-1'), true);
		assert.equal(db2.getResellerConfig('g-1')?.botName, 'ResellerBot');
		assert.equal(db2.isServerAllowed('g-1'), true);
		assert.equal(db2.getUserSubscription('u100')?.active, true);
		assert.equal(db2.getTicket('ch_1')?.status, 'paid');
		assert.equal(db2.getRecentQuests(5)[0]?.quest_id, 'q_1');
		assert.equal(db2.getActivityLogs(5)[0]?.action, 'Hours Played');
		assert.equal(remoteTables.crypto_sweeps.has('0xtx1'), true);
	} finally {
		db2.close();
		globalThis.fetch = origFetch;
		if (origSupaUrl === undefined) delete process.env.SUPABASE_URL;
		else process.env.SUPABASE_URL = origSupaUrl;
		if (origSupaKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
		else process.env.SUPABASE_SECRET_KEY = origSupaKey;
		fs.rmSync(tmpDir1, { recursive: true, force: true });
		fs.rmSync(tmpDir2, { recursive: true, force: true });
	}
});

test('supabase_schema.sql defines all 8 tables & missing table fallback reports SQLite honestly + sb_secret_ headers', async () => {
	const schemaSql = fs.readFileSync(path.join(process.cwd(), 'supabase_schema.sql'), 'utf8');
	for (const tbl of [
		'bot_state',
		'quests',
		'cycle_logs',
		'user_configs',
		'user_wallets',
		'crypto_sweeps',
		'license_keys',
		'user_subscriptions',
	]) {
		assert.ok(
			schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
			`supabase_schema.sql missing CREATE TABLE IF NOT EXISTS public.${tbl}`,
		);
	}
	assert.ok(schemaSql.includes("NOTIFY pgrst, 'reload schema'"));

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-supa-missing-'));
	const origFetch = globalThis.fetch;
	const origSupaUrl = process.env.SUPABASE_URL;
	const origSupaKey = process.env.SUPABASE_SECRET_KEY;
	const seenHeaders: Array<{ apikey?: string; authorization?: string }> = [];

	globalThis.fetch = (async (url: any, init?: any) => {
		const u = String(url);
		if (u.includes('.supabase.co/rest/v1/')) {
			const h = (init?.headers || {}) as Record<string, string>;
			seenHeaders.push({ apikey: h.apikey, authorization: h.Authorization });
			if (u.includes('cycle_logs')) {
				return {
					ok: false,
					status: 404,
					text: async () => '{"code":"PGRST205","message":"Could not find the table \'public.cycle_logs\' in the schema cache"}',
				} as any;
			}
			return { ok: true, json: async () => [] } as any;
		}
		return origFetch(url, init);
	}) as any;

	process.env.SUPABASE_URL = 'https://mockproj.supabase.co';
	process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';

	const db = new KyokaDatabase(path.join(tmpDir, 'kyoka-quest.db'));
	try {
		await db.init();
		assert.equal(db.pgEnabled, false);
		assert.ok(db.pgError?.includes('cycle_logs'));
		assert.ok(db.pgError?.includes('supabase_schema.sql'));
		assert.equal(db.getStats().db_engine, 'sqlite');
		assert.ok(seenHeaders.length > 0);
		for (const h of seenHeaders) {
			assert.equal(h.apikey, 'sb_secret_test_key');
			assert.equal(h.authorization, undefined);
		}
	} finally {
		db.close();
		globalThis.fetch = origFetch;
		if (origSupaUrl === undefined) delete process.env.SUPABASE_URL;
		else process.env.SUPABASE_URL = origSupaUrl;
		if (origSupaKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
		else process.env.SUPABASE_SECRET_KEY = origSupaKey;
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
