import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord-api-types/v10';
import type { Client } from '@discordjs/core';
import type { GateMatchScope, UserStatusBioStore } from './bioGate';
import type { KyokaDatabase } from './database';
import {
	COMMAND_DOCS,
	type CommandCategory,
	type CommandDocEntry,
	HELP_SELECT_ID,
	HELP_TAB_PREFIX,
	MENU_CUSTOM_ID_PREFIX,
	QUEST_SELECT_ID,
	RPC_BTN_PREFIX,
	RPC_SELECT_ID,
	buildModularHelpComponents,
	buildModuleHelpEmbed,
	buildSingleCommandHelpEmbed,
	normalizeHelpTabKey,
} from './helpUi';
import {
	IGNORED_PROMO_QUEST_IDS,
	QUEST_DB,
	formatDuration,
	getAutoQuestScript,
	renderProgressBar,
} from './questCatalog';
import type {
	QuestClaimOutcome,
	QuestCycleOptions,
	QuestCycleOutcome,
	QuestScanResult,
} from './questRunner';
import {
	RPC_PRESETS,
	type RpcConfig,
	buildPresetRpcConfig,
	describeRpcConfig,
	generateDesktopRpcScript,
	normalizeOnlineStatus,
	normalizeRpcMode,
} from './rpc';
import type { ServerRuntimeStatus } from './server';
import {
	type VcConfig,
	defaultVcConfig,
	describeVcConfig,
} from './voice';

export { COMMAND_DOCS, type CommandCategory, type CommandDocEntry };

const CMD_TYPE_CHAT_INPUT = 1;
const OPT_TYPE_STRING = 3;
const OPT_TYPE_INTEGER = 4;
const OPT_TYPE_BOOLEAN = 5;
const INTERACTION_TYPE_APP_COMMAND = 2;
const INTERACTION_TYPE_MESSAGE_COMPONENT = 3;
const INTERACTION_TYPE_MODAL_SUBMIT = 5;
const MSG_FLAG_EPHEMERAL = 1 << 6;

export const PAGE_SIZE_QUESTS = 6;
const MODAL_ID_RPC = 'kyoka_modal:rpc';

const OWNER_ACTIONS = [
	{ name: 'status — Diagnostics & config overview', value: 'status' },
	{ name: 'runall — Force sweep across ALL saved accounts', value: 'runall' },
	{ name: 'prefix — Change bot prefix (value=<prefix>)', value: 'prefix' },
	{ name: 'interval — Set scan interval minutes (value=0..N)', value: 'interval' },
	{ name: 'autoclaim — Toggle auto reward claim (value=on|off)', value: 'autoclaim' },
	{ name: 'excluded — Toggle excluded quests scan (value=on|off)', value: 'excluded' },
	{ name: 'accounts — List saved encrypted user accounts', value: 'accounts' },
	{ name: 'revoke — Remove user token (value=<user_id>)', value: 'revoke' },
	{ name: 'skip — Blacklist quest ID (value=<quest_id>)', value: 'skip' },
	{ name: 'unskip — Remove quest from blacklist (value=<quest_id>)', value: 'unskip' },
	{ name: 'ban — Block user from bot commands (value=<user_id>)', value: 'ban' },
	{ name: 'unban — Unblock user (value=<user_id>)', value: 'unban' },
	{ name: 'botadmin — Add/remove Bot Admin (value=add|remove extra=<id>)', value: 'botadmin' },
	{ name: 'gate — Enable/disable Bio/Status gate (value=on|off)', value: 'gate' },
	{ name: 'gatetext — Set required status/bio text (value=<text>)', value: 'gatetext' },
	{ name: 'gatescope — Gate check target (value=both|status|bio)', value: 'gatescope' },
	{ name: 'checkuser — Test a user bio/status match (value=<user_id>)', value: 'checkuser' },
	{ name: 'coowner — Add/remove co-owner (value=add|remove extra=<id>)', value: 'coowner' },
	{ name: 'sync — Re-register Discord slash commands now', value: 'sync' },
	{ name: 'reconnect — Force Gateway reconnect & reapply RPC', value: 'reconnect' },
	{ name: 'dbclear — Clear stored quest/cycle logs (keeps tokens)', value: 'dbclear' },
	{ name: 'backup — Export private encrypted DB backup JSON', value: 'backup' },
	{ name: 'say — Send bot message in channel (value=<text>)', value: 'say' },
];

export const KYOKA_SLASH_COMMANDS: RESTPostAPIChatInputApplicationCommandsJSONBody[] =
	[
		{
			name: 'welcome',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Guided Welcome Panel with interactive Quest Selector (run all or pick 1)',
		},
		{
			name: 'help',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Interactive Kyoka Quest help hub for all slash & prefix commands',
			options: [
				{
					name: 'command',
					description: 'Inspect detailed help for one command',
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
			name: 'quests',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Scan ALL available, incomplete, and claimable Discord quests',
			options: [
				{
					name: 'include_excluded',
					description: 'Include excluded quests as well (true/false)',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
				{
					name: 'page',
					description: 'Page number (default: 1)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
			],
		},
		{
			name: 'run',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Run ALL eligible Discord quests (no quest count limit)',
			options: [
				{
					name: 'quest',
					description: 'Optional single quest ID or name filter',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'include_excluded',
					description: 'Include excluded quests during this run',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
			],
		},
		{
			name: 'claim',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Claim rewards for all completed unclaimed Discord quests',
		},
		{
			name: 'countdown',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'View live countdown timers & progress bars for active quests',
			options: [
				{
					name: 'page',
					description: 'Page number (default: 1)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
			],
		},
		{
			name: 'quest-info',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Search built-in QUEST_DB & history by quest ID or name',
			options: [
				{
					name: 'query',
					description: 'Quest ID or partial quest name',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'script',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Private Owner-Only DevTools script (never shared publicly)',
		},
		{
			name: 'rpc',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Guided Rich Presence Studio (Minecraft, GTA6 Troll, Spotify, Twitch)',
			options: [
				{
					name: 'preset',
					description: '1-click Rich Presence preset',
					type: OPT_TYPE_STRING,
					required: false,
					choices: Object.entries(RPC_PRESETS).map(([k, v]) => ({
						name: `${v.label} — ${v.description}`.slice(0, 100),
						value: k,
					})),
				},
				{
					name: 'mode',
					description: 'Activity mode (game, spotify, twitch, watching, competing, custom, off)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Game (Playing)', value: 'game' },
						{ name: 'Spotify (Listening)', value: 'spotify' },
						{ name: 'Twitch (Streaming)', value: 'twitch' },
						{ name: 'Watching', value: 'watching' },
						{ name: 'Competing', value: 'competing' },
						{ name: 'Custom Status', value: 'custom' },
						{ name: 'Off (Clear RPC)', value: 'off' },
					],
				},
				{
					name: 'status',
					description: 'Online status (online, idle, dnd, invisible)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Online', value: 'online' },
						{ name: 'Idle', value: 'idle' },
						{ name: 'Do Not Disturb (DND)', value: 'dnd' },
						{ name: 'Invisible', value: 'invisible' },
					],
				},
				{ name: 'name', description: 'Main title (Game name / Song / Stream)', type: OPT_TYPE_STRING, required: false },
				{ name: 'details', description: 'First subtitle line below title', type: OPT_TYPE_STRING, required: false },
				{ name: 'state', description: 'Second line / Party state', type: OPT_TYPE_STRING, required: false },
				{ name: 'url', description: 'Twitch/YouTube stream URL (for twitch mode)', type: OPT_TYPE_STRING, required: false },
				{ name: 'app_id', description: 'Discord Application ID (for Game/Twitch assets)', type: OPT_TYPE_STRING, required: false },
				{ name: 'large_image', description: 'Large asset key, spotify:..., or https:// URL', type: OPT_TYPE_STRING, required: false },
				{ name: 'image_url', description: 'Direct https:// logo URL (auto-proxied to Discord CDN)', type: OPT_TYPE_STRING, required: false },
				{ name: 'large_text', description: 'Hover text on large image', type: OPT_TYPE_STRING, required: false },
				{ name: 'small_image', description: 'Small asset key or URL', type: OPT_TYPE_STRING, required: false },
				{ name: 'small_text', description: 'Hover text on small image', type: OPT_TYPE_STRING, required: false },
				{ name: 'button1_label', description: 'Custom button 1 text (User RPC / Desktop script)', type: OPT_TYPE_STRING, required: false },
				{ name: 'button1_url', description: 'Custom button 1 https:// URL', type: OPT_TYPE_STRING, required: false },
				{
					name: 'target',
					description: 'Apply RPC to your linked account (default) or Bot profile',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'User Account Session (default)', value: 'user' },
						{ name: 'Bot Profile (Owner/Admin only)', value: 'bot' },
					],
				},
				{
					name: 'desktop_script',
					description: 'Attach local discord-rpc Desktop IPC script file',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
			],
		},
		{
			name: 'link',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Link & privately encrypt your Discord User token (remembered 24/7)',
			options: [
				{
					name: 'token',
					description: 'Your Discord user token',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'unlink',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Unlink & delete your saved Discord User token',
		},
		{
			name: 'status',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Quickly change bot online status or custom status text (Owner/Admin)',
			options: [
				{
					name: 'value',
					description: 'online, idle, dnd, invisible, or custom status text',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'set-token',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Privately save your Discord User token (encrypted, ephemeral)',
			options: [
				{
					name: 'token',
					description: 'Your Discord user token',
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
		{
			name: 'ping',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Check latency, Gateway status, prefix, RPC, and uptime',
		},
		{
			name: 'stats',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Show persisted database statistics and full quest history',
			options: [
				{
					name: 'page',
					description: 'History page number (default: 1)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
			],
		},
		{
			name: 'owner',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only admin panel (prefix, interval, runall, blacklist, ban, sync)',
			options: [
				{
					name: 'action',
					description: 'Owner action to run',
					type: OPT_TYPE_STRING,
					required: true,
					choices: OWNER_ACTIONS,
				},
				{
					name: 'value',
					description: 'Action argument (prefix, minutes, on/off, quest_id, user_id, text)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'extra',
					description: 'Extra argument (e.g. target user ID for coowner)',
					type: OPT_TYPE_STRING,
					required: false,
				},
			],
		},
		{
			name: 'vc',
			description: 'Keep your linked Discord account in a Voice Channel (with Live Stream badge!)',
			options: [
				{
					name: 'channel_id',
					description: 'Voice Channel ID to join (defaults to leaving if action=leave)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'guild_id',
					description: 'Server ID (auto-detected if used inside that server)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'stream',
					description: 'Start Go Live / Stream in the Voice Channel (true/false)',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
				{
					name: 'mute',
					description: 'Self-mute in Voice Channel',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
				{
					name: 'deaf',
					description: 'Self-deafen in Voice Channel',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
				{
					name: 'video',
					description: 'Enable camera/video flag in Voice Channel',
					type: OPT_TYPE_BOOLEAN,
					required: false,
				},
				{
					name: 'action',
					description: 'Voice action (join, stream, leave, status)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Join VC', value: 'join' },
						{ name: 'Toggle Live Stream', value: 'stream' },
						{ name: 'Leave VC', value: 'leave' },
						{ name: 'Status', value: 'status' },
					],
				},
			],
		},
	];

export interface CommandRuntimeContext {
	db: KyokaDatabase;
	runtime: ServerRuntimeStatus;
	applicationId: string;
	accountMode: 'bot' | 'user';
	getEnvUserToken: () => string;
	getStaticOwnerIds: () => string[];
	detectAccount: (token: string) => Promise<{
		mode: 'bot' | 'user';
		userId: string;
		username: string;
		ownerIds?: string[];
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
		options?: QuestCycleOptions,
	) => Promise<QuestCycleOutcome & { userId: string; username: string }>;
	claimQuests: (
		userToken: string,
		db: KyokaDatabase,
	) => Promise<QuestClaimOutcome>;
	isRunActive: (userId: string) => boolean;
	applyRpc: (config: RpcConfig, userId?: string) => Promise<void>;
	applyVc?: (config: VcConfig, userId?: string) => Promise<void>;
	statusBioStore?: UserStatusBioStore;
	getBotToken?: () => string;
	syncCommands?: () => Promise<string[]>;
	requestReconnect?: () => Promise<void>;
	runAllAccounts?: () => Promise<{ accountsRun: number; totalCompleted: number; summary: string }>;
}

export interface ReplyPayload {
	content?: string;
	embeds?: any[];
	components?: any[];
	files?: { name: string; data: string | Buffer | Uint8Array; contentType?: string }[];
	ephemeral?: boolean;
}

export interface CommandResponder {
	reply: (payload: ReplyPayload) => Promise<void>;
	updateOrReply: (payload: ReplyPayload) => Promise<void>;
	defer: (ephemeral?: boolean) => Promise<void>;
	editReply: (payload: ReplyPayload) => Promise<void>;
	followUp: (payload: ReplyPayload) => Promise<void>;
	showModal?: (modal: { custom_id: string; title: string; components: any[] }) => Promise<void>;
}

export interface CommandInvocation {
	source: 'slash' | 'button' | 'modal' | 'prefix';
	commandName: string;
	caller: { id: string; username: string; permissions: string | null };
	channelId: string;
	guildId: string | null;
	inDm: boolean;
	supportsComponents: boolean;
	args: Record<string, any>;
}

const DEFAULT_OWNER_IDS = ['1505515188991033409'];

export function extractDiscordId(raw: string | undefined): string {
	return String(raw || '')
		.replace(/[<@!&#>]/g, '')
		.trim();
}

export function isBotOwner(
	userId: string,
	context: CommandRuntimeContext,
): boolean {
	if (!userId) return false;
	const envOwners = String(
		process.env.OWNER_ID || process.env.OWNER_DISCORD_ID || '',
	)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	const allOwners = new Set<string>([
		...DEFAULT_OWNER_IDS,
		...envOwners,
		...context.getStaticOwnerIds(),
		...context.db.getExtraOwners(),
	]);
	return allOwners.has(String(userId));
}

export function isBotAdmin(
	userId: string,
	context: CommandRuntimeContext,
): boolean {
	if (!userId) return false;
	return isBotOwner(userId, context) || context.db.getAdmins().includes(String(userId));
}

function getAllOwnerIds(context: CommandRuntimeContext): string[] {
	const envOwners = String(
		process.env.OWNER_ID || process.env.OWNER_DISCORD_ID || '',
	)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	return Array.from(
		new Set<string>([
			...DEFAULT_OWNER_IDS,
			...envOwners,
			...context.getStaticOwnerIds(),
			...context.db.getExtraOwners(),
		]),
	);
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
	if (!envToken) return null;

	if (isBotOwner(caller.id, context)) {
		return { token: envToken, source: 'env' };
	}
	if (inDm && getAllOwnerIds(context).length === 0) {
		return { token: envToken, source: 'env' };
	}
	if (caller.permissions) {
		try {
			const permBits = BigInt(caller.permissions);
			if ((permBits & 0x8n) !== 0n || (permBits & 0x20n) !== 0n) {
				return { token: envToken, source: 'env' };
			}
		} catch {
			// Ignore malformed permissions
		}
	}
	return null;
}

function filterPayload(
	payload: ReplyPayload,
	supportsComponents: boolean,
): Record<string, any> {
	const out: Record<string, any> = {};
	if (payload.content !== undefined) out.content = payload.content;
	if (payload.embeds !== undefined) out.embeds = payload.embeds;
	if (supportsComponents && payload.components !== undefined) {
		out.components = payload.components;
	}
	if (payload.files !== undefined) out.files = payload.files;
	if (payload.ephemeral) out.flags = MSG_FLAG_EPHEMERAL;
	return out;
}

function makeInteractionResponder(
	client: Pick<Client, 'api'>,
	interaction: any,
	applicationId: string,
	supportsComponents: boolean,
	isUpdateCapable: boolean,
): CommandResponder {
	return {
		reply: async (payload) => {
			await client.api.interactions.reply(
				interaction.id,
				interaction.token,
				filterPayload(payload, supportsComponents) as any,
			);
		},
		updateOrReply: async (payload) => {
			const clean = filterPayload(payload, supportsComponents);
			if (isUpdateCapable) {
				await client.api.interactions.updateMessage(
					interaction.id,
					interaction.token,
					clean as any,
				);
			} else {
				await client.api.interactions.reply(
					interaction.id,
					interaction.token,
					clean as any,
				);
			}
		},
		defer: async (ephemeral) => {
			await client.api.interactions.defer(interaction.id, interaction.token, {
				...(ephemeral ? { flags: MSG_FLAG_EPHEMERAL } : {}),
			});
		},
		editReply: async (payload) => {
			await client.api.interactions.editReply(
				applicationId,
				interaction.token,
				filterPayload(payload, supportsComponents) as any,
			);
		},
		followUp: async (payload) => {
			await client.api.interactions.followUp(
				applicationId,
				interaction.token,
				filterPayload(payload, supportsComponents) as any,
			);
		},
		showModal: async (modal) => {
			await client.api.interactions.createModal(
				interaction.id,
				interaction.token,
				modal as any,
			);
		},
	};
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

async function handleHelp(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const started = Date.now();
	if (inv.source === 'slash') {
		await res.defer(false);
	}
	const pingMs = Math.max(1, Date.now() - started);
	const stats = context.db.getStats();
	const dbLabel = context.db.pgEnabled
		? 'PostgreSQL (Persistent)'
		: `${stats.db_engine.toUpperCase()} (Local)`;

	const payload = {
		embeds: [
			{
				title: '⚡ Kyoka Quest — Hub',
				color: 0x5865f2,
				fields: [
					{ name: '👑 Creator', value: '<@1505515188991033409>', inline: true },
					{ name: '🏓 Bot Ping', value: `${pingMs}ms`, inline: true },
					{ name: '🔐 Stored Tokens', value: `${stats.configured_accounts}`, inline: true },
				],
				footer: {
					text: `Database: ${dbLabel}`,
				},
			},
		],
	};

	if (inv.source === 'slash') {
		await res.editReply(payload);
	} else {
		await res.updateOrReply(payload);
	}
}

async function handlePing(
	_inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const started = Date.now();
	await res.defer(false);
	const latencyMs = Date.now() - started;
	const uptimeSecs = Math.max(
		0,
		Math.floor((Date.now() - context.runtime.bootedAt) / 1000),
	);
	const stats = context.db.getStats();
	const prefix = context.db.getPrefix();
	const rpcCfg = context.db.getRpcConfig();

	await res.editReply({
		embeds: [
			{
				title: '⚡ Kyoka Quest — Online 24/7',
				color: 0x57f287,
				fields: [
					{ name: 'REST Latency', value: `${latencyMs}ms`, inline: true },
					{
						name: 'Gateway',
						value: context.runtime.discordConnected ? 'Connected' : 'Reconnecting',
						inline: true,
					},
					{ name: 'Uptime', value: formatDuration(uptimeSecs), inline: true },
					{ name: 'Prefix', value: `\`${prefix}\``, inline: true },
					{ name: 'Database', value: stats.db_engine.toUpperCase(), inline: true },
					{ name: 'Scan Interval', value: `${context.db.getCheckIntervalMinutes()}m`, inline: true },
					{ name: 'RPC Presence', value: describeRpcConfig(rpcCfg), inline: false },
					{ name: 'Task Status', value: context.runtime.currentTask, inline: false },
				],
			},
		],
	});
}

async function handleStats(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const stats = context.db.getStats();
	const allHistory = context.db.getAllQuests(500);
	const page = Math.max(1, Number(inv.args.page) || 1);
	const totalPages = Math.max(1, Math.ceil(allHistory.length / PAGE_SIZE_QUESTS));
	const safePage = Math.min(page, totalPages);
	const slice = allHistory.slice(
		(safePage - 1) * PAGE_SIZE_QUESTS,
		safePage * PAGE_SIZE_QUESTS,
	);
	const recentLines = slice.length
		? slice
				.map(
					(q) =>
						`- **${q.quest_name}** (${q.app_name}) — \`${q.status.toUpperCase()}\``,
				)
				.join('\n')
		: '_No quests recorded yet._';

	const components = [
		{
			type: 1,
			components: [
				{
					type: 2,
					style: 2,
					label: '◀ Prev',
					custom_id: `${MENU_CUSTOM_ID_PREFIX}stats:${Math.max(1, safePage - 1)}`,
					disabled: safePage <= 1,
				},
				{
					type: 2,
					style: 2,
					label: `Next ▶ (${safePage}/${totalPages})`,
					custom_id: `${MENU_CUSTOM_ID_PREFIX}stats:${Math.min(totalPages, safePage + 1)}`,
					disabled: safePage >= totalPages,
				},
				{
					type: 2,
					style: 1,
					label: 'Help Menu',
					custom_id: `${HELP_TAB_PREFIX}overview`,
				},
			],
		},
	];

	await res.updateOrReply({
		embeds: [
			{
				title: '📊 Kyoka Quest — Persistent Stats & History',
				color: 0x5865f2,
				fields: [
					{ name: 'Completed Quests', value: String(stats.total_quests_completed), inline: true },
					{ name: 'Total Cycles', value: String(stats.total_cycles), inline: true },
					{ name: 'Saved Accounts', value: String(stats.configured_accounts), inline: true },
					{
						name: 'Auto-Claim / Excluded',
						value: `${context.db.getAutoClaim() ? 'ON' : 'OFF'} / ${context.db.getIncludeExcluded() ? 'ON' : 'OFF'}`,
						inline: true,
					},
					{ name: 'Interval', value: `${context.db.getCheckIntervalMinutes()}m`, inline: true },
					{ name: 'DB Engine', value: stats.db_engine.toUpperCase(), inline: true },
					{
						name: `Quest History (${allHistory.length} saved • Page ${safePage}/${totalPages})`,
						value: recentLines,
						inline: false,
					},
				],
			},
		],
		components,
	});
}

async function handleCountdown(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const active = context.runtime.activeQuests || [];
	if (active.length === 0) {
		await res.updateOrReply({
			embeds: [
				{
					title: '⏳ Kyoka Quest — Live Countdown',
					color: 0xfee75c,
					description:
						'No active quest countdowns running right now.\nUse `/run` to start quests or check `/stats` for completed history.',
				},
			],
			components: [
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 3,
							label: 'Run Quests',
							custom_id: `${MENU_CUSTOM_ID_PREFIX}run`,
						},
						{
							type: 2,
							style: 1,
							label: 'Scan Quests',
							custom_id: `${MENU_CUSTOM_ID_PREFIX}quests`,
						},
						{
							type: 2,
							style: 2,
							label: 'Help Menu',
							custom_id: `${HELP_TAB_PREFIX}overview`,
						},
					],
				},
			],
		});
		return;
	}

	const page = Math.max(1, Number(inv.args.page) || 1);
	const totalPages = Math.max(1, Math.ceil(active.length / PAGE_SIZE_QUESTS));
	const safePage = Math.min(page, totalPages);
	const startIdx = (safePage - 1) * PAGE_SIZE_QUESTS;
	const slice = active.slice(startIdx, startIdx + PAGE_SIZE_QUESTS);

	const lines = slice.map((q, i) => {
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
			`**${startIdx + i + 1}. ${q.name}** (${q.reward})\n` +
			`\`${bar}\` | \`${q.taskType}\` | **${eta}**`
		);
	});

	await res.updateOrReply({
		embeds: [
			{
				title: `⏳ Kyoka Quest — Live Countdowns (${active.length} total • Page ${safePage}/${totalPages})`,
				color: 0x57f287,
				description: lines.join('\n\n'),
				footer: { text: `Status: ${context.runtime.currentTask}` },
			},
		],
		components: [
			{
				type: 1,
				components: [
					{
						type: 2,
						style: 2,
						label: '◀ Prev',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown:${Math.max(1, safePage - 1)}`,
						disabled: safePage <= 1,
					},
					{
						type: 2,
						style: 1,
						label: '🔄 Refresh',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown:${safePage}`,
					},
					{
						type: 2,
						style: 2,
						label: 'Next ▶',
						custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown:${Math.min(totalPages, safePage + 1)}`,
						disabled: safePage >= totalPages,
					},
				],
			},
		],
	});
}

async function handleQuestInfo(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const query = String(inv.args.query || '').trim();
	if (!query) {
		await res.reply({
			ephemeral: true,
			content: `Provide a quest ID or name to search, e.g. \`/quest-info query:Minecraft\` or \`${context.db.getPrefix()}questinfo R.E.P.O.\``,
		});
		return;
	}

	const lower = query.toLowerCase();
	const catalogMatches = Object.entries(QUEST_DB)
		.filter(([id, v]) => id === query || v.name.toLowerCase().includes(lower))
		.slice(0, 8)
		.map(
			([id, v]) =>
				`• **${v.name}** (\`${id}\`) — Est: \`${formatDuration(v.duration)}\`${IGNORED_PROMO_QUEST_IDS.has(id) ? ' *(Excluded Promo)*' : ''}`,
		);

	const dbMatches = context.db
		.getAllQuests(500)
		.filter(
			(q) =>
				q.quest_id === query ||
				q.quest_name.toLowerCase().includes(lower) ||
				q.app_name.toLowerCase().includes(lower),
		)
		.slice(0, 8)
		.map(
			(q) =>
				`• **${q.quest_name}** (${q.app_name}, \`${q.quest_id}\`) — \`${q.status.toUpperCase()}\``,
		);

	await res.reply({
		embeds: [
			{
				title: `🔎 Quest Lookup: "${query}"`,
				color: 0x5865f2,
				fields: [
					{
						name: `Built-in QUEST_DB (${catalogMatches.length})`,
						value: catalogMatches.length ? catalogMatches.join('\n') : '_No catalog matches._',
					},
					{
						name: `Saved Database History (${dbMatches.length})`,
						value: dbMatches.length ? dbMatches.join('\n') : '_No DB history matches._',
					},
				],
			},
		],
	});
}

async function handleScript(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content:
				'🔒 **Private Owner Command:** The script is private and restricted to the bot owner.',
		});
		return;
	}
	const scriptContent = getAutoQuestScript();
	await res.reply({
		ephemeral: true,
		content:
			'**📜 Private Owner Auto-Quest Script**\n' +
			'1. Accept/enroll in any quest inside Discord.\n' +
			'2. Open **Discord Desktop** or Web -> `Ctrl+Shift+I` -> **Console**.\n' +
			'3. Paste `kyoka-auto-quest.js` attached below and press `Enter`.',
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
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const rawToken = String(inv.args.token || '').trim();
	await res.defer(true);

	if (!rawToken) {
		await res.editReply({
			ephemeral: true,
			content: 'Please provide a Discord User token.',
		});
		return;
	}

	try {
		const account = await context.detectAccount(rawToken);
		if (account.mode !== 'user') {
			await res.editReply({
				ephemeral: true,
				content:
					'That token is a **Bot** token. Discord Quests (`/quests/@me`) require a **User** account token — or use `/script` instead without sharing any token.',
			});
			return;
		}
		context.db.saveUserToken(inv.caller.id, rawToken, account.username, true);
		await res.editReply({
			ephemeral: true,
			content: `✅ Saved AES-256 encrypted user token for **@${account.username}** (\`${account.userId}\`). Use \`/quests\`, \`/run\`, \`/claim\`, or \`/remove-token\` anytime.`,
		});
	} catch (err: any) {
		await res.editReply({
			ephemeral: true,
			content: `Could not verify token: ${err?.message || String(err)}`,
		});
	}
}

async function handleRemoveToken(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const removed = context.db.removeUserToken(inv.caller.id);
	await res.reply({
		ephemeral: true,
		content: removed
			? '🗑️ Your saved user token has been deleted from Kyoka Quest.'
			: 'You did not have a saved user token stored.',
	});
}

function noUserTokenReplyText(prefix: string): string {
	return (
		'No Discord User token is configured for your account.\n' +
		`- Run \`/set-token\` (AES-256 encrypted & invisible) or ask the bot owner to set \`USER_TOKEN\`, then open \`/welcome\` or \`${prefix}quests\`!`
	);
}

function buildQuestSelectorRow(scan: QuestScanResult): any {
	const options: any[] = [
		{
			label: `🚀 Run ALL Available Quests (${scan.validQuests.length})`,
			value: 'run_all',
			description: 'Start all eligible quests concurrently (no limit)',
		},
		{
			label: '🌐 Run ALL Including Excluded Quests',
			value: 'run_all_excluded',
			description: 'Fetch excluded quests too and run everything eligible',
		},
		{
			label: `🎁 Claim All Completed Rewards (${scan.claimableQuests.length})`,
			value: 'claim_all',
			description: 'Redeem unclaimed rewards for completed quests',
		},
		...scan.validQuests.slice(0, 22).map((q) => ({
			label: `🎯 ${q.name}`.slice(0, 100),
			value: `quest:${q.questId}`,
			description: `${q.taskType} • ~${formatDuration(q.remainingSeconds)} • ${q.reward}`.slice(0, 100),
		})),
	];

	return {
		type: 1,
		components: [
			{
				type: 3, // StringSelect
				custom_id: QUEST_SELECT_ID,
				placeholder: 'Select a specific quest to run, or Run ALL...',
				options,
			},
		],
	};
}

async function handleWelcome(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	const gate = context.db.getStatusGate();
	const rpcCfg = context.db.getRpcConfig();

	await res.defer(tokenInfo?.source === 'saved' && inv.source === 'slash');

	let scan: QuestScanResult | null = null;
	let scanNote = '';
	if (tokenInfo) {
		try {
			scan = await context.scanQuests(
				tokenInfo.token,
				context.db,
				context.db.getIncludeExcluded(),
			);
		} catch (err: any) {
			scanNote = `Could not auto-scan quests: ${err?.message || String(err)}`;
		}
	}

	const components: any[] = [];
	if (scan) {
		components.push(buildQuestSelectorRow(scan));
	}
	components.push({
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
				label: scan ? `Run All (${scan.validQuests.length})` : 'Run All',
				custom_id: `${MENU_CUSTOM_ID_PREFIX}run`,
				disabled: !tokenInfo || (scan ? scan.validQuests.length === 0 : false),
			},
			{
				type: 2,
				style: 2,
				label: 'Live Countdown',
				custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown`,
			},
			{
				type: 2,
				style: 2,
				label: 'Help Hub',
				custom_id: `${HELP_TAB_PREFIX}overview`,
			},
			{
				type: 2,
				style: 2,
				label: 'Stats',
				custom_id: `${MENU_CUSTOM_ID_PREFIX}stats`,
			},
		],
	});

	const questSummary = scan
		? `**Account:** @${scan.username} | **Todo:** ${scan.validQuests.length} | **Claimable:** ${scan.claimableQuests.length} | **Completed:** ${scan.completedQuests.length}\n` +
			(scan.validQuests.length > 0
				? scan.validQuests
						.slice(0, 6)
						.map((q, i) => `${i + 1}. **${q.name}** (\`${q.taskType}\`, ~${formatDuration(q.remainingSeconds)}, **${q.reward}**)`)
						.join('\n')
				: '_No incomplete quests right now — check back later or try Run ALL Including Excluded!_')
		: scanNote ||
			`Save your token privately via \`/set-token\` (AES-256 encrypted, remembered across restarts) to unlock 1-click Quest Picking & Auto-Completion!`;

	await res.editReply({
		embeds: [
			{
				title: `👋 Welcome to Kyoka Quest, @${inv.caller.username}!`,
				color: 0x5865f2,
				description:
					`Your 24/7 Discord Quest & Rich Presence Launcher.\n` +
					`**Prefix:** \`${prefix}\` • **Slash:** \`/\` • **RPC:** ${describeRpcConfig(rpcCfg)}\n` +
					(gate.enabled
						? `🔓 **Bio/Status Gate:** Active (\`${gate.requiredText}\` in ${gate.matchScope})\n`
						: ''),
				fields: [
					{
						name: '🎯 Quest Selector & Live Queue',
						value: questSummary,
					},
					{
						name: '🧭 Quick Guide',
						value: [
							'• **Select Any Quest or Run All:** Use the dropdown menu below (or `/quests` / `/run`)',
							'• **Save Token Permanently:** `/set-token` stores your token encrypted so Kyoka Quest remembers it',
							'• **Explore All Features:** Click `Help Hub` below or run `/help`',
						].join('\n'),
					},
				],
				footer: {
					text: 'Pick a quest from the dropdown below or click any quick-action button!',
				},
			},
		],
		components,
	});
}

async function handleQuests(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	const useEphemeral = tokenInfo?.source === 'saved' && inv.source === 'slash';

	if (inv.source !== 'button') {
		await res.defer(useEphemeral);
	}

	if (!tokenInfo) {
		await res.editReply({
			ephemeral: true,
			content: noUserTokenReplyText(prefix),
		});
		return;
	}

	const includeExcluded =
		inv.args.include_excluded !== undefined
			? Boolean(inv.args.include_excluded)
			: context.db.getIncludeExcluded();

	try {
		const scan = await context.scanQuests(
			tokenInfo.token,
			context.db,
			includeExcluded,
		);

		const page = Math.max(1, Number(inv.args.page) || 1);
		const totalPages = Math.max(
			1,
			Math.ceil(scan.validQuests.length / PAGE_SIZE_QUESTS),
		);
		const safePage = Math.min(page, totalPages);
		const startIdx = (safePage - 1) * PAGE_SIZE_QUESTS;
		const slice = scan.validQuests.slice(startIdx, startIdx + PAGE_SIZE_QUESTS);

		const pendingText = slice.length
			? slice
					.map(
						(q, idx) =>
							`**${startIdx + idx + 1}. ${q.name}** (${q.applicationName})\n` +
							`ID: \`${q.questId}\` | Task: \`${q.taskType}\` | Est: \`${formatDuration(q.remainingSeconds)}\` | Reward: **${q.reward}**`,
					)
					.join('\n\n')
			: '_No pending/uncompleted quests found right now._';

		const payload: ReplyPayload = {
			embeds: [
				{
					title: `🎯 Quests for @${scan.username} (${scan.validQuests.length} available • Page ${safePage}/${totalPages})`,
					color: 0x5865f2,
					description: pendingText,
					footer: {
						text: `All Quests: ${scan.totalQuests} | Todo: ${scan.validQuests.length} | Completed: ${scan.completedQuests.length} | Claimable: ${scan.claimableQuests.length}`,
					},
				},
			],
			components: [
				buildQuestSelectorRow(scan),
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 2,
							label: '◀ Prev',
							custom_id: `${MENU_CUSTOM_ID_PREFIX}quests:${Math.max(1, safePage - 1)}:${includeExcluded ? 1 : 0}`,
							disabled: safePage <= 1,
						},
						{
							type: 2,
							style: 2,
							label: 'Next ▶',
							custom_id: `${MENU_CUSTOM_ID_PREFIX}quests:${Math.min(totalPages, safePage + 1)}:${includeExcluded ? 1 : 0}`,
							disabled: safePage >= totalPages,
						},
						{
							type: 2,
							style: 3,
							label: `Run All (${scan.validQuests.length})`,
							custom_id: `${MENU_CUSTOM_ID_PREFIX}run`,
							disabled: scan.validQuests.length === 0,
						},
						{
							type: 2,
							style: 1,
							label: `Claim (${scan.claimableQuests.length})`,
							custom_id: `${MENU_CUSTOM_ID_PREFIX}claim`,
							disabled: scan.claimableQuests.length === 0,
						},
					],
				},
			],
		};

		if (inv.source === 'button') {
			await res.updateOrReply(payload);
		} else {
			await res.editReply(payload);
		}
	} catch (err: any) {
		const errPayload = {
			content: `Failed to scan quests: ${err?.message || String(err)}`,
		};
		if (inv.source === 'button') await res.reply({ ...errPayload, ephemeral: true });
		else await res.editReply(errPayload);
	}
}

async function handleRun(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	const useEphemeral = tokenInfo?.source === 'saved' && inv.source === 'slash';

	await res.defer(useEphemeral);

	if (!tokenInfo) {
		await res.editReply({
			ephemeral: true,
			content: noUserTokenReplyText(prefix),
		});
		return;
	}

	const includeExcluded =
		inv.args.include_excluded !== undefined
			? Boolean(inv.args.include_excluded)
			: context.db.getIncludeExcluded();
	const questFilter = inv.args.quest ? String(inv.args.quest).trim() : undefined;

	try {
		const scan = await context.scanQuests(
			tokenInfo.token,
			context.db,
			includeExcluded,
		);
		if (context.isRunActive(scan.userId)) {
			await res.editReply({
				content: `A quest cycle is already running for **@${scan.username}**. Use \`/countdown\` (\`${prefix}countdown\`) to monitor progress.`,
			});
			return;
		}

		const targets = questFilter
			? scan.validQuests.filter(
					(q) =>
						q.questId === questFilter ||
						q.name.toLowerCase().includes(questFilter.toLowerCase()),
				)
			: scan.validQuests;

		if (targets.length === 0) {
			await res.editReply({
				content: `Scanned **@${scan.username}**: no matching incomplete quests to run (${scan.completedQuests.length} already completed).`,
			});
			return;
		}

		const preview = targets
			.slice(0, 12)
			.map(
				(q) =>
					`- **${q.name}** (\`${q.taskType}\`, ~${formatDuration(q.remainingSeconds)}, reward: ${q.reward})`,
			)
			.join('\n');
		const extraLine =
			targets.length > 12 ? `\n_+ ${targets.length - 12} more quest(s) queued (no limit!)_` : '';

		await res.editReply({
			embeds: [
				{
					title: `🚀 Started ${targets.length} Quest(s) for @${scan.username} (Unlimited Queue)`,
					color: 0x57f287,
					description: `${preview}${extraLine}\n\nUse \`/countdown\` anytime to watch live remaining timers.`,
				},
			],
			components: [
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 1,
							label: 'Watch Live Countdown',
							custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown`,
						},
					],
				},
			],
		});

		void context
			.executeQuests(tokenInfo.token, context.db, context.runtime, {
				includeExcluded,
				questIdFilter: questFilter,
			})
			.then(async (outcome) => {
				context.runtime.status = context.runtime.discordConnected
					? 'online'
					: 'idle';
				context.runtime.currentTask = `Online 24/7 • Prefix ${prefix}`;
				try {
					await res.followUp({
						ephemeral: useEphemeral,
						content: `✅ Finished quest run for **@${outcome.username}**: ${outcome.summary}`,
					});
				} catch {
					// Ignore expired 15m interaction token
				}
			})
			.catch((err) => {
				context.runtime.status = context.runtime.discordConnected
					? 'online'
					: 'error';
				context.runtime.lastError = err?.message || String(err);
			});
	} catch (err: any) {
		await res.editReply({
			content: `Could not start quest run: ${err?.message || String(err)}`,
		});
	}
}

async function handleClaim(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	await res.defer(tokenInfo?.source === 'saved' && inv.source === 'slash');

	if (!tokenInfo) {
		await res.editReply({
			ephemeral: true,
			content: noUserTokenReplyText(prefix),
		});
		return;
	}

	try {
		const outcome = await context.claimQuests(tokenInfo.token, context.db);
		await res.editReply({
			embeds: [
				{
					title: `🎁 Reward Claim Summary — @${outcome.username}`,
					color: outcome.claimedCount > 0 ? 0x57f287 : 0x5865f2,
					description: outcome.claimableCount
						? outcome.details.slice(0, 15).join('\n')
						: '_No completed unclaimed rewards found._',
					footer: {
						text: `Claimable: ${outcome.claimableCount} | Claimed: ${outcome.claimedCount} | Failed: ${outcome.failedCount}`,
					},
				},
			],
		});
	} catch (err: any) {
		await res.editReply({
			content: `Failed to claim rewards: ${err?.message || String(err)}`,
		});
	}
}

function buildRpcStudioPayload(
	cfg: RpcConfig,
	prefix: string,
	note?: string,
): ReplyPayload {
	const presetLines = Object.entries(RPC_PRESETS)
		.map(([k, v]) => `• \`${k}\` — **${v.label}** (${v.description})`)
		.join('\n');

	return {
		embeds: [
			{
				title: '🎮 Kyoka Quest — Rich Presence (RPC) Studio',
				color: cfg.enabled ? 0x57f287 : 0x5865f2,
				description:
					(note ? `${note}\n\n` : '') +
					`**Current RPC:** ${describeRpcConfig(cfg)}\n` +
					`**Quick CLI:** \`${prefix}rpc preset gta6_troll\` or \`${prefix}rpc spotify "Starboy" "The Weeknd"\``,
				fields: [
					{
						name: 'Available 1-Click Presets (from Discord-RPC, custom-status & gta6-rpc-troll)',
						value: presetLines,
					},
				],
				footer: {
					text: 'Tap any preset button below, open Custom RPC Wizard, or download Desktop IPC Script!',
				},
			},
		],
		components: [
			{
				type: 1,
				components: [
					{
						type: 3, // StringSelect for ALL RPC presets + Wizard + Off
						custom_id: RPC_SELECT_ID,
						placeholder: 'Select any Rich Presence preset (GTA6, Minecraft, Spotify, Twitch)...',
						options: [
							...Object.entries(RPC_PRESETS).map(([key, entry]) => ({
								label: entry.label,
								value: `preset:${key}`,
								description: entry.description.slice(0, 100),
								default: cfg.preset === key && cfg.enabled,
							})),
							{
								label: 'Custom RPC Wizard',
								value: 'wizard',
								description: 'Open custom form to set any Game, Spotify, Twitch, or Status',
							},
							{
								label: 'Turn Off RPC',
								value: 'off',
								description: 'Clear active Rich Presence cleanly',
							},
						],
					},
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 1, label: 'Minecraft', custom_id: `${RPC_BTN_PREFIX}preset:minecraft` },
					{ type: 2, style: 1, label: 'GTA6 Troll', custom_id: `${RPC_BTN_PREFIX}preset:gta6_troll` },
					{ type: 2, style: 3, label: 'Spotify', custom_id: `${RPC_BTN_PREFIX}preset:spotify` },
					{ type: 2, style: 2, label: 'Twitch', custom_id: `${RPC_BTN_PREFIX}preset:twitch` },
					{ type: 2, style: 2, label: 'Custom Wizard', custom_id: `${RPC_BTN_PREFIX}wizard` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: 'Dota 2', custom_id: `${RPC_BTN_PREFIX}preset:dota2` },
					{ type: 2, style: 2, label: 'Terraria', custom_id: `${RPC_BTN_PREFIX}preset:terraria` },
					{ type: 2, style: 2, label: 'Desktop IPC Script', custom_id: `${RPC_BTN_PREFIX}desktop` },
					{ type: 2, style: 4, label: 'Turn Off RPC', custom_id: `${RPC_BTN_PREFIX}off` },
					{ type: 2, style: 2, label: 'Help Menu', custom_id: `${HELP_TAB_PREFIX}rpc` },
				],
			},
		],
	};
}

async function handleRpc(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const callerIsAdmin = isBotAdmin(inv.caller.id, context);
	const requestedTarget =
		inv.args.target === 'bot' || inv.args.target === 'user'
			? (inv.args.target as 'bot' | 'user')
			: undefined;

	if (requestedTarget === 'bot' && !callerIsAdmin) {
		await res.reply({
			ephemeral: true,
			content:
				'👑 Only Bot Owner and Bot Admins can change the **Bot** status/RPC. Your `/rpc` updates **your own** linked Discord account!',
		});
		return;
	}

	const prefix = context.db.getPrefix();
	const effectiveTarget: 'bot' | 'user' = requestedTarget ?? 'user';
	const savedUserRpc = context.db.getUserRpcConfig(inv.caller.id);
	const current: RpcConfig =
		effectiveTarget === 'user'
			? savedUserRpc || {
					enabled: false,
					mode: 'off',
					status: 'online',
					target: 'user',
					name: 'Kyoka Quest',
				}
			: { ...context.db.getRpcConfig(), target: 'bot' };

	const hasAnyArg = Object.keys(inv.args).some((k) => {
		if (k === 'target') return false;
		const v = inv.args[k];
		return v !== undefined && v !== '' && v !== false;
	});

	// Guided UI when invoked cleanly with no arguments
	if (!hasAnyArg && inv.source !== 'modal') {
		await res.updateOrReply(buildRpcStudioPayload(current, prefix));
		return;
	}

	if (inv.args.action === 'wizard' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_RPC,
			title: 'Kyoka RPC Custom Presence Builder',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'mode',
							label: 'Mode (game, spotify, twitch, watching, custom)',
							style: 1,
							required: true,
							value: current.mode === 'off' ? 'game' : current.mode,
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'name',
							label: 'Title (Game Name / Song / Stream Title)',
							style: 1,
							required: true,
							value: current.name || 'Grand Theft Auto VI',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'details',
							label: 'Details (Line 1 under title)',
							style: 1,
							required: false,
							value: current.details || '',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'state',
							label: 'State (Line 2 / Custom status text)',
							style: 1,
							required: false,
							value: current.state || '',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'app_id_and_status',
							label: 'App ID & Status (e.g. 1402418491272986635 dnd)',
							style: 1,
							required: false,
							value: [current.applicationId || '', current.status || 'online']
								.filter(Boolean)
								.join(' '),
						},
					],
				},
			],
		});
		return;
	}

	if (inv.args.desktop_script === true || inv.args.action === 'desktop') {
		if (!isBotOwner(inv.caller.id, context)) {
			await res.reply({
				ephemeral: true,
				content: '🔒 Private Owner Command: Desktop RPC script is restricted to the bot owner.',
			});
			return;
		}
		const script = generateDesktopRpcScript(current);
		await res.reply({
			ephemeral: true,
			content:
				'💻 **Private Owner Desktop IPC RPC Script**\nRun on your PC with `npm i discord-rpc && node kyoka-desktop-rpc.js`:',
			files: [
				{
					name: 'kyoka-desktop-rpc.js',
					data: script,
					contentType: 'text/javascript',
				},
			],
		});
		return;
	}

	let next: RpcConfig = { ...current };

	if (inv.args.preset) {
		const presetCfg = buildPresetRpcConfig(String(inv.args.preset), {
			status: normalizeOnlineStatus(inv.args.status) || current.status,
			target:
				inv.args.target === 'user' || inv.args.target === 'bot'
					? inv.args.target
					: current.target,
		});
		if (!presetCfg) {
			await res.reply({
				ephemeral: true,
				content: `Unknown RPC preset \`${inv.args.preset}\`. Available: ${Object.keys(RPC_PRESETS).join(', ')}.`,
			});
			return;
		}
		next = presetCfg;
	} else {
		const reqMode = normalizeRpcMode(inv.args.mode);
		if (reqMode === 'off') {
			next.enabled = false;
			next.mode = 'off';
			next.preset = undefined;
		} else if (reqMode) {
			next.enabled = true;
			next.mode = reqMode;
			next.preset = undefined;
			next.startTimestamp = Date.now();
		} else if (inv.args.name || inv.args.details || inv.args.state || inv.args.app_id) {
			next.enabled = true;
			if (next.mode === 'off') next.mode = 'game';
			next.startTimestamp = next.startTimestamp || Date.now();
		}

		const reqStatus = normalizeOnlineStatus(inv.args.status);
		if (reqStatus) next.status = reqStatus;
		if (inv.args.target === 'user' || inv.args.target === 'bot') {
			next.target = inv.args.target;
		}
		if (inv.args.name !== undefined) next.name = String(inv.args.name).trim();
		if (inv.args.details !== undefined) {
			next.details = String(inv.args.details).trim() || undefined;
		}
		if (inv.args.state !== undefined) {
			next.state = String(inv.args.state).trim() || undefined;
		}
		if (inv.args.url !== undefined) next.url = String(inv.args.url).trim() || undefined;
		if (inv.args.app_id !== undefined) {
			next.applicationId = String(inv.args.app_id).trim() || undefined;
		}
		if (inv.args.large_image !== undefined) {
			const imgVal = String(inv.args.large_image).trim() || undefined;
			next.largeImageKey = imgVal;
			if (imgVal && /^https?:\/\//i.test(imgVal)) {
				next.largeImageUrl = imgVal;
			}
		}
		if (inv.args.image_url !== undefined) {
			const imgUrl = String(inv.args.image_url).trim() || undefined;
			next.largeImageUrl = imgUrl;
			if (imgUrl && !next.largeImageKey) next.largeImageKey = imgUrl;
		}
		if (inv.args.large_text !== undefined) {
			next.largeImageText = String(inv.args.large_text).trim() || undefined;
		}
		if (inv.args.small_image !== undefined) {
			next.smallImageKey = String(inv.args.small_image).trim() || undefined;
		}
		if (inv.args.small_text !== undefined) {
			next.smallImageText = String(inv.args.small_text).trim() || undefined;
		}
		if (inv.args.button1_label && inv.args.button1_url) {
			next.buttons = [
				{
					label: String(inv.args.button1_label).trim(),
					url: String(inv.args.button1_url).trim(),
				},
			];
		}
	}

	next.target = effectiveTarget;
	if (effectiveTarget === 'user') {
		const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
		if (!tokenInfo) {
			await res.reply({
				ephemeral: true,
				content: `🔗 Link your Discord User token first using \`/link\` (or DM me \`${prefix}link <token>\`) so I can display Rich Presence on **your** Discord profile!`,
			});
			return;
		}
		context.db.setUserRpcConfig(inv.caller.id, next);
	} else {
		context.db.setRpcConfig(next);
		context.runtime.rpcConfig = next;
	}

	try {
		await context.applyRpc(next, inv.caller.id);
	} catch (err: any) {
		await res.reply({
			ephemeral: true,
			content: `Saved RPC config in DB, but failed to push live presence: ${err?.message || String(err)}`,
		});
		return;
	}

	await res.updateOrReply(
		buildRpcStudioPayload(
			next,
			prefix,
			effectiveTarget === 'user'
				? `✅ Live Rich Presence updated on **your Discord profile** (<@${inv.caller.id}>)!`
				: '✅ Live Rich Presence updated on **the Bot profile**!',
		),
	);
}

const VC_BTN_PREFIX = 'kyoka_vc:';

function buildVcStudioPayload(
	cfg: VcConfig,
	prefix: string,
	banner?: string,
): ReplyPayload {
	const statusText = cfg.enabled && cfg.channelId
		? (cfg.stream ? '🔴 Live Streaming in Voice Channel' : '🔊 Connected to Voice Channel')
		: '⚫ Disconnected from Voice Channel';

	return {
		...(banner ? { content: banner } : {}),
		embeds: [
			{
				title: '🎙️ Kyoka Voice & Live Stream Studio',
				color: cfg.enabled ? (cfg.stream ? 0x9b59b6 : 0x57f287) : 0x95a5a6,
				description: `${statusText}\n${describeVcConfig(cfg)}`,
				fields: [
					{ name: '🏠 Server ID', value: cfg.guildId ? `\`${cfg.guildId}\`` : '—', inline: true },
					{ name: '🔊 Channel', value: cfg.channelId ? `<#${cfg.channelId}>` : '—', inline: true },
					{ name: '🔴 Live Stream', value: cfg.stream ? 'ON (`op: 18`)' : 'OFF', inline: true },
					{ name: '🔇 Self Mute', value: cfg.selfMute ? 'Muted' : 'Unmuted', inline: true },
					{ name: '🎧 Self Deafen', value: cfg.selfDeaf ? 'Deafened' : 'Undeafened', inline: true },
					{ name: '📷 Camera', value: cfg.selfVideo ? 'ON' : 'OFF', inline: true },
				],
				footer: {
					text: `Use /vc or ${prefix}vc <channel_id> [stream] | Auto-restores 24/7 across restarts`,
				},
			},
		],
		components: [
			{
				type: 1,
				components: [
					{
						type: 2,
						style: cfg.stream ? 4 : 3,
						label: cfg.stream ? 'Stop Stream' : 'Go Live (Stream)',
						custom_id: `${VC_BTN_PREFIX}stream`,
					},
					{
						type: 2,
						style: cfg.selfMute ? 1 : 2,
						label: cfg.selfMute ? 'Unmute' : 'Mute',
						custom_id: `${VC_BTN_PREFIX}mute`,
					},
					{
						type: 2,
						style: cfg.selfDeaf ? 1 : 2,
						label: cfg.selfDeaf ? 'Undeafen' : 'Deafen',
						custom_id: `${VC_BTN_PREFIX}deaf`,
					},
					{
						type: 2,
						style: 4,
						label: 'Leave VC',
						custom_id: `${VC_BTN_PREFIX}leave`,
					},
				],
			},
		],
	};
}

async function handleVc(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	if (!tokenInfo) {
		await res.reply({
			ephemeral: true,
			content: `🔗 Link your Discord User token first using \`/link\` (or DM me \`${prefix}link <token>\`) so your account can join & stream in Voice Channels!`,
		});
		return;
	}

	const current = context.db.getUserVcConfig(inv.caller.id) || defaultVcConfig();
	const action = String(inv.args.action || '').trim().toLowerCase();

	if (action === 'status' && !inv.args.channel_id && !inv.args.guild_id) {
		await res.updateOrReply(buildVcStudioPayload(current, prefix));
		return;
	}

	const next: VcConfig = {
		...current,
		updatedAt: new Date().toISOString(),
	};

	if (action === 'leave') {
		next.enabled = false;
		next.stream = false;
	} else if (action === 'stream') {
		if (!next.enabled || !next.guildId || !next.channelId) {
			await res.reply({
				ephemeral: true,
				content: `Join a Voice Channel first using \`/vc channel_id:<id> stream:true\` or \`${prefix}vc <channel_id> stream\`.`,
			});
			return;
		}
		next.stream = inv.args.stream !== undefined ? Boolean(inv.args.stream) : !next.stream;
	} else if (action === 'mute' || action === 'deaf' || action === 'video') {
		if (!next.enabled || !next.guildId || !next.channelId) {
			await res.reply({
				ephemeral: true,
				content: `Join a Voice Channel first using \`/vc channel_id:<id>\` or \`${prefix}vc <channel_id>\`.`,
			});
			return;
		}
		if (action === 'mute') next.selfMute = !next.selfMute;
		if (action === 'deaf') next.selfDeaf = !next.selfDeaf;
		if (action === 'video') next.selfVideo = !next.selfVideo;
	} else {
		const guildId = extractDiscordId(inv.args.guild_id) || inv.guildId || next.guildId;
		const channelId = extractDiscordId(inv.args.channel_id) || next.channelId;
		if (!guildId || !channelId) {
			await res.updateOrReply(
				buildVcStudioPayload(
					current,
					prefix,
					`ℹ️ Usage: \`/vc channel_id:<voice_channel_id> stream:true\` or \`${prefix}vc <channel_id> stream\``,
				),
			);
			return;
		}
		next.enabled = true;
		next.guildId = guildId;
		next.channelId = channelId;
		if (inv.args.stream !== undefined) next.stream = Boolean(inv.args.stream);
		if (inv.args.mute !== undefined) next.selfMute = Boolean(inv.args.mute);
		if (inv.args.deaf !== undefined) next.selfDeaf = Boolean(inv.args.deaf);
		if (inv.args.video !== undefined) next.selfVideo = Boolean(inv.args.video);
	}

	context.db.setUserVcConfig(inv.caller.id, next);
	if (context.applyVc) {
		try {
			await context.applyVc(next, inv.caller.id);
		} catch (err: any) {
			await res.reply({
				ephemeral: true,
				content: `Saved VC config, but failed to update voice state: ${err?.message || String(err)}`,
			});
			return;
		}
	}

	const banner = next.enabled
		? next.stream
			? `🔴 **<@${inv.caller.id}>** is now **Live Streaming** in <#${next.channelId}>!`
			: `🔊 **<@${inv.caller.id}>** joined <#${next.channelId}>!`
		: `🚪 **<@${inv.caller.id}>** disconnected from Voice Channel.`;

	await res.updateOrReply(buildVcStudioPayload(next, prefix, banner));
}

async function handleOwner(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Access denied: this command is restricted to Kyoka Quest owners.',
		});
		return;
	}

	const action = String(inv.args.action || 'status').trim().toLowerCase();
	const value = String(inv.args.value || '').trim();
	const extra = String(inv.args.extra || '').trim();
	const prefix = context.db.getPrefix();

	switch (action) {
		case 'status': {
			const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
			const owners = getAllOwnerIds(context);
			const blacklisted = context.db.getBlacklistedQuests();
			const banned = context.db.getBannedUsers();
			const stats = context.db.getStats();
			await res.reply({
				ephemeral: inv.source === 'slash',
				embeds: [
					{
						title: '👑 Kyoka Quest — Owner Control Diagnostics',
						color: 0xf1c40f,
						fields: [
							{ name: 'Node / RAM', value: `${process.version} / ${memMb} MB`, inline: true },
							{ name: 'Prefix / Interval', value: `\`${prefix}\` / ${context.db.getCheckIntervalMinutes()}m`, inline: true },
							{ name: 'AutoClaim / Excluded', value: `${context.db.getAutoClaim() ? 'ON' : 'OFF'} / ${context.db.getIncludeExcluded() ? 'ON' : 'OFF'}`, inline: true },
							{ name: 'Saved Tokens', value: String(stats.configured_accounts), inline: true },
							{ name: 'Skipped Quests', value: String(blacklisted.length), inline: true },
							{ name: 'Banned Users', value: String(banned.length), inline: true },
							{ name: 'Owners', value: owners.length ? owners.map((id) => `\`${id}\``).join(', ') : '_Auto_', inline: false },
							{ name: 'Active RPC', value: describeRpcConfig(context.db.getRpcConfig()), inline: false },
						],
					},
				],
			});
			return;
		}
		case 'prefix': {
			if (!value) {
				await res.reply({ ephemeral: true, content: `Current prefix is \`${prefix}\`. Pass \`value=<new_prefix>\` to change.` });
				return;
			}
			context.db.setPrefix(value);
			context.runtime.prefix = value;
			await res.reply({ content: `✅ Updated prefix to \`${value}\` (persisted in SQLite).` });
			return;
		}
		case 'interval': {
			const mins = parseInt(value, 10);
			if (!value || !Number.isFinite(mins) || mins < 0) {
				await res.reply({ ephemeral: true, content: `Pass minutes >= 1 (or 0 to pause auto-cycles). Current: ${context.db.getCheckIntervalMinutes()}m.` });
				return;
			}
			context.db.setCheckIntervalMinutes(mins);
			await res.reply({
				content:
					mins === 0
						? '⏸️ Background auto-quest cycles paused (`interval=0`). Manual `/run` remains active.'
						: `✅ Auto-quest check interval set to **${mins} minute(s)**.`,
			});
			return;
		}
		case 'autoclaim': {
			const enable = ['on', 'true', '1', 'yes', 'enable'].includes(value.toLowerCase());
			context.db.setAutoClaim(enable);
			await res.reply({ content: `✅ Auto-Claim completed rewards is now **${enable ? 'ENABLED' : 'DISABLED'}**.` });
			return;
		}
		case 'excluded': {
			const enable = ['on', 'true', '1', 'yes', 'enable'].includes(value.toLowerCase());
			context.db.setIncludeExcluded(enable);
			await res.reply({ content: `✅ Include Excluded Quests is now **${enable ? 'ENABLED (unlimited)' : 'DISABLED'}**.` });
			return;
		}
		case 'accounts': {
			const list = context.db.listUserConfigs();
			const lines = list.length
				? list.map(
						(u, i) =>
							`${i + 1}. **@${u.discord_username || 'unknown'}** (\`${u.discord_user_id}\`) • AutoRun: ${u.auto_run ? 'Yes' : 'No'}`,
					)
				: ['_No user tokens saved via /set-token._'];
			await res.reply({
				ephemeral: true,
				embeds: [
					{
						title: `👑 Saved User Accounts (${list.length})`,
						color: 0x5865f2,
						description: lines.join('\n'),
					},
				],
			});
			return;
		}
		case 'revoke': {
			const uid = extractDiscordId(value);
			if (!uid) {
				await res.reply({ ephemeral: true, content: 'Pass Discord user ID or @mention to revoke.' });
				return;
			}
			const ok = context.db.removeUserToken(uid);
			await res.reply({
				ephemeral: true,
				content: ok ? `🗑️ Revoked saved token for <@${uid}> (\`${uid}\`).` : `No saved token found for \`${uid}\`.`,
			});
			return;
		}
		case 'skip': {
			if (!value) {
				await res.reply({ ephemeral: true, content: `Skipped IDs: ${context.db.getBlacklistedQuests().join(', ') || 'None'}` });
				return;
			}
			const added = context.db.addBlacklistedQuest(value);
			await res.reply({ content: added ? `🚫 Added quest \`${value}\` to skip list.` : `Quest \`${value}\` is already skipped.` });
			return;
		}
		case 'unskip': {
			const removed = value ? context.db.removeBlacklistedQuest(value) : false;
			await res.reply({ content: removed ? `✅ Removed quest \`${value}\` from skip list.` : `Quest \`${value}\` was not in skip list.` });
			return;
		}
		case 'ban': {
			const uid = extractDiscordId(value);
			if (!uid) {
				await res.reply({ ephemeral: true, content: `Banned IDs: ${context.db.getBannedUsers().join(', ') || 'None'}` });
				return;
			}
			if (isBotOwner(uid, context)) {
				await res.reply({ ephemeral: true, content: 'Cannot ban a bot owner.' });
				return;
			}
			const added = context.db.banUser(uid);
			await res.reply({ content: added ? `🔨 Banned <@${uid}> (\`${uid}\`) from Kyoka Quest commands.` : `User \`${uid}\` is already banned.` });
			return;
		}
		case 'unban': {
			const uid = extractDiscordId(value);
			const removed = uid ? context.db.unbanUser(uid) : false;
			await res.reply({ content: removed ? `✅ Unbanned <@${uid}> (\`${uid}\`).` : `User \`${uid || value}\` was not banned.` });
			return;
		}
		case 'botadmin': {
			const sub = value.toLowerCase();
			const targetId = extractDiscordId(extra || (sub !== 'add' && sub !== 'remove' && sub !== 'list' ? value : ''));
			if (sub === 'add' && targetId) {
				context.db.addAdmin(targetId);
				await res.reply({ content: `🛡️ Added Bot Admin <@${targetId}> (\`${targetId}\`) — can manage Bot status & RPC!` });
				return;
			}
			if (sub === 'remove' && targetId) {
				context.db.removeAdmin(targetId);
				await res.reply({ content: `Removed Bot Admin <@${targetId}> (\`${targetId}\`).` });
				return;
			}
			await res.reply({
				ephemeral: inv.source === 'slash',
				content: `🛡️ Bot Admins: ${context.db.getAdmins().map((id) => `<@${id}> (\`${id}\`)`).join(', ') || 'None'}. Use \`${prefix}botadmin add @user\` or \`${prefix}botadmin remove @user\`.`,
			});
			return;
		}
		case 'gate': {
			const enable = ['on', 'true', '1', 'yes', 'enable'].includes(value.toLowerCase());
			const cur = context.db.getStatusGate();
			const nextText = extra || cur.requiredText;
			if (enable && !nextText.trim()) {
				await res.reply({
					ephemeral: true,
					content: `Set required text first! E.g. \`/owner action:gatetext value:.gg/kyoka\` or \`${prefix}owner gatetext .gg/kyoka\`.`,
				});
				return;
			}
			context.db.setStatusGate({
				...cur,
				enabled: enable,
				requiredText: nextText,
			});
			await res.reply({
				content: enable
					? `🔒 Bio/Status Gate **ENABLED**! Users must include \`${nextText}\` in their ${cur.matchScope} to use bot commands.`
					: '🔓 Bio/Status Gate **DISABLED**! Anyone (non-banned) can use bot commands.',
			});
			return;
		}
		case 'gatetext': {
			if (!value) {
				const cur = context.db.getStatusGate();
				await res.reply({
					ephemeral: true,
					content: `Current required text: \`${cur.requiredText || 'Not set'}\` (Enabled: ${cur.enabled ? 'YES' : 'NO'}, Scope: ${cur.matchScope}).`,
				});
				return;
			}
			const cur = context.db.getStatusGate();
			context.db.setStatusGate({
				...cur,
				enabled: true,
				requiredText: value,
			});
			await res.reply({
				content: `🔒 Updated Bio/Status Gate required text to \`${value}\` and **ENABLED** the gate.`,
			});
			return;
		}
		case 'gatescope': {
			const scope = value.toLowerCase();
			if (!['both', 'status', 'bio'].includes(scope)) {
				await res.reply({ ephemeral: true, content: 'Scope must be `both`, `status`, or `bio`.' });
				return;
			}
			const cur = context.db.getStatusGate();
			context.db.setStatusGate({
				...cur,
				matchScope: scope as GateMatchScope,
			});
			await res.reply({ content: `✅ Updated Bio/Status Gate scope to **${scope.toUpperCase()}**.` });
			return;
		}
		case 'checkuser': {
			const targetId = value || inv.caller.id;
			const gate = context.db.getStatusGate();
			if (!context.statusBioStore) {
				await res.reply({ ephemeral: true, content: 'Status/Bio store unavailable.' });
				return;
			}
			const check = await context.statusBioStore.checkEligibility(targetId, gate, {
				isOwnerOrAdmin: false,
				botToken: context.getBotToken?.(),
				userToken: context.getEnvUserToken(),
				forceRefreshBio: true,
			});
			await res.reply({
				ephemeral: true,
				embeds: [
					{
						title: `🔍 User Status & Bio Check (${targetId})`,
						color: check.allowed ? 0x57f287 : 0xed4245,
						fields: [
							{ name: 'Result', value: check.allowed ? 'ALLOWED' : 'BLOCKED', inline: true },
							{ name: 'Gate Enabled', value: gate.enabled ? `Yes (\`${gate.requiredText}\`)` : 'No', inline: true },
							{ name: 'Detected Status', value: check.customStatus || '_None cached_', inline: false },
							{ name: 'Detected Bio', value: check.bio || '_None / unavailable_', inline: false },
							{ name: 'Reason', value: check.reason, inline: false },
						],
					},
				],
			});
			return;
		}
		case 'coowner': {
			const sub = value.toLowerCase();
			const targetId = extractDiscordId(extra);
			if ((sub === 'add' || sub === 'remove') && targetId) {
				if (sub === 'add') {
					context.db.addExtraOwner(targetId);
					await res.reply({ ephemeral: true, content: `👑 Added co-owner <@${targetId}> (\`${targetId}\`).` });
				} else {
					context.db.removeExtraOwner(targetId);
					await res.reply({ ephemeral: true, content: `Removed co-owner <@${targetId}> (\`${targetId}\`).` });
				}
				return;
			}
			await res.reply({
				ephemeral: true,
				content: `Current DB co-owners: ${context.db.getExtraOwners().join(', ') || 'None'}. Use \`value:add extra:<user_id>\`.`,
			});
			return;
		}
		case 'runall': {
			await res.defer(false);
			if (!context.runAllAccounts) {
				await res.editReply({ content: 'All-accounts sweep runner is unavailable in this context.' });
				return;
			}
			const result = await context.runAllAccounts();
			await res.editReply({
				content: `🚀 Owner all-account sweep complete: ${result.summary}`,
			});
			return;
		}
		case 'sync': {
			await res.defer(true);
			if (!context.syncCommands) {
				await res.editReply({ content: 'Slash sync unavailable in current mode (Bot mode required).' });
				return;
			}
			const names = await context.syncCommands();
			await res.editReply({ content: `✅ Synced ${names.length} slash commands: ${names.join(', ')}` });
			return;
		}
		case 'reconnect': {
			await res.reply({ ephemeral: true, content: '🔄 Scheduling Discord Gateway reconnect & RPC refresh...' });
			if (context.requestReconnect) {
				void context.requestReconnect();
			}
			return;
		}
		case 'dbclear': {
			context.db.clearQuestHistory();
			await res.reply({ ephemeral: true, content: '🧹 Cleared quest & cycle logs in database (saved tokens & settings preserved).' });
			return;
		}
		case 'backup': {
			const json = context.db.exportBackupSnapshotJson();
			await res.reply({
				ephemeral: true,
				content: '💾 **Encrypted Database Backup Snapshot** (tokens remain AES-256-GCM encrypted):',
				files: [
					{
						name: 'kyoka-quest-backup.json',
						data: json,
						contentType: 'application/json',
					},
				],
			});
			return;
		}
		case 'say': {
			if (!value) {
				await res.reply({ ephemeral: true, content: 'Provide message text in `value`.' });
				return;
			}
			await res.reply({ content: value });
			return;
		}
		default:
			await res.reply({
				ephemeral: true,
				content: `Unknown owner action \`${action}\`. Run \`${prefix}owner status\` or \`/owner action:status\`.`,
			});
	}
}

export async function dispatchCommand(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (context.db.isUserBanned(inv.caller.id) && !isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: 'You are restricted from using Kyoka Quest commands.',
		});
		return;
	}

	const name = inv.commandName.toLowerCase();
	const gateExempt =
		name === 'welcome' ||
		name === 'help' ||
		name === 'ping' ||
		name === 'owner' ||
		name === 'rpc' ||
		name === 'vc';
	if (!gateExempt && context.statusBioStore) {
		const gate = context.db.getStatusGate();
		if (gate.enabled && gate.requiredText.trim()) {
			const elig = await context.statusBioStore.checkEligibility(inv.caller.id, gate, {
				isOwnerOrAdmin: isBotAdmin(inv.caller.id, context),
				botToken: context.getBotToken?.(),
				userToken: context.getEnvUserToken(),
			});
			if (!elig.allowed) {
				await res.reply({
					ephemeral: true,
					content: `🔒 **Access Locked:** ${elig.reason}\nOnce added to your Discord status or bio, run this command again!`,
				});
				return;
			}
		}
	}

	switch (name) {
		case 'welcome':
			await handleWelcome(inv, res, context);
			return;
		case 'help':
			await handleHelp(inv, res, context);
			return;
		case 'ping':
			await handlePing(inv, res, context);
			return;
		case 'stats':
			await handleStats(inv, res, context);
			return;
		case 'countdown':
			await handleCountdown(inv, res, context);
			return;
		case 'quest-info':
		case 'questinfo':
			await handleQuestInfo(inv, res, context);
			return;
		case 'script':
			await handleScript(inv, res, context);
			return;
		case 'set-token':
		case 'settoken':
		case 'link':
			await handleSetToken(inv, res, context);
			return;
		case 'remove-token':
		case 'removetoken':
		case 'unlink':
			await handleRemoveToken(inv, res, context);
			return;
		case 'status': {
			const val = String(inv.args.value || '').trim();
			const nextArgs: Record<string, any> = { target: 'bot' };
			if (normalizeOnlineStatus(val)) {
				nextArgs.status = val;
				if (!context.db.getRpcConfig().enabled) {
					nextArgs.mode = 'custom';
				}
			} else if (val) {
				nextArgs.mode = 'custom';
				nextArgs.state = val;
			}
			await handleRpc({ ...inv, commandName: 'rpc', args: nextArgs }, res, context);
			return;
		}
		case 'quests':
			await handleQuests(inv, res, context);
			return;
		case 'run':
			await handleRun(inv, res, context);
			return;
		case 'claim':
			await handleClaim(inv, res, context);
			return;
		case 'rpc':
			await handleRpc(inv, res, context);
			return;
		case 'vc':
			await handleVc(inv, res, context);
			return;
		case 'owner':
			await handleOwner(inv, res, context);
			return;
		case 'profile': {
			const targetId = extractDiscordId(inv.args.target) || inv.caller.id;
			const role = isBotOwner(targetId, context)
				? '👑 Bot Owner'
				: isBotAdmin(targetId, context)
					? '🛡️ Bot Admin'
					: '👤 Member';
			const saved = context.db.getUserToken(targetId);
			const gate = context.db.getStatusGate();
			const gateCheck = context.statusBioStore
				? await context.statusBioStore.checkEligibility(targetId, gate, {
						isOwnerOrAdmin: isBotAdmin(targetId, context),
						botToken: context.getBotToken?.(),
						userToken: context.getEnvUserToken(),
					})
				: null;
			await res.reply({
				embeds: [
					{
						title: `👤 Kyoka Profile — ${targetId}`,
						color: 0x5865f2,
						fields: [
							{ name: 'Bot Role', value: role, inline: true },
							{ name: 'Linked Token', value: saved ? `✅ Linked (@${saved.username || 'user'})` : '❌ Not linked', inline: true },
							{
								name: 'Bio/Status Gate',
								value: gate.enabled
									? gateCheck?.allowed
										? '🔓 Unlocked'
										: `🔒 Locked (needs \`${gate.requiredText}\`)`
									: 'Disabled (Open)',
								inline: true,
							},
						],
					},
				],
			});
			return;
		}
		case 'leaderboard':
		case 'top': {
			const stats = context.db.getStats();
			const allQ = context.db.getAllQuests(500);
			const completed = allQ.filter((q) => q.status === 'completed').slice(0, 10);
			await res.reply({
				embeds: [
					{
						title: '🏆 Kyoka Quest — Top Completed Quests & Totals',
						color: 0xf1c40f,
						description:
							`**All-Time Completed:** ${stats.total_quests_completed} • **Total Cycles:** ${stats.total_cycles} • **Linked Accounts:** ${stats.configured_accounts}\n\n` +
							(completed.length
								? completed
										.map((q, i) => `**${i + 1}.** ${q.quest_name} (${q.app_name}) — \`${q.completed_at || q.updated_at}\``)
										.join('\n')
								: '_No completed quests recorded yet._'),
					},
				],
			});
			return;
		}
		default:
			await res.reply({
				ephemeral: true,
				content: `Unknown command \`${name}\`. Try \`/help\` or \`${context.db.getPrefix()}help\`.`,
			});
	}
}

function getModalFields(interaction: any): Record<string, string> {
	const map: Record<string, string> = {};
	const rows = interaction?.data?.components;
	if (!Array.isArray(rows)) return map;
	for (const row of rows) {
		const comps = row?.components;
		if (!Array.isArray(comps)) continue;
		for (const item of comps) {
			if (item?.custom_id) {
				map[String(item.custom_id)] = String(item.value || '');
			}
		}
	}
	return map;
}

/**
 * Route Discord Slash Commands, Help/Menu/RPC Buttons, Pagination, and Modal Submits.
 */
export async function handleInteraction(
	client: Pick<Client, 'api'>,
	interaction: any,
	context: CommandRuntimeContext,
): Promise<void> {
	const user = interaction?.member?.user || interaction?.user;
	const caller = {
		id: String(user?.id || ''),
		username: String(user?.username || 'unknown'),
		permissions: interaction?.member?.permissions
			? String(interaction.member.permissions)
			: null,
	};
	const channelId = String(interaction?.channel_id || '');
	const guildId = interaction?.guild_id ? String(interaction.guild_id) : null;
	const inDm = !guildId;
	const supportsComponents = context.accountMode === 'bot';

	let source: CommandInvocation['source'] = 'slash';
	let commandName = '';
	const args: Record<string, any> = {};

	if (interaction?.type === INTERACTION_TYPE_APP_COMMAND) {
		source = 'slash';
		commandName = String(interaction?.data?.name || '');
		const opts = interaction?.data?.options;
		if (Array.isArray(opts)) {
			for (const o of opts) {
				if (o?.name) args[String(o.name)] = o.value;
			}
		}
		// Keep explicit option helper check compatibility
		if (args.command === undefined) {
			const c = getOptionValue<string>(interaction, 'command');
			if (c !== undefined) args.command = c;
		}
	} else if (interaction?.type === INTERACTION_TYPE_MESSAGE_COMPONENT) {
		source = 'button';
		const cid = String(interaction?.data?.custom_id || '');
		if (cid === HELP_SELECT_ID) {
			commandName = 'help';
			const selected = interaction?.data?.values?.[0];
			args.tab = selected ? String(selected) : 'overview';
		} else if (cid === QUEST_SELECT_ID) {
			const choice = String(interaction?.data?.values?.[0] || 'run_all');
			if (choice === 'claim_all') {
				commandName = 'claim';
			} else if (choice === 'run_all_excluded') {
				commandName = 'run';
				args.include_excluded = true;
			} else if (choice === 'run_all') {
				commandName = 'run';
			} else if (choice.startsWith('quest:')) {
				commandName = 'run';
				args.quest = choice.slice('quest:'.length);
			} else {
				commandName = 'run';
			}
		} else if (cid === RPC_SELECT_ID) {
			commandName = 'rpc';
			const choice = String(interaction?.data?.values?.[0] || '');
			if (choice.startsWith('preset:')) {
				args.preset = choice.slice('preset:'.length);
			} else if (choice === 'off') {
				args.mode = 'off';
			} else if (choice === 'wizard') {
				args.action = 'wizard';
			}
		} else if (cid.startsWith(HELP_TAB_PREFIX)) {
			commandName = 'help';
			args.tab = cid.slice(HELP_TAB_PREFIX.length);
		} else if (cid.startsWith(RPC_BTN_PREFIX)) {
			commandName = 'rpc';
			const rest = cid.slice(RPC_BTN_PREFIX.length);
			if (rest.startsWith('preset:')) {
				args.preset = rest.slice('preset:'.length);
			} else if (rest === 'off') {
				args.mode = 'off';
			} else if (rest === 'wizard' || rest === 'desktop') {
				args.action = rest;
			}
		} else if (cid.startsWith(VC_BTN_PREFIX)) {
			commandName = 'vc';
			args.action = cid.slice(VC_BTN_PREFIX.length);
		} else if (cid.startsWith(MENU_CUSTOM_ID_PREFIX)) {
			const parts = cid.slice(MENU_CUSTOM_ID_PREFIX.length).split(':');
			commandName = parts[0] || 'help';
			if (parts[1]) args.page = Number(parts[1]) || 1;
			if (parts[2] !== undefined) args.include_excluded = parts[2] === '1';
		} else {
			return;
		}
	} else if (interaction?.type === INTERACTION_TYPE_MODAL_SUBMIT) {
		source = 'modal';
		if (interaction?.data?.custom_id !== MODAL_ID_RPC) return;
		commandName = 'rpc';
		const fields = getModalFields(interaction);
		args.mode = fields.mode || 'game';
		args.name = fields.name || 'Kyoka Quest';
		args.details = fields.details || '';
		args.state = fields.state || '';
		const extraTokens = (fields.app_id_and_status || '').trim().split(/\s+/).filter(Boolean);
		for (const tok of extraTokens) {
			if (/^\d{15,22}$/.test(tok)) args.app_id = tok;
			else if (normalizeOnlineStatus(tok)) args.status = tok;
		}
	} else {
		return;
	}

	const isUpdateCapable =
		source === 'button' &&
		commandName !== 'script' &&
		commandName !== 'quests' &&
		commandName !== 'run' &&
		commandName !== 'claim' &&
		commandName !== 'ping' &&
		args.action !== 'desktop' &&
		args.action !== 'wizard';

	// Note: quests pagination button ALSO supports clean in-place edit via defer/edit or updateMessage
	const responder = makeInteractionResponder(
		client,
		interaction,
		context.applicationId,
		supportsComponents,
		isUpdateCapable || (source === 'button' && commandName === 'quests'),
	);

	try {
		await dispatchCommand(
			{
				source,
				commandName,
				caller,
				channelId,
				guildId,
				inDm,
				supportsComponents,
				args,
			},
			responder,
			context,
		);
	} catch (err: any) {
		console.error(
			`[Kyoka Quest] Command ${commandName} error:`,
			err?.message || err,
		);
		try {
			await responder.reply({
				ephemeral: true,
				content: `Command error: ${err?.message || 'Unexpected error'}`,
			});
		} catch {
			try {
				await responder.editReply({
					content: `Command error: ${err?.message || 'Unexpected error'}`,
				});
			} catch {
				// Ignore
			}
		}
	}
}
