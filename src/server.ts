import * as http from 'node:http';
import { COMMAND_DOCS } from './commands';
import type { KyokaDatabase } from './database';
import {
	type ActiveQuestProgress,
	formatDuration,
	getAutoQuestScript,
} from './questCatalog';

export interface ServerRuntimeStatus {
	status: 'starting' | 'online' | 'running_cycle' | 'idle' | 'error';
	discordConnected: boolean;
	currentTask: string;
	nextCycleAt: string | null;
	lastError: string | null;
	bootedAt: number;
	accountMode?: 'bot' | 'user';
	registeredCommands?: string[];
	activeQuests?: ActiveQuestProgress[];
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

export function startKyokaServer(
	db: KyokaDatabase,
	runtime: ServerRuntimeStatus,
	port = Number(process.env.PORT) || 10000,
): { server: http.Server; stop: () => Promise<void> } {
	const server = http.createServer((req, res) => {
		const url = req.url || '/';

		if (url.startsWith('/health')) {
			const stats = db.getStats();
			const payload = {
				ok: true,
				bot: 'Kyoka Quest',
				status: runtime.status,
				accountMode: runtime.accountMode || null,
				discordConnected: runtime.discordConnected,
				registeredCommandsCount: runtime.registeredCommands?.length || 0,
				currentTask: runtime.currentTask,
				uptimeSeconds: Math.floor((Date.now() - runtime.bootedAt) / 1000),
				nextCycleAt: runtime.nextCycleAt,
				lastError: runtime.lastError,
				stats,
			};
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(payload, null, 2));
			return;
		}

		if (url.startsWith('/script')) {
			try {
				const js = getAutoQuestScript();
				res.writeHead(200, {
					'Content-Type': 'application/javascript; charset=utf-8',
					'Content-Disposition': 'inline; filename="kyoka-auto-quest.js"',
				});
				res.end(js);
			} catch (err: any) {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end(err?.message || 'Script not found');
			}
			return;
		}

		if (url.startsWith('/commands')) {
			const payload = {
				bot: 'Kyoka Quest',
				total: COMMAND_DOCS.length,
				registeredCommands: runtime.registeredCommands || [],
				commands: COMMAND_DOCS,
			};
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(payload, null, 2));
			return;
		}

		if (url.startsWith('/api/stats')) {
			const payload = {
				bot: 'Kyoka Quest',
				runtime,
				stats: db.getStats(),
				activeQuests: runtime.activeQuests || [],
				registeredCommands: runtime.registeredCommands || [],
				recentQuests: db.getRecentQuests(20),
				recentCycles: db.getRecentCycles(10),
			};
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(payload, null, 2));
			return;
		}

		const stats = db.getStats();
		const quests = db.getRecentQuests(12);
		const activeQuests = runtime.activeQuests || [];
		const cmdList = runtime.registeredCommands || [];
		const uptimeSecs = Math.floor((Date.now() - runtime.bootedAt) / 1000);
		const uptimeStr = `${Math.floor(uptimeSecs / 3600)}h ${Math.floor((uptimeSecs % 3600) / 60)}m ${uptimeSecs % 60}s`;
		const statusColor =
			runtime.status === 'online' || runtime.status === 'running_cycle'
				? '#57F287'
				: runtime.status === 'error'
					? '#ED4245'
					: '#5865F2';

		const activeRows = activeQuests.length
			? activeQuests
					.map(
						(a) =>
							`<tr>
								<td><strong>${escapeHtml(a.name)}</strong><br><small>${escapeHtml(a.reward)}</small></td>
								<td><code>${escapeHtml(a.taskType)}</code></td>
								<td>${escapeHtml(formatDuration(a.remainingSeconds))} (${a.doneSeconds}/${a.totalSeconds}s)</td>
								<td><span class="badge">${escapeHtml(a.status.toUpperCase())}</span></td>
							</tr>`,
					)
					.join('')
			: '<tr><td colspan="4" style="text-align:center;color:#99aab5;">No quests currently executing. Run /run in Discord or wait for scheduled scan.</td></tr>';

		const questRows = quests.length
			? quests
					.map(
						(q) =>
							`<tr>
								<td><strong>${escapeHtml(q.quest_name)}</strong><br><small>${escapeHtml(q.app_name)}</small></td>
								<td><code>${escapeHtml((q.task_types || []).join(', ') || 'QUEST')}</code></td>
								<td><span class="badge badge-${escapeHtml(q.status)}">${escapeHtml(q.status.toUpperCase())}</span></td>
								<td>${escapeHtml(q.completed_at || q.updated_at)}</td>
							</tr>`,
					)
					.join('')
			: '<tr><td colspan="4" style="text-align:center;color:#99aab5;">No quests recorded yet. Waiting for first cycle.</td></tr>';

		const commandRows = COMMAND_DOCS.map(
			(cmd) =>
				`<tr>
					<td><code>${escapeHtml(cmd.usage)}</code></td>
					<td>${escapeHtml(cmd.category)}</td>
					<td>${escapeHtml(cmd.summary)}<br><small style="color:#949ba4;">${escapeHtml(cmd.details)}</small></td>
				</tr>`,
		).join('');

		const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="refresh" content="30" />
<title>⚡ Kyoka Quest — 24/7 Control Panel</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #1e1f22; color: #f2f3f5; padding: 24px; }
  .wrap { max-width: 920px; margin: 0 auto; }
  .card { background: #2b2d31; border-radius: 12px; padding: 20px; margin-bottom: 18px; border: 1px solid #3f4147; }
  h1 { margin: 0 0 8px; font-size: 1.7rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-top: 14px; }
  .stat { background: #1e1f22; padding: 14px; border-radius: 8px; }
  .stat label { display: block; font-size: 0.78rem; color: #949ba4; text-transform: uppercase; }
  .stat strong { font-size: 1.25rem; display: block; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 0.9rem; }
  th, td { text-align: left; padding: 10px; border-bottom: 1px solid #3f4147; }
  th { color: #949ba4; font-weight: 600; }
  .pill { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; background: ${statusColor}; color: #111; }
  .badge { padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; background: #3f4147; }
  .badge-completed { background: #248046; color: #fff; }
  .badge-failed { background: #da373c; color: #fff; }
  .badge-in_progress { background: #5865f2; color: #fff; }
  a { color: #00a8fc; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>⚡ Kyoka Quest</h1>
    <span class="pill">${escapeHtml(runtime.status.toUpperCase())}</span>
    <span style="margin-left:10px;color:#b5bac1;">Mode: ${escapeHtml((runtime.accountMode || 'detecting').toUpperCase())} • Gateway: ${runtime.discordConnected ? '🟢 Connected Online' : '🔴 Disconnected'} • ${escapeHtml(runtime.currentTask)}</span>
    <div class="grid">
      <div class="stat"><label>Account</label><strong>${escapeHtml(stats.last_username ? `@${stats.last_username}` : 'Connecting...')}</strong></div>
      <div class="stat"><label>Uptime</label><strong>${escapeHtml(uptimeStr)}</strong></div>
      <div class="stat"><label>Quests Completed</label><strong>${stats.total_quests_completed}</strong></div>
      <div class="stat"><label>Saved User Tokens</label><strong>${stats.configured_accounts}</strong></div>
      <div class="stat"><label>Database Engine</label><strong>${escapeHtml(stats.db_engine.toUpperCase())}</strong></div>
      <div class="stat"><label>Slash Commands</label><strong>${cmdList.length} (${cmdList.length ? escapeHtml(cmdList.slice(0, 3).join(', ')) + '...' : 'User mode'})</strong></div>
    </div>
    <p style="margin:12px 0 0;color:#b5bac1;font-size:0.88rem;">Commands JSON: <a href="/commands">/commands</a> • DevTools Script: <a href="/script">/script</a> • Health Check: <a href="/health">/health</a></p>
  </div>
  <div class="card">
    <h2 style="margin-top:0;">📖 All Discord Slash Commands (${COMMAND_DOCS.length})</h2>
    <table>
      <thead><tr><th>Command</th><th>Category</th><th>Description</th></tr></thead>
      <tbody>${commandRows}</tbody>
    </table>
  </div>
  <div class="card">
    <h2 style="margin-top:0;">⏳ Live Quest Countdown</h2>
    <table>
      <thead><tr><th>Quest</th><th>Task Type</th><th>Time Left</th><th>Status</th></tr></thead>
      <tbody>${activeRows}</tbody>
    </table>
  </div>
  <div class="card">
    <h2 style="margin-top:0;">📜 Persisted Quest History</h2>
    <table>
      <thead><tr><th>Quest</th><th>Task Type</th><th>Status</th><th>Updated</th></tr></thead>
      <tbody>${questRows}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(html);
	});

	server.listen(port, '0.0.0.0', () => {
		console.log(`[Kyoka Quest] 24/7 HTTP Dashboard & /health listening on port ${port}`);
	});

	const pingUrl = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
	let pingTimer: NodeJS.Timeout | null = null;
	if (pingUrl) {
		const target = pingUrl.replace(/\/+$/, '') + '/health';
		pingTimer = setInterval(() => {
			fetch(target).catch(() => {});
		}, 9 * 60 * 1000);
		pingTimer.unref();
		console.log(`[Kyoka Quest] Self keep-alive pinger active for ${target}`);
	}

	return {
		server,
		stop: () =>
			new Promise<void>((resolve) => {
				if (pingTimer) clearInterval(pingTimer);
				server.close(() => resolve());
			}),
	};
}
