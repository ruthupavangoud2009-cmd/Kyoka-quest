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
		assert.ok(html.includes('Persisted Quest History'));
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
