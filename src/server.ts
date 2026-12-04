import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { COMMAND_DOCS } from './helpUi';
import type { KyokaDatabase } from './database';
import {
	type ActiveQuestProgress,
	formatDuration,
	getAutoQuestScript,
} from './questCatalog';
import {
	RPC_PRESETS,
	type RpcConfig,
	describeRpcConfig,
	generateDesktopRpcScript,
} from './rpc';

export interface ServerRuntimeStatus {
	status: 'starting' | 'online' | 'running_cycle' | 'idle' | 'error';
	discordConnected: boolean;
	currentTask: string;
	nextCycleAt: string | null;
	lastError: string | null;
	bootedAt: number;
	accountMode?: 'bot' | 'user';
	prefix?: string;
	rpcConfig?: RpcConfig;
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
		const activePrefix = runtime.prefix || db.getPrefix();
		const activeRpc = runtime.rpcConfig || db.getRpcConfig();

		if (url === '/assets/kyoka-avatar.jpg' || url === '/assets/kyoka-banner.jpg') {
			const assetPath = path.join(process.cwd(), url.slice(1));
			if (fs.existsSync(assetPath)) {
				res.writeHead(200, {
					'Content-Type': 'image/jpeg',
					'Cache-Control': 'public, max-age=86400',
				});
				fs.createReadStream(assetPath).pipe(res);
				return;
			}
			res.writeHead(404);
			res.end('Asset not found');
			return;
		}

		if (url.startsWith('/health')) {
			const stats = db.getStats();
			const payload = {
				ok: true,
				bot: 'Kyoka Quest',
				status: runtime.status,
				accountMode: runtime.accountMode || null,
				prefix: activePrefix,
				rpcMode: activeRpc.enabled ? activeRpc.mode : 'off',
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

		const checkDashboardKey = (): boolean => {
			const expected = (process.env.DASHBOARD_KEY || process.env.OWNER_SECRET || '').trim();
			if (!expected) return false;
			const headerKey = String(req.headers['x-kyoka-key'] || '').trim();
			let queryKey = '';
			try {
				const parsed = new URL(url, 'http://localhost');
				queryKey = parsed.searchParams.get('key') || '';
			} catch {
				// Ignore
			}
			return headerKey === expected || queryKey === expected;
		};

		if (url.startsWith('/script')) {
			if (!checkDashboardKey()) {
				res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('403 Forbidden: Private Owner Script. Use /script in Discord as Bot Owner.');
				return;
			}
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

		if (url.startsWith('/rpc-script')) {
			if (!checkDashboardKey()) {
				res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('403 Forbidden: Private Owner RPC Script. Use /rpc in Discord as Bot Owner.');
				return;
			}
			const js = generateDesktopRpcScript(activeRpc);
			res.writeHead(200, {
				'Content-Type': 'application/javascript; charset=utf-8',
				'Content-Disposition': 'inline; filename="kyoka-desktop-rpc.js"',
			});
			res.end(js);
			return;
		}

		if (url.startsWith('/commands')) {
			const payload = {
				bot: 'Kyoka Quest',
				prefix: activePrefix,
				total: COMMAND_DOCS.length,
				registeredCommands: runtime.registeredCommands || [],
				rpcPresets: Object.keys(RPC_PRESETS),
				commands: COMMAND_DOCS.map((c) => ({
					...c,
					prefixUsage: c.prefixUsage.replace(/\{prefix\}/g, activePrefix),
				})),
			};
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(payload, null, 2));
			return;
		}

		if (url.startsWith('/api/stats')) {
			const payload = {
				bot: 'Kyoka Quest',
				runtime,
				prefix: activePrefix,
				rpcConfig: activeRpc,
				stats: db.getStats(),
				activeQuests: runtime.activeQuests || [],
				registeredCommands: runtime.registeredCommands || [],
				recentQuests: db.getRecentQuests(50),
				recentCycles: db.getRecentCycles(15),
			};
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(payload, null, 2));
			return;
		}

		const stats = db.getStats();
		const quests = db.getRecentQuests(20);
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
					.map((a) => {
						const pct =
							a.totalSeconds > 0
								? Math.min(100, Math.round((a.doneSeconds / a.totalSeconds) * 100))
								: 0;
						return `<tr>
								<td><strong>${escapeHtml(a.name)}</strong><br><small>${escapeHtml(a.reward)}</small></td>
								<td><code>${escapeHtml(a.taskType)}</code></td>
								<td>
									<div>${escapeHtml(formatDuration(a.remainingSeconds))} (${pct}%)</div>
									<div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
								</td>
								<td><span class="badge">${escapeHtml(a.status.toUpperCase())}</span></td>
							</tr>`;
					})
					.join('')
			: '<tr><td colspan="4" style="text-align:center;color:#99aab5;">No quests currently executing. Run /run or ' +
				escapeHtml(activePrefix) +
				'run in Discord.</td></tr>';

		const questRows = quests.length
			? quests
					.map(
						(q) =>
							`<tr>
								<td><strong>${escapeHtml(q.quest_name)}</strong><br><small>${escapeHtml(q.app_name)} • <code>${escapeHtml(q.quest_id)}</code></small></td>
								<td><code>${escapeHtml((q.task_types || []).join(', ') || 'QUEST')}</code></td>
								<td><span class="badge badge-${escapeHtml(q.status)}">${escapeHtml(q.status.toUpperCase())}</span></td>
								<td>${escapeHtml(q.completed_at || q.updated_at)}</td>
							</tr>`,
					)
					.join('')
			: '<tr><td colspan="4" style="text-align:center;color:#99aab5;">No quests recorded yet. Waiting for first cycle.</td></tr>';

		const commandRows = COMMAND_DOCS.map((cmd) => {
			const pfx = cmd.prefixUsage.replace(/\{prefix\}/g, activePrefix);
			return `<tr>
					<td><code>${escapeHtml(cmd.usage)}</code><br><small>Prefix: <code>${escapeHtml(pfx)}</code></small></td>
					<td>${escapeHtml(cmd.category)}${cmd.ownerOnly ? '<br><span class="badge badge-owner">OWNER</span>' : ''}</td>
					<td>${escapeHtml(cmd.summary)}<br><small style="color:#949ba4;">${escapeHtml(cmd.details)}</small></td>
				</tr>`;
		}).join('');

		const presetCards = Object.entries(RPC_PRESETS)
			.map(
				([key, entry]) =>
					`<div class="preset"><strong>${escapeHtml(entry.label)}</strong><code>${escapeHtml(activePrefix)}rpc preset ${escapeHtml(key)}</code><small>${escapeHtml(entry.description)}</small></div>`,
			)
			.join('');

		const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="refresh" content="30" />
<title>⚡ Kyoka Quest — 24/7 Guided Control Panel</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #16171a; color: #f2f3f5; padding: 24px; }
  .wrap { max-width: 980px; margin: 0 auto; }
  .card { background: #23252a; border-radius: 14px; padding: 20px; margin-bottom: 18px; border: 1px solid #383b44; box-shadow: 0 6px 24px rgba(0,0,0,0.22); }
  h1 { margin: 0 0 8px; font-size: 1.75rem; }
  h2 { margin-top: 0; font-size: 1.15rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin-top: 14px; }
  .stat { background: #191b1f; padding: 14px; border-radius: 10px; border: 1px solid #2d3038; }
  .stat label { display: block; font-size: 0.74rem; color: #949ba4; text-transform: uppercase; letter-spacing: .04em; }
  .stat strong { font-size: 1.12rem; display: block; margin-top: 4px; }
  .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-top: 10px; }
  .step { background: #191b1f; padding: 14px; border-radius: 10px; border-left: 3px solid #5865f2; font-size: 0.9rem; }
  .presets { display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr)); gap: 10px; margin-top: 10px; }
  .preset { background: #191b1f; padding: 12px; border-radius: 10px; border: 1px solid #2d3038; display: flex; flex-direction: column; gap: 4px; font-size: 0.85rem; }
  .preset small { color: #949ba4; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 0.88rem; }
  th, td { text-align: left; padding: 10px; border-bottom: 1px solid #353841; vertical-align: top; }
  th { color: #949ba4; font-weight: 600; }
  .pill { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; background: ${statusColor}; color: #111; }
  .badge { padding: 3px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 700; background: #3f4147; display: inline-block; }
  .badge-completed { background: #248046; color: #fff; }
  .badge-failed { background: #da373c; color: #fff; }
  .badge-in_progress { background: #5865f2; color: #fff; }
  .badge-owner { background: #f1c40f; color: #111; margin-top: 4px; }
  .bar-bg { width: 100%; height: 6px; background: #141518; border-radius: 999px; overflow: hidden; margin-top: 5px; }
  .bar-fill { height: 100%; background: #57f287; }
  code { background: #141518; padding: 2px 6px; border-radius: 5px; font-size: 0.84em; }
  a { color: #00a8fc; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>⚡ Kyoka Quest</h1>
    <span class="pill">${escapeHtml(runtime.status.toUpperCase())}</span>
    <span style="margin-left:10px;color:#b5bac1;">Mode: ${escapeHtml((runtime.accountMode || 'detecting').toUpperCase())} • Gateway: ${runtime.discordConnected ? '🟢 Online' : '🔴 Reconnecting'} • ${escapeHtml(runtime.currentTask)}</span>
    <div class="grid">
      <div class="stat"><label>Account</label><strong>${escapeHtml(stats.last_username ? `@${stats.last_username}` : 'Connecting...')}</strong></div>
      <div class="stat"><label>Prefix / Slash</label><strong><code>${escapeHtml(activePrefix)}</code> • ${cmdList.length} / cmds</strong></div>
      <div class="stat"><label>Uptime</label><strong>${escapeHtml(uptimeStr)}</strong></div>
      <div class="stat"><label>Quests Completed</label><strong>${stats.total_quests_completed}</strong></div>
      <div class="stat"><label>Saved Tokens</label><strong>${stats.configured_accounts}</strong></div>
      <div class="stat"><label>Database</label><strong>${escapeHtml(stats.db_engine.toUpperCase())}</strong></div>
    </div>
    <p style="margin:12px 0 0;color:#b5bac1;font-size:0.88rem;">
      Endpoints: <a href="/commands">/commands</a> • <a href="/health">/health</a> • <a href="/api/stats">/api/stats</a> (Owner scripts are private)
    </p>
  </div>

  <div class="card">
    <h2>🧭 Guided Quick-Start</h2>
    <div class="steps">
      <div class="step"><strong>1. Open Commands Menu</strong><br>Type <code>/help</code> or <code>${escapeHtml(activePrefix)}help</code> in Discord to browse interactive tabs and quick buttons.</div>
      <div class="step"><strong>2. Enable Quest Automation</strong><br>Run <code>/set-token</code> (invisible encrypted storage) then <code>/quests</code> &amp; <code>/run</code>, or use <code>/script</code> with zero token.</div>
      <div class="step"><strong>3. Launch Rich Presence</strong><br>Run <code>/rpc</code> or <code>${escapeHtml(activePrefix)}rpc</code> for 1-click Minecraft, GTA6 Troll, Spotify, Twitch, or Desktop IPC status!</div>
    </div>
  </div>

  <div class="card">
    <h2>🎮 Rich Presence (RPC) Studio Presets</h2>
    <p style="margin:4px 0 8px;color:#b5bac1;font-size:0.9rem;">Active Status: <strong>${escapeHtml(describeRpcConfig(activeRpc).replace(/\*\*/g, ''))}</strong></p>
    <div class="presets">${presetCards}</div>
  </div>

  <div class="card">
    <h2>📖 All Slash &amp; Prefix Commands (${COMMAND_DOCS.length})</h2>
    <table>
      <thead><tr><th>Slash &amp; Prefix Syntax</th><th>Category</th><th>Description</th></tr></thead>
      <tbody>${commandRows}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>⏳ Live Quest Countdown (Unlimited Queue)</h2>
    <table>
      <thead><tr><th>Quest</th><th>Task Type</th><th>Progress</th><th>Status</th></tr></thead>
      <tbody>${activeRows}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>📜 Persisted Quest History</h2>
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
