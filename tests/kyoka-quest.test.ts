import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { KyokaDatabase } from '../src/database.ts';
import { startKyokaServer } from '../src/server.ts';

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
