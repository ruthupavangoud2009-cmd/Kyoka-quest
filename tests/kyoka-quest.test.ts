import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { KyokaDatabase } from '../src/database.ts';
import { startKyokaServer } from '../src/server.ts';
import {
	REQUIRED_KYOKA_QUEST_INTENTS,
	DISCORD_INTENT_BITS,
	PRIVILEGED_INTENT_BITS,
	validateGatewayIntents,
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
	handleInteraction,
	registerSlashCommands,
	type CommandRuntimeContext,
} from '../src/commands.ts';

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
		assert.ok(html.includes('All Discord Slash Commands (9)'));
		assert.ok(html.includes('Live Quest Countdown'));
		assert.ok(html.includes('Persisted Quest History'));

		const commandsRes = await fetch(`${baseUrl}/commands`);
		assert.equal(commandsRes.status, 200);
		const commandsJson = (await commandsRes.json()) as any;
		assert.equal(commandsJson.total, 9);
		assert.equal(commandsJson.commands.length, 9);

		const scriptRes = await fetch(`${baseUrl}/script`);
		assert.equal(scriptRes.status, 200);
		const scriptBody = await scriptRes.text();
		assert.ok(scriptBody.includes('QuestsStore'));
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

test('Discord slash commands register and all 9 command handlers respond properly', async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyoka-cmds-'));
	const dbPath = path.join(tmpDir, 'kyoka-quest.db');
	const db = new KyokaDatabase(dbPath);
	await db.init();

	try {
		assert.equal(KYOKA_SLASH_COMMANDS.length, 9);
		assert.deepEqual(
			KYOKA_SLASH_COMMANDS.map((c) => c.name),
			['help', 'ping', 'stats', 'countdown', 'script', 'quests', 'run', 'set-token', 'remove-token'],
		);

		const globalCalls: any[] = [];
		const guildCalls: any[] = [];
		const replies: any[] = [];
		const defers: any[] = [];
		const edits: any[] = [];
		const followUps: any[] = [];

		const mockClient: any = {
			api: {
				applicationCommands: {
					bulkOverwriteGlobalCommands: async (appId: string, body: any[]) => {
						globalCalls.push({ appId, body });
					},
					bulkOverwriteGuildCommands: async (appId: string, guildId: string, body: any[]) => {
						guildCalls.push({ appId, guildId, body });
					},
				},
				interactions: {
					reply: async (id: string, token: string, payload: any) => {
						replies.push({ id, token, payload });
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
			},
		};

		delete process.env.GUILD_ID;
		const syncedGlobal = await registerSlashCommands(mockClient, 'app-123');
		assert.equal(syncedGlobal.length, 9);
		assert.equal(globalCalls.length, 1);
		assert.equal(globalCalls[0].appId, 'app-123');

		process.env.GUILD_ID = 'guild-777';
		const syncedGuild = await registerSlashCommands(mockClient, 'app-123');
		delete process.env.GUILD_ID;
		assert.equal(syncedGuild.length, 9);
		assert.equal(guildCalls.length, 1);
		assert.equal(guildCalls[0].guildId, 'guild-777');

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
			getEnvUserToken: () => '',
			detectAccount: async (tok) => {
				if (tok === 'bot-tok') return { mode: 'bot', userId: 'b1', username: 'BotAcc' };
				return { mode: 'user', userId: 'u1', username: 'Tester' };
			},
			scanQuests: async () => ({
				userId: 'u1',
				username: 'Tester',
				totalQuests: 1,
				validQuests: [runtime.activeQuests[0]],
				claimableQuests: [],
				completedQuests: [],
			}),
			executeQuests: async () => ({
				userId: 'u1',
				username: 'Tester',
				questsFound: 1,
				questsCompleted: 1,
				questsFailed: 0,
				summary: 'Found 1, completed 1, failed 0.',
				details: runtime.activeQuests,
			}),
			isRunActive: () => false,
		};

		const makeIx = (name: string, options: any[] = []) => ({
			type: 2,
			id: `ix-${name}`,
			token: `tok-${name}`,
			application_id: 'app-123',
			user: { id: 'u-caller', username: 'Caller' },
			data: { name, options },
		});

		await handleInteraction(mockClient, makeIx('help'), context);
		const helpReply = replies.at(-1);
		assert.ok(helpReply.payload.embeds[0].title.includes('Complete Help Menu (9 Commands)'));
		assert.equal(helpReply.payload.embeds[0].fields.length, 4);
		assert.equal(helpReply.payload.components[0].components.length, 5);
		assert.deepEqual(
			COMMAND_DOCS.map((c) => c.name).sort(),
			KYOKA_SLASH_COMMANDS.map((c) => c.name).sort(),
		);

		// /help command:run opens specific command details + Back button
		await handleInteraction(mockClient, makeIx('help', [{ name: 'command', value: 'run' }]), context);
		const runHelpReply = replies.at(-1);
		assert.ok(runHelpReply.payload.embeds[0].title.includes('/run'));
		assert.equal(runHelpReply.payload.components[0].components[0].custom_id, 'kyoka_menu:help');

		// Help menu interactive button click (type: 3) dispatches to stats handler cleanly
		await handleInteraction(
			mockClient,
			{
				type: 3,
				id: 'btn-stats',
				token: 'tok-btn-stats',
				application_id: 'app-123',
				user: { id: 'u-caller', username: 'Caller' },
				data: { custom_id: 'kyoka_menu:stats' },
			},
			context,
		);
		assert.ok(replies.at(-1).payload.embeds[0].title.includes('Persistent Stats'));

		await handleInteraction(mockClient, makeIx('stats'), context);
		await handleInteraction(mockClient, makeIx('countdown'), context);
		await handleInteraction(mockClient, makeIx('script'), context);
		await handleInteraction(mockClient, makeIx('ping'), context);

		// /set-token rejects Bot tokens cleanly
		await handleInteraction(mockClient, makeIx('set-token', [{ name: 'token', value: 'bot-tok' }]), context);
		assert.ok(edits.at(-1).payload.content.includes('Bot'));

		// /set-token saves valid User token ephemerally
		await handleInteraction(mockClient, makeIx('set-token', [{ name: 'token', value: 'user-tok' }]), context);
		assert.equal(defers.at(-1).payload.flags, 64);
		assert.ok(edits.at(-1).payload.content.includes('@Tester'));
		assert.equal(db.getUserToken('u-caller')?.token, 'user-tok');

		// /quests & /run work with saved user token
		await handleInteraction(mockClient, makeIx('quests'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('@Tester'));

		await handleInteraction(mockClient, makeIx('run'), context);
		assert.ok(edits.at(-1).payload.embeds[0].title.includes('Started 1 Quest(s)'));
		// Wait briefly for async followUp from executeQuests promise
		await new Promise((r) => setTimeout(r, 20));
		assert.ok(followUps.at(-1).payload.content.includes('Finished quest run'));

		// /remove-token clears saved token ephemerally
		await handleInteraction(mockClient, makeIx('remove-token'), context);
		assert.equal(replies.at(-1).payload.flags, 64);
		assert.equal(db.getUserToken('u-caller'), null);

		// Verify /script attached code.js
		const scriptReply = replies.find((r) => r.id === 'ix-script');
		assert.equal(scriptReply.payload.files[0].name, 'kyoka-auto-quest.js');
		assert.ok(scriptReply.payload.files[0].data.includes('QuestsStore'));
	} finally {
		db.close();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
