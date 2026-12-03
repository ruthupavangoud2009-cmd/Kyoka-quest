import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord-api-types/v10';
import type { Client } from '@discordjs/core';
import type { KyokaDatabase } from './database';
import {
	formatDuration,
	getAutoQuestScript,
	renderProgressBar,
} from './questCatalog';
import type { QuestCycleOutcome, QuestScanResult } from './questRunner';
import type { ServerRuntimeStatus } from './server';

const CMD_TYPE_CHAT_INPUT = 1;
const OPT_TYPE_STRING = 3;
const OPT_TYPE_BOOLEAN = 5;
const INTERACTION_TYPE_APP_COMMAND = 2;
const INTERACTION_TYPE_MESSAGE_COMPONENT = 3;
const MSG_FLAG_EPHEMERAL = 1 << 6;
const MENU_CUSTOM_ID_PREFIX = 'kyoka_menu:';

export interface CommandDocEntry {
	name: string;
	category: 'Quests' | 'Account & Token' | 'Utility & Status';
	usage: string;
	summary: string;
	details: string;
}

export const COMMAND_DOCS: CommandDocEntry[] = [
	{
		name: 'quests',
		category: 'Quests',
		usage: '/quests [include_excluded]',
		summary: 'Scan your live available Discord quests',
		details:
			'Fetches active, incomplete, and claimable quests from Discord using your `/set-token` session or admin `USER_TOKEN` and saves them to the database.',
	},
	{
		name: 'run',
		category: 'Quests',
		usage: '/run',
		summary: 'Start completing your available Discord quests now',
		details:
			'Starts completing eligible video/play/activity quests in the background with live `/countdown` timers and posts a follow-up summary when finished.',
	},
	{
		name: 'countdown',
		category: 'Quests',
		usage: '/countdown',
		summary: 'View live countdown timers and progress for active quests',
		details:
			'Displays real-time progress bars, task types, rewards, and remaining time for currently running quests.',
	},
	{
		name: 'script',
		category: 'Quests',
		usage: '/script',
		summary: 'Get the Auto-Quest DevTools script (no server token needed)',
		details:
			'Attaches `kyoka-auto-quest.js` (`code.js`) with step-by-step Discord Desktop/Browser Console instructions for client-side quest completion.',
	},
	{
		name: 'set-token',
		category: 'Account & Token',
		usage: '/set-token <token>',
		summary: 'Privately save your Discord User token for automation',
		details:
			'Verifies your Discord User token (rejects Bot tokens) and stores it AES-256-GCM encrypted in SQLite via an ephemeral reply.',
	},
	{
		name: 'remove-token',
		category: 'Account & Token',
		usage: '/remove-token',
		summary: 'Delete your saved Discord User token from Kyoka Quest',
		details:
			'Removes your encrypted User token from SQLite immediately (ephemeral confirmation).',
	},
	{
		name: 'help',
		category: 'Utility & Status',
		usage: '/help [command]',
		summary: 'Show the full command menu or details for one command',
		details:
			'Opens the categorized Kyoka Quest command menu with quick-action buttons, or pass a command name for detailed usage info.',
	},
	{
		name: 'ping',
		category: 'Utility & Status',
		usage: '/ping',
		summary: 'Check Kyoka Quest bot latency and 24/7 health status',
		details:
			'Measures REST roundtrip latency and displays Gateway status, uptime, database engine, and active task state.',
	},
	{
		name: 'stats',
		category: 'Utility & Status',
		usage: '/stats',
		summary: 'Show persisted database statistics and recent quest history',
		details:
			'Displays total completed quests, cycle count, saved accounts, SQLite/JSON engine info, and the 5 most recent quests.',
	},
];

export const KYOKA_SLASH_COMMANDS: RESTPostAPIChatInputApplicationCommandsJSONBody[] =
	[
		{
			name: 'help',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Show the interactive Kyoka Quest help menu for all commands',
			options: [
				{
					name: 'command',
					description: 'Inspect detailed help for a specific slash command',
					type: OPT_TYPE_STRING,
					required: false,
					choices: COMMAND_DOCS.map((c) => ({
						name: `/${c.name} — ${c.summary}`.slice(0, 100),
						value: c.name,
					})),
				},
			],
		},
		{
			name: 'ping',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Check Kyoka Quest bot latency and 24/7 health status',
		},
		{
			name: 'stats',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Show persisted database statistics and recent quest history',
		},
		{
			name: 'countdown',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'View live countdown timers and progress for active quests',
		},
		{
			name: 'script',
			type: CMD_TYPE_CHAT_INPUT,
			description:
				'Get the Auto-Quest DevTools script (no user token needed on server)',
		},
		{
			name: 'quests',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Scan your live available Discord quests',
			options: [
				{
					name: 'include_excluded',
					description: 'Also check excluded quests (default: false)',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
			],
		},
		{
			name: 'run',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Start completing your available Discord quests now',
		},
		{
			name: 'set-token',
			type: CMD_TYPE_CHAT_INPUT,
			description:
				'Privately save your Discord User token for /quests and /run automation',
			options: [
				{
					name: 'token',
					description:
						'Your Discord user account token (stored encrypted, ephemeral reply)',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'remove-token',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Delete your saved Discord User token from Kyoka Quest',
		},
	];

export interface CommandRuntimeContext {
	db: KyokaDatabase;
	runtime: ServerRuntimeStatus;
	applicationId: string;
	getEnvUserToken: () => string;
	detectAccount: (token: string) => Promise<{
		mode: 'bot' | 'user';
		userId: string;
		username: string;
	}>;
	scanQuests: (
		userToken: string,
		db: KyokaDatabase,
		includeExcluded?: boolean,
	) => Promise<QuestScanResult>;
	executeQuests: (
		userToken: string,
		db: KyokaDatabase,
		runtime: ServerRuntimeStatus,
	) => Promise<QuestCycleOutcome & { userId: string; username: string }>;
	isRunActive: (userId: string) => boolean;
}

function getCallerInfo(interaction: any): {
	id: string;
	username: string;
	permissions: string | null;
} {
	const user = interaction?.member?.user || interaction?.user;
	return {
		id: String(user?.id || ''),
		username: String(user?.username || 'unknown'),
		permissions: interaction?.member?.permissions
			? String(interaction.member.permissions)
			: null,
	};
}

function getOptionValue<T = unknown>(
	interaction: any,
	optionName: string,
): T | undefined {
	const options = interaction?.data?.options;
	if (!Array.isArray(options)) return undefined;
	const found = options.find((opt: any) => opt?.name === optionName);
	return found ? (found.value as T) : undefined;
}

function isCallerAuthorizedForEnvToken(
	callerId: string,
	permissions: string | null,
	inDm: boolean,
): boolean {
	const configuredOwner = (
		process.env.OWNER_ID ||
		process.env.OWNER_DISCORD_ID ||
		''
	).trim();
	if (configuredOwner && configuredOwner === callerId) return true;
	if (inDm && !configuredOwner) return true;
	if (permissions) {
		try {
			const permBits = BigInt(permissions);
			const MANAGE_GUILD = 0x20n;
			const ADMINISTRATOR = 0x8n;
			if (
				(permBits & ADMINISTRATOR) !== 0n ||
				(permBits & MANAGE_GUILD) !== 0n
			) {
				return true;
			}
		} catch {
			// Ignore malformed permission string
		}
	}
	return false;
}

function resolveUserTokenForCaller(
	caller: { id: string; permissions: string | null },
	inDm: boolean,
	context: CommandRuntimeContext,
): { token: string; source: 'saved' | 'env' } | null {
	const saved = caller.id ? context.db.getUserToken(caller.id) : null;
	if (saved?.token) {
		return { token: saved.token, source: 'saved' };
	}
	const envToken = context.getEnvUserToken().trim();
	if (
		envToken &&
		isCallerAuthorizedForEnvToken(caller.id, caller.permissions, inDm)
	) {
		return { token: envToken, source: 'env' };
	}
	return null;
}

/**
 * Sync slash commands globally (or to GUILD_ID if configured) on Discord Bot startup.
 */
export async function registerSlashCommands(
	client: Pick<Client, 'api'>,
	applicationId: string,
): Promise<string[]> {
	const guildId = (process.env.GUILD_ID || process.env.DEV_GUILD_ID || '').trim();
	const registeredNames = KYOKA_SLASH_COMMANDS.map((c) => `/${c.name}`);

	if (guildId) {
		const res = (await client.api.applicationCommands.bulkOverwriteGuildCommands(
			applicationId,
			guildId,
			KYOKA_SLASH_COMMANDS,
		)) as any[];
		const verifiedCount = Array.isArray(res) ? res.length : KYOKA_SLASH_COMMANDS.length;
		console.log(
			`[Kyoka Quest] Registered ${verifiedCount} guild slash command(s) in ${guildId}: ${registeredNames.join(', ')}`,
		);
	} else {
		const res = (await client.api.applicationCommands.bulkOverwriteGlobalCommands(
			applicationId,
			KYOKA_SLASH_COMMANDS,
		)) as any[];
		const verifiedCount = Array.isArray(res) ? res.length : KYOKA_SLASH_COMMANDS.length;
		console.log(
			`[Kyoka Quest] Registered ${verifiedCount} global slash command(s): ${registeredNames.join(', ')}`,
		);
		console.log(
			'[Kyoka Quest] Tip: If Discord desktop/mobile hides new global / commands briefly, press Ctrl+R or set GUILD_ID in Render for instant sync.',
		);
	}

	console.log(
		`[Kyoka Quest] Bot Invite URL (includes commands scope): https://discord.com/oauth2/authorize?client_id=${applicationId}&permissions=2147534848&scope=bot%20applications.commands`,
	);
	return registeredNames;
}

function buildHelpComponents(selectedCmd?: string): any[] {
	if (selectedCmd) {
		return [
			{
				type: 1,
				components: [
					{
						type: 2,
						style: 1,
						label: 'All Slash Commands',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}help`,
					},
					{
						type: 2,
						style: 2,
						label: 'Stats',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}stats`,
					},
					{
						type: 2,
						style: 2,
						label: 'Get Script',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}script`,
					},
				],
			},
		];
	}

	return [
		{
			type: 1,
			components: [
				{
					type: 2,
					style: 1,
					label: 'Scan Quests',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}quests`,
				},
				{
					type: 2,
					style: 3,
					label: 'Live Countdown',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown`,
				},
				{
					type: 2,
					style: 2,
					label: 'Stats',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}stats`,
				},
				{
					type: 2,
					style: 2,
					label: 'Get Script',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}script`,
				},
				{
					type: 2,
					style: 2,
					label: 'Ping',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}ping`,
				},
			],
		},
	];
}

function formatCategoryCommands(
	category: CommandDocEntry['category'],
): string {
	return COMMAND_DOCS.filter((c) => c.category === category)
		.map((c) => `\`${c.usage}\`\n> ${c.summary}`)
		.join('\n');
}

async function handleHelp(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const requestedCmd = String(
		getOptionValue<string>(interaction, 'command') || '',
	)
		.trim()
		.replace(/^\//, '');
	const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${context.applicationId}&permissions=2147534848&scope=bot%20applications.commands`;

	if (requestedCmd) {
		const doc = COMMAND_DOCS.find((c) => c.name === requestedCmd);
		if (!doc) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				flags: MSG_FLAG_EPHEMERAL,
				content: `No help entry found for \`/${requestedCmd}\`. Run \`/help\` to list all ${COMMAND_DOCS.length} commands.`,
			});
			return;
		}
		await client.api.interactions.reply(interaction.id, interaction.token, {
			embeds: [
				{
					title: `Kyoka Quest — Command /${doc.name}`,
					color: 0x5865f2,
					description: doc.summary,
					fields: [
						{ name: 'Syntax', value: `\`${doc.usage}\``, inline: true },
						{ name: 'Category', value: doc.category, inline: true },
						{ name: 'How It Works', value: doc.details, inline: false },
					],
					footer: { text: 'Tip: Click All Slash Commands below to view the full menu.' },
				},
			],
			components: buildHelpComponents(doc.name),
		});
		return;
	}

	const stats = context.db.getStats();
	const activeCount = (context.runtime.activeQuests || []).filter(
		(q) => q.status === 'Running',
	).length;

	await client.api.interactions.reply(interaction.id, interaction.token, {
		embeds: [
			{
				title: `⚡ Kyoka Quest — Complete Help Menu (${COMMAND_DOCS.length} Commands)`,
				color: 0x5865f2,
				description:
					'Every slash command registered in Kyoka Quest is grouped below. Pass `/help command:<name>` or tap any quick button below.',
				fields: [
					{
						name: '🎯 Quest Automation Commands',
						value: formatCategoryCommands('Quests'),
					},
					{
						name: '🔐 Account & Token Security',
						value: formatCategoryCommands('Account & Token'),
					},
					{
						name: '🛠️ Utility & Monitoring',
						value: formatCategoryCommands('Utility & Status'),
					},
					{
						name: '⚙️ Live Status & Setup',
						value: [
							`• **Gateway:** ${context.runtime.discordConnected ? 'Online 24/7' : 'Connecting'} • **Active Quests:** ${activeCount} • **Saved Tokens:** ${stats.configured_accounts}`,
							'• **Run Quests:** Use `/set-token` (encrypted, ephemeral) then `/quests` or `/run`, **or** tap `Get Script` (`/script`) for zero-token Discord Console mode.',
							`• **Missing `/` in another server?** [Re-invite with applications.commands scope](${inviteUrl})`,
						].join('\n'),
					},
				],
				footer: {
					text: `All ${COMMAND_DOCS.length} slash commands synced • Use buttons below for quick actions`,
				},
			},
		],
		components: buildHelpComponents(),
	});
}

async function handlePing(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const started = Date.now();
	await client.api.interactions.defer(interaction.id, interaction.token);
	const latencyMs = Date.now() - started;
	const uptimeSecs = Math.max(
		0,
		Math.floor((Date.now() - context.runtime.bootedAt) / 1000),
	);
	const stats = context.db.getStats();

	await client.api.interactions.editReply(
		context.applicationId,
		interaction.token,
		{
			embeds: [
				{
					title: 'Kyoka Quest — Online 24/7',
					color: 0x57f287,
					fields: [
						{ name: 'REST Roundtrip', value: `${latencyMs}ms`, inline: true },
						{
							name: 'Gateway',
							value: context.runtime.discordConnected
								? 'Connected'
								: 'Reconnecting',
							inline: true,
						},
						{ name: 'Uptime', value: formatDuration(uptimeSecs), inline: true },
						{ name: 'Database', value: stats.db_engine.toUpperCase(), inline: true },
						{ name: 'Status', value: context.runtime.currentTask, inline: false },
					],
				},
			],
		},
	);
}

async function handleStats(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const stats = context.db.getStats();
	const recent = context.db.getRecentQuests(5);
	const recentLines = recent.length
		? recent
				.map(
					(q) =>
						`- **${q.quest_name}** (${q.app_name}) — \`${q.status.toUpperCase()}\``,
				)
				.join('\n')
		: '_No quests recorded yet._';

	await client.api.interactions.reply(interaction.id, interaction.token, {
		embeds: [
			{
				title: 'Kyoka Quest — Persistent Stats',
				color: 0x5865f2,
				fields: [
					{
						name: 'Completed Quests',
						value: String(stats.total_quests_completed),
						inline: true,
					},
					{ name: 'Total Cycles', value: String(stats.total_cycles), inline: true },
					{
						name: 'Saved Accounts',
						value: String(stats.configured_accounts),
						inline: true,
					},
					{
						name: 'Database Engine',
						value: stats.db_engine.toUpperCase(),
						inline: true,
					},
					{
						name: 'Last Cycle',
						value: stats.last_cycle_at || 'Never',
						inline: true,
					},
					{ name: 'Recent Quests', value: recentLines, inline: false },
				],
			},
		],
	});
}

async function handleCountdown(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const active = context.runtime.activeQuests || [];
	if (active.length === 0) {
		await client.api.interactions.reply(interaction.id, interaction.token, {
			embeds: [
				{
					title: 'Kyoka Quest — Live Countdown',
					color: 0xfee75c,
					description:
						'No active quest countdowns running right now.\nUse `/run` to start quests or check `/stats` for completed history.',
				},
			],
		});
		return;
	}

	const lines = active.slice(0, 10).map((q, i) => {
		const bar = renderProgressBar(q.doneSeconds, q.totalSeconds, 10);
		const eta =
			q.status === 'Done'
				? 'DONE'
				: q.status === 'Failed'
					? 'FAILED'
					: q.status === 'Unsupported'
						? 'DESKTOP APP ONLY'
						: `${formatDuration(q.remainingSeconds)} left`;
		return (
			`**${i + 1}. ${q.name}** (${q.reward})\n` +
			`\`${bar}\` | \`${q.taskType}\` | **${eta}**`
		);
	});

	await client.api.interactions.reply(interaction.id, interaction.token, {
		embeds: [
			{
				title: 'Kyoka Quest — Live Progress & Countdowns',
				color: 0x57f287,
				description: lines.join('\n\n'),
				footer: { text: `Status: ${context.runtime.currentTask}` },
			},
		],
	});
}

async function handleScript(
	client: Pick<Client, 'api'>,
	interaction: any,
): Promise<void> {
	const scriptContent = getAutoQuestScript();
	await client.api.interactions.reply(interaction.id, interaction.token, {
		content:
			'**Auto-Quest DevTools Script (merged from Auto-Quest-Discord)**\n' +
			'Use this when you do not want to store a User token on the server:\n' +
			'1. Accept/enroll in the quest inside Discord.\n' +
			'2. Open **Discord Desktop** (recommended for Play/Stream quests) or Discord Web and press `Ctrl+Shift+I` -> **Console**.\n' +
			'3. Download and paste `kyoka-auto-quest.js` attached below and press `Enter`.',
		files: [
			{
				name: 'kyoka-auto-quest.js',
				data: scriptContent,
				contentType: 'text/javascript',
			},
		],
	});
}

async function handleSetToken(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const caller = getCallerInfo(interaction);
	const rawToken = String(
		getOptionValue<string>(interaction, 'token') || '',
	).trim();
	await client.api.interactions.defer(interaction.id, interaction.token, {
		flags: MSG_FLAG_EPHEMERAL,
	});

	if (!rawToken) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{ content: 'Please pass a valid Discord User token.' },
		);
		return;
	}

	try {
		const account = await context.detectAccount(rawToken);
		if (account.mode !== 'user') {
			await client.api.interactions.editReply(
				context.applicationId,
				interaction.token,
				{
					content:
						'That token is a **Bot** token. Discord Quests (`/quests/@me`) require a **User** account token — or use `/script` instead without sharing any token.',
				},
			);
			return;
		}
		context.db.saveUserToken(caller.id, rawToken, account.username, true);
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{
				content: `Saved encrypted user token for **@${account.username}** (\`${account.userId}\`). You can now use \`/quests\`, \`/run\`, and \`/remove-token\` anytime.`,
			},
		);
	} catch (err: any) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{
				content: `Could not verify token: ${err?.message || String(err)}`,
			},
		);
	}
}

async function handleRemoveToken(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const caller = getCallerInfo(interaction);
	const removed = context.db.removeUserToken(caller.id);
	await client.api.interactions.reply(interaction.id, interaction.token, {
		flags: MSG_FLAG_EPHEMERAL,
		content: removed
			? 'Your saved user token has been deleted from Kyoka Quest.'
			: 'You did not have a saved user token stored.',
	});
}

function noUserTokenReplyText(): string {
	return (
		'No Discord User token is configured for your account.\n' +
		'- Run `/set-token` (ephemeral & encrypted) or ask the host to set `USER_TOKEN` in Render Env Vars, **or**\n' +
		'- Run `/script` to complete quests directly in your Discord Desktop/Browser Console without any token.'
	);
}

async function handleQuests(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const caller = getCallerInfo(interaction);
	const inDm = !interaction?.guild_id;
	const tokenInfo = resolveUserTokenForCaller(caller, inDm, context);
	const useEphemeral = tokenInfo?.source === 'saved';

	await client.api.interactions.defer(interaction.id, interaction.token, {
		...(useEphemeral ? { flags: MSG_FLAG_EPHEMERAL } : {}),
	});

	if (!tokenInfo) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{ content: noUserTokenReplyText() },
		);
		return;
	}

	const includeExcluded = Boolean(
		getOptionValue<boolean>(interaction, 'include_excluded'),
	);

	try {
		const scan = await context.scanQuests(
			tokenInfo.token,
			context.db,
			includeExcluded,
		);
		const pendingText = scan.validQuests.length
			? scan.validQuests
					.slice(0, 10)
					.map(
						(q, idx) =>
							`**${idx + 1}. ${q.name}** (${q.applicationName})\n` +
							`Task: \`${q.taskType}\` | Est: \`${formatDuration(q.remainingSeconds)}\` | Reward: **${q.reward}**`,
					)
					.join('\n\n')
			: '_No pending/uncompleted quests found right now._';

		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{
				embeds: [
					{
						title: `Quests for @${scan.username}`,
						color: 0x5865f2,
						description: pendingText,
						footer: {
							text: `Total: ${scan.totalQuests} | Todo: ${scan.validQuests.length} | Completed: ${scan.completedQuests.length} | Claimable: ${scan.claimableQuests.length}`,
						},
					},
				],
			},
		);
	} catch (err: any) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{ content: `Failed to scan quests: ${err?.message || String(err)}` },
		);
	}
}

async function handleRun(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const caller = getCallerInfo(interaction);
	const inDm = !interaction?.guild_id;
	const tokenInfo = resolveUserTokenForCaller(caller, inDm, context);
	const useEphemeral = tokenInfo?.source === 'saved';

	await client.api.interactions.defer(interaction.id, interaction.token, {
		...(useEphemeral ? { flags: MSG_FLAG_EPHEMERAL } : {}),
	});

	if (!tokenInfo) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{ content: noUserTokenReplyText() },
		);
		return;
	}

	try {
		const scan = await context.scanQuests(tokenInfo.token, context.db, false);
		if (context.isRunActive(scan.userId)) {
			await client.api.interactions.editReply(
				context.applicationId,
				interaction.token,
				{
					content: `A quest cycle is already running for **@${scan.username}**. Use \`/countdown\` to monitor progress.`,
				},
			);
			return;
		}

		if (scan.validQuests.length === 0) {
			await client.api.interactions.editReply(
				context.applicationId,
				interaction.token,
				{
					content: `Scanned **@${scan.username}**: no incomplete quests to run right now (${scan.completedQuests.length} completed).`,
				},
			);
			return;
		}

		const listText = scan.validQuests
			.slice(0, 8)
			.map(
				(q) =>
					`- **${q.name}** (\`${q.taskType}\`, ~${formatDuration(q.remainingSeconds)}, reward: ${q.reward})`,
			)
			.join('\n');

		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{
				embeds: [
					{
						title: `Started ${scan.validQuests.length} Quest(s) for @${scan.username}`,
						color: 0x57f287,
						description: `${listText}\n\nUse \`/countdown\` anytime to watch live remaining timers.`,
					},
				],
			},
		);

		void context
			.executeQuests(tokenInfo.token, context.db, context.runtime)
			.then(async (outcome) => {
				context.runtime.status = context.runtime.discordConnected
					? 'online'
					: 'idle';
				context.runtime.currentTask =
					'Online 24/7 • Slash commands ready';
				try {
					await client.api.interactions.followUp(
						context.applicationId,
						interaction.token,
						{
							...(useEphemeral ? { flags: MSG_FLAG_EPHEMERAL } : {}),
							content: `Finished quest run for **@${outcome.username}**: ${outcome.summary}`,
						},
					);
				} catch {
					// Ignore if 15-minute interaction token expired on long quests
				}
			})
			.catch((err) => {
				context.runtime.status = context.runtime.discordConnected
					? 'online'
					: 'error';
				context.runtime.lastError = err?.message || String(err);
			});
	} catch (err: any) {
		await client.api.interactions.editReply(
			context.applicationId,
			interaction.token,
			{
				content: `Could not start quest run: ${err?.message || String(err)}`,
			},
		);
	}
}

/**
 * Route incoming Discord Application Command & Help-Menu Button interactions.
 */
export async function handleInteraction(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	let commandName = '';
	if (interaction?.type === INTERACTION_TYPE_APP_COMMAND) {
		commandName = String(interaction?.data?.name || '');
	} else if (interaction?.type === INTERACTION_TYPE_MESSAGE_COMPONENT) {
		const customId = String(interaction?.data?.custom_id || '');
		if (!customId.startsWith(MENU_CUSTOM_ID_PREFIX)) return;
		commandName = customId.slice(MENU_CUSTOM_ID_PREFIX.length);
	} else {
		return;
	}

	try {
		switch (commandName) {
			case 'help':
				await handleHelp(client, interaction, context);
				break;
			case 'ping':
				await handlePing(client, interaction, context);
				break;
			case 'stats':
				await handleStats(client, interaction, context);
				break;
			case 'countdown':
				await handleCountdown(client, interaction, context);
				break;
			case 'script':
				await handleScript(client, interaction);
				break;
			case 'set-token':
				await handleSetToken(client, interaction, context);
				break;
			case 'remove-token':
				await handleRemoveToken(client, interaction, context);
				break;
			case 'quests':
				await handleQuests(client, interaction, context);
				break;
			case 'run':
				await handleRun(client, interaction, context);
				break;
			default:
				await client.api.interactions.reply(
					interaction.id,
					interaction.token,
					{
						flags: MSG_FLAG_EPHEMERAL,
						content: `Unknown command \`/${commandName}\`. Try \`/help\`.`,
					},
				);
		}
	} catch (err: any) {
		console.error(
			`[Kyoka Quest] Slash command /${commandName} error:`,
			err?.message || err,
		);
		try {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				flags: MSG_FLAG_EPHEMERAL,
				content: `Command error: ${err?.message || 'Unexpected error'}`,
			});
		} catch {
			try {
				await client.api.interactions.editReply(
					context.applicationId,
					interaction.token,
					{
						content: `Command error: ${err?.message || 'Unexpected error'}`,
					},
				);
			} catch {
				// Ignore
			}
		}
	}
}
