import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord-api-types/v10';
import type { Client } from '@discordjs/core';
import type { GateMatchScope, UserStatusBioStore } from './bioGate';
import type { KeepOnlineConfig, KyokaDatabase, TicketRecord } from './database';
import { buttonEmoji, inlineEmoji } from './emojis';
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
	VC_SELECT_ID,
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
	fetchDetectableGames,
	runGameBadgeBatch,
	setDiscordHypeSquadHouse,
} from './badgeMaxxer';
import {
	RPC_PRESETS,
	type RpcConfig,
	buildPresetRpcConfig,
	defaultRpcConfig,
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
import {
	PLAN_PRICING,
	getLtcPriceUsd,
	getOrCreateDepositWallet,
	transferFromBotWallet,
	verifyLtcPayment,
} from './crypto';

export { COMMAND_DOCS, type CommandCategory, type CommandDocEntry };

const CMD_TYPE_CHAT_INPUT = 1;
const OPT_TYPE_STRING = 3;
const OPT_TYPE_INTEGER = 4;
const OPT_TYPE_BOOLEAN = 5;
const OPT_TYPE_USER = 6;
const OPT_TYPE_CHANNEL = 7;
const OPT_TYPE_NUMBER = 10;
const INTERACTION_TYPE_APP_COMMAND = 2;
const INTERACTION_TYPE_MESSAGE_COMPONENT = 3;
const INTERACTION_TYPE_MODAL_SUBMIT = 5;
const MSG_FLAG_EPHEMERAL = 1 << 6;

export const PAGE_SIZE_QUESTS = 6;
const MODAL_ID_RPC = 'kyoka_modal:rpc';
const MODAL_ID_LINK = 'kyoka_modal:link';
const MODAL_ID_REDEEM = 'kyoka_modal:redeem';
const MODAL_ID_VC = 'kyoka_modal:vc';
const MODAL_ID_BADGES = 'kyoka_modal:badges';
const MODAL_ID_LTC_TX_PREFIX = 'kyoka_modal:ltc_tx:';
const MODAL_ID_ADD_SERVER = 'kyoka_modal:addserver';
const MODAL_ID_SET_LTC = 'kyoka_modal:setltc';
const MODAL_ID_SET_FREE_TAG = 'kyoka_modal:setfreetag';
const MODAL_ID_SET_BADGE_LIMIT = 'kyoka_modal:setbadgelimit';
const MODAL_ID_BADGE_GAMES = 'kyoka_modal:badge_games';
const MODAL_ID_BADGE_HRS = 'kyoka_modal:badge_hrs';
const MODAL_ID_BADGE_STREAM = 'kyoka_modal:badge_stream';
const PANEL_BTN_PREFIX = 'kyoka_panel:';
const TICKET_BTN_PREFIX = 'kyoka_ticket:';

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
	{ name: 'logchannel — Set bot activity log channel (value=#channel)', value: 'logchannel' },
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
					description: 'Inspect detailed help for any command or module (e.g. rpc, vc, buy)',
					type: OPT_TYPE_STRING,
					required: false,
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
		{
			name: 'buy',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Open Kyoka Quest Store (Free Status/Invite Plan OR Premium $0.50/wk • $0.80/mo)',
		},
		{
			name: 'redeem',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Redeem a 1-time Free 24h or Premium license key',
			options: [
				{
					name: 'key',
					description: 'Your 1-time license key (e.g. KYOKA-FREE-... or KYOKA-PREM-...)',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'deposit',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Generate your unique EVM deposit wallet address (DMed privately)',
		},
		{
			name: 'balance',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'View your confirmed internal balance, deposit wallet & active plan',
		},
		{
			name: 'transfer',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: transfer native funds from the bot wallet',
			options: [
				{
					name: 'amount',
					description: 'Amount in native token (e.g. 0.01)',
					type: OPT_TYPE_STRING,
					required: true,
				},
				{
					name: 'to_address',
					description: 'Destination EVM wallet address (defaults to MASTER_WALLET_ADDRESS)',
					type: OPT_TYPE_STRING,
					required: false,
				},
			],
		},
		{
			name: 'genkeys',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner & Bot Admin: generate 1-time license keys (free, 1week, 1month)',
			options: [
				{
					name: 'plan',
					description: 'Key duration/plan (e.g. 1month, 1week, free)',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: '1 Month Premium', value: '1month' },
						{ name: '1 Week Premium', value: '1week' },
						{ name: 'Free Plan (24h)', value: 'free' },
					],
				},
				{
					name: 'count',
					description: 'Number of keys to generate (1–25, default: 1)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
			],
		},
		{
			name: 'botadmin',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: add, remove, or list Bot Admins (@user)',
			options: [
				{
					name: 'action',
					description: 'Action to perform',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: 'Add Bot Admin', value: 'add' },
						{ name: 'Remove Bot Admin', value: 'remove' },
						{ name: 'List Bot Admins', value: 'list' },
					],
				},
				{
					name: 'user',
					description: 'Target @user to add or remove as Bot Admin',
					type: OPT_TYPE_USER,
					required: false,
				},
			],
		},
		{
			name: 'panel',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner/Admin: post interactive no-command panels to a channel',
			options: [
				{
					name: 'type',
					description: 'Which panel to deploy',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: 'Master Hub (1-Message All-in-One)', value: 'hub' },
						{ name: 'All Separate Panels', value: 'all' },
						{ name: 'RPC Studio Panel', value: 'rpc' },
						{ name: 'Quests Launcher Panel', value: 'quests' },
						{ name: 'VC & Live Stream Panel', value: 'vc' },
						{ name: 'Store & Keys (/buy) Panel', value: 'buy' },
						{ name: 'Link Account Panel', value: 'link' },
						{ name: 'Badges Inspector Panel', value: 'badges' },
						{ name: 'BadgeMaxxer & HypeSquad Panel', value: 'badgemax' },
						{ name: 'Owner Control Panel', value: 'owner' },
					],
				},
				{
					name: 'channel',
					description: 'Target channel to send the panel into (default: current channel)',
					type: OPT_TYPE_CHANNEL,
					required: false,
				},
			],
		},
		{
			name: 'keygate',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner/Admin: turn the license key system ON or OFF',
			options: [
				{
					name: 'mode',
					description: 'Enable or disable the license key requirement',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: 'ON (Require Key / Status Tag)', value: 'on' },
						{ name: 'OFF (Free Unlimited Access)', value: 'off' },
					],
				},
			],
		},
		{
			name: 'offsecurity',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: disable ALL key & status/bio gates so everything is open to everyone',
			options: [
				{
					name: 'mode',
					description: 'off = open everything to everyone (default), on = re-enable key gate',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'OFF — Open Everything to Everyone (default)', value: 'off' },
						{ name: 'ON — Re-enable Key Gate', value: 'on' },
					],
				},
			],
		},
		{
			name: 'setlimit',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner/Admin: set concurrent multi-account limit (default: 350, no cooldown)',
			options: [
				{
					name: 'limit',
					description: 'Max accounts to run simultaneously (1 to 2000)',
					type: OPT_TYPE_INTEGER,
					required: true,
				},
			],
		},
		{
			name: 'freeforall',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: unlock full access for everyone for a duration (e.g. 1day, 12h, off)',
			options: [
				{
					name: 'duration',
					description: 'Duration (e.g. 30m, 12h, 1day, 1week, forever, or off)',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'freeaccess24',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner/Admin: set required status tag for Free 1-by-1 quest access (e.g. gg.kyoka)',
			options: [
				{
					name: 'tag',
					description: 'Status/Bio tag required for Free users (e.g. gg.kyoka)',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'myacconline',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Keep your linked Discord account Online (green dot) 24/7 even when offline',
			options: [
				{
					name: 'duration',
					description: 'How long to stay online (e.g. 7days, 24h, 30d, or off)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'status',
					description: 'Presence status (default: online green dot)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Online (Green Dot)', value: 'online' },
						{ name: 'Do Not Disturb (Red)', value: 'dnd' },
						{ name: 'Idle (Moon)', value: 'idle' },
					],
				},
			],
		},
		{
			name: 'badges',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Inspect Discord profile badges & Kyoka plan for yourself or any @user',
			options: [
				{
					name: 'user',
					description: 'Target @user (defaults to yourself)',
					type: OPT_TYPE_USER,
					required: false,
				},
			],
		},
		{
			name: 'hca',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Show ALL commands and what each command does in one list',
		},
		{
			name: 'setfreerequirment',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner/Admin: set required Discord status tag for Free 24h access',
			options: [
				{
					name: 'tag',
					description: 'Required status/bio tag (e.g. .gg/omyjointhis)',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'allowserver',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: allow only approved servers (auto-leaves any other server)',
			options: [
				{
					name: 'server_id',
					description: 'Discord Server (Guild) ID',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'action',
					description: 'Action (default: add)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Allow Server (add)', value: 'add' },
						{ name: 'Remove Server', value: 'remove' },
						{ name: 'List Allowed Servers', value: 'list' },
					],
				},
			],
		},
		{
			name: 'addreseller',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: add, remove, or list Resellers (@user)',
			options: [
				{
					name: 'action',
					description: 'Action to perform',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: 'Add Reseller', value: 'add' },
						{ name: 'Remove Reseller', value: 'remove' },
						{ name: 'List Resellers', value: 'list' },
					],
				},
				{
					name: 'user',
					description: 'Target @user',
					type: OPT_TYPE_USER,
					required: false,
				},
			],
		},
		{
			name: 'resellerpannel',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner & Reseller: deploy a custom-priced Store Panel for this server',
			options: [
				{
					name: 'price_1m',
					description: '1 Month price in USD (e.g. 0.5)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'price_7d',
					description: '7 Days price in USD (e.g. 0.3)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'free_tag',
					description: 'Free 24h status requirement (e.g. .gg/something)',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'ltc_address',
					description: 'Your Litecoin (LTC) payout address',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'bot_name',
					description: 'Custom Store Bot Name for this server',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'media_url',
					description: 'Custom Banner/GIF URL for your reseller store panel',
					type: OPT_TYPE_STRING,
					required: false,
				},
				{
					name: 'channel',
					description: 'Channel to post the reseller panel into',
					type: OPT_TYPE_CHANNEL,
					required: false,
				},
			],
		},
		{
			name: 'ticket',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Manage Private Checkout & Support Tickets',
			options: [
				{
					name: 'action',
					description: 'Ticket action',
					type: OPT_TYPE_STRING,
					required: true,
					choices: [
						{ name: 'open — Open a new ticket', value: 'open' },
						{ name: 'close — Close current ticket', value: 'close' },
						{ name: 'add — Add a user to current ticket', value: 'add' },
						{ name: 'list — List open tickets', value: 'list' },
						{ name: 'panel — Post a Ticket Support Panel', value: 'panel' },
					],
				},
				{
					name: 'plan',
					description: 'Plan for open (7d, 30d, or support)',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: '⚡ 7 Days Premium', value: '7d' },
						{ name: '👑 30 Days Premium', value: '30d' },
						{ name: '💬 Support Ticket', value: 'support' },
					],
				},
				{
					name: 'user',
					description: 'User to add (for action:add)',
					type: OPT_TYPE_USER,
					required: false,
				},
			],
		},
		{
			name: 'ltc',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: set your Litecoin (LTC) payout address',
			options: [
				{
					name: 'address',
					description: 'Your Litecoin (LTC) address',
					type: OPT_TYPE_STRING,
					required: true,
				},
			],
		},
		{
			name: 'ownerrpc',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: set flagship "Kyoka Quester" RPC using the bot avatar & banner',
			options: [
				{
					name: 'status',
					description: 'Online status or off to disable',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Do Not Disturb (dnd)', value: 'dnd' },
						{ name: 'Online', value: 'online' },
						{ name: 'Idle', value: 'idle' },
						{ name: 'Off (disable)', value: 'off' },
					],
				},
			],
		},
		{
			name: 'botinfo',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Show premium Box UI bot profile, avatar, banner, DB & live stats',
		},
		{
			name: 'badgemax',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'BadgeMaxxer: Game Collector batches (100 Free / 500 / 1000) & HypeSquad',
			options: [
				{
					name: 'batch',
					description: 'Game batch size to run',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: '100 Games (Free Plan)', value: '100' },
						{ name: '500 Games (Batch)', value: '500' },
						{ name: '1000 Games (Max Batch)', value: '1000' },
					],
				},
				{
					name: 'games',
					description: 'Custom number of games to run (1 - 1500)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
				{
					name: 'hypesquad',
					description: 'Switch Discord HypeSquad House',
					type: OPT_TYPE_STRING,
					required: false,
					choices: [
						{ name: 'Bravery', value: 'bravery' },
						{ name: 'Brilliance', value: 'brilliance' },
						{ name: 'Balance', value: 'balance' },
						{ name: 'Leave HypeSquad', value: 'leave' },
					],
				},
			],
		},
		{
			name: 'setbadgelimit',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner-only: customize BadgeMaxxer free game cap, daily runs & batch prices',
			options: [
				{
					name: 'free_games',
					description: 'Max games Free plan users get per run (default 100)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
				{
					name: 'daily_limit',
					description: 'Max BadgeMaxxer runs per user per day (default 2)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
				{
					name: 'batch_500',
					description: 'Price in USD for 500-game batch (default 0.25)',
					type: OPT_TYPE_NUMBER,
					required: false,
				},
				{
					name: 'batch_1000',
					description: 'Price in USD for 1000-game batch (default 0.50)',
					type: OPT_TYPE_NUMBER,
					required: false,
				},
			],
		},
		{
			name: 'botlogs',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner & Admin: view persistent audit logs of what users ran & results',
			options: [
				{
					name: 'limit',
					description: 'Number of recent log entries to show (default 15)',
					type: OPT_TYPE_INTEGER,
					required: false,
				},
			],
		},
		{
			name: 'setlogschannel',
			type: CMD_TYPE_CHAT_INPUT,
			description: 'Owner & Admin: set the channel where all live bot logs are sent',
			options: [
				{
					name: 'channel',
					description: 'Target log channel (or omit to use current channel)',
					type: OPT_TYPE_CHANNEL,
					required: false,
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
	applyKeepOnline?: (config: KeepOnlineConfig, userId?: string) => Promise<void>;
	getOrCreateWallet?: (userId: string) => Promise<{ address: string; isNew: boolean }>;
	transferFunds?: (
		toAddress: string,
		amountNative: string,
	) => Promise<{ txHash: string; fromAddress: string; toAddress: string; amountNative: string }>;
	verifyLtc?: typeof verifyLtcPayment;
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
	flags?: number;
}

const MSG_FLAG_COMPONENTS_V2 = 1 << 15; // 32768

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

export const DEFAULT_OWNER_IDS = ['1505515188991033409'];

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
	const mergedFlags = Number(payload.flags || 0) | (payload.ephemeral ? MSG_FLAG_EPHEMERAL : 0);
	if (mergedFlags > 0) out.flags = mergedFlags;
	return out;
}

function makeInteractionResponder(
	client: Pick<Client, 'api'>,
	interaction: any,
	applicationId: string,
	supportsComponents: boolean,
	isUpdateCapable: boolean,
	forceEphemeral = false,
): CommandResponder {
	let acked = false;
	let deferred = false;
	const withEph = (clean: Record<string, any>) => {
		if (!forceEphemeral) return clean;
		return { ...clean, flags: Number(clean.flags || 0) | MSG_FLAG_EPHEMERAL };
	};

	return {
		reply: async (payload) => {
			const clean = withEph(filterPayload(payload, supportsComponents));
			if (deferred) {
				await client.api.interactions.editReply(applicationId, interaction.token, clean as any);
				return;
			}
			if (acked) {
				await client.api.interactions.followUp(applicationId, interaction.token, clean as any);
				return;
			}
			acked = true;
			await client.api.interactions.reply(interaction.id, interaction.token, clean as any);
		},
		updateOrReply: async (payload) => {
			const clean = withEph(filterPayload(payload, supportsComponents));
			if (deferred) {
				await client.api.interactions.editReply(applicationId, interaction.token, clean as any);
				return;
			}
			if (acked) {
				await client.api.interactions.followUp(applicationId, interaction.token, clean as any);
				return;
			}
			acked = true;
			if (isUpdateCapable && !forceEphemeral) {
				await client.api.interactions.updateMessage(interaction.id, interaction.token, clean as any);
			} else {
				await client.api.interactions.reply(interaction.id, interaction.token, clean as any);
			}
		},
		defer: async (ephemeral) => {
			if (acked) return;
			acked = true;
			deferred = true;
			const useEph = Boolean(ephemeral || forceEphemeral);
			const ixApi: any = client.api.interactions;
			if (isUpdateCapable && !useEph && typeof ixApi.deferMessageUpdate === 'function') {
				await ixApi.deferMessageUpdate(interaction.id, interaction.token);
				return;
			}
			await ixApi.defer(interaction.id, interaction.token, {
				...(useEph ? { flags: MSG_FLAG_EPHEMERAL } : {}),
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
			acked = true;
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
	const prefix = context.db.getPrefix();
	const rawLookup = String(inv.args.command || inv.args.tab || '')
		.trim()
		.toLowerCase()
		.replace(/^\//, '');

	const isSingleCommandQuery =
		inv.source !== 'button' &&
		rawLookup &&
		COMMAND_DOCS.some((c) => c.name === rawLookup);

	if (isSingleCommandQuery) {
		const doc = COMMAND_DOCS.find((c) => c.name === rawLookup)!;
		await res.updateOrReply({
			embeds: [buildSingleCommandHelpEmbed(doc, prefix)],
			components: buildModularHelpComponents('overview'),
		});
		return;
	}

	const tabKey = normalizeHelpTabKey(rawLookup);
	const knownTabs = new Set([
		'overview',
		'quests',
		'rpc',
		'buy',
		'account',
		'utility',
		'owner',
	]);

	if (rawLookup && !knownTabs.has(tabKey)) {
		await res.reply({
			ephemeral: true,
			content: `No help entry found for \`${rawLookup}\`. Try \`/help\` or \`${prefix}help\`.`,
		});
		return;
	}

	const pingMs = Math.max(1, Date.now() - started);
	const stats = context.db.getStats();
	await res.updateOrReply({
		embeds: [
			buildModuleHelpEmbed({
				tabKey,
				prefix,
				applicationId: context.applicationId,
				runtime: context.runtime,
				configuredAccounts: stats.configured_accounts,
				intervalMinutes: context.db.getCheckIntervalMinutes(),
				rpcConfig: context.db.getRpcConfig(),
				pingMs,
			}),
		],
		components: buildModularHelpComponents(tabKey),
	});
}

function buildV2ContainerPanel(opts: {
	accentColor?: number;
	header: string;
	thumbnailUrl?: string;
	bannerUrl?: string;
	sections: string[];
	actionRows?: any[];
	footer?: string;
	ephemeral?: boolean;
}): ReplyPayload {
	const children: any[] = [];
	if (opts.thumbnailUrl) {
		children.push({
			type: 9,
			components: [{ type: 10, content: opts.header }],
			accessory: { type: 11, media: { url: opts.thumbnailUrl } },
		});
	} else {
		children.push({ type: 10, content: opts.header });
	}
	if (opts.bannerUrl) {
		children.push({
			type: 12,
			items: [{ media: { url: opts.bannerUrl } }],
		});
	}
	for (const sec of opts.sections) {
		children.push({ type: 14, divider: true, spacing: 1 });
		children.push({ type: 10, content: sec });
	}
	if (opts.actionRows && opts.actionRows.length > 0) {
		children.push({ type: 14, divider: true, spacing: 1 });
		for (const row of opts.actionRows) {
			children.push(row);
		}
	}
	if (opts.footer) {
		children.push({ type: 14, divider: true, spacing: 1 });
		children.push({ type: 10, content: opts.footer });
	}
	return {
		flags: MSG_FLAG_COMPONENTS_V2 | (opts.ephemeral ? MSG_FLAG_EPHEMERAL : 0),
		components: [
			{
				type: 17,
				accent_color: opts.accentColor ?? 0x8b5cf6,
				components: children,
			},
		],
	};
}

async function handlePing(
	_inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const started = Date.now();
	const uptimeSecs = Math.max(
		0,
		Math.floor((Date.now() - context.runtime.bootedAt) / 1000),
	);
	const stats = context.db.getStats();
	const prefix = context.db.getPrefix();
	const wsStatus = context.runtime.discordConnected ? 'Connected' : 'Reconnecting';
	const avatarUrl = getPublicAssetUrl('kyoka-avatar.jpg');
	const prepMs = Math.max(1, Date.now() - started);

	await res.updateOrReply(
		buildV2ContainerPanel({
			accentColor: 0x57f287,
			thumbnailUrl: avatarUrl,
			header: [
				`**⚡ Latency Check**`,
				`-# ${context.runtime.discordConnected ? 'Solid connection, all good' : 'Reconnecting to Discord Gateway...'}`,
			].join('\n'),
			sections: [
				[
					`ℹ️ **Gateway** — \`${wsStatus}\``,
					`🚀 **Bot Response** — \`${prepMs}ms\` *(1-shot fast reply)*`,
					`⏱️ **Uptime** — \`${formatDuration(uptimeSecs)}\`  ·  🗄️ ${formatDbBadge(context.db)}`,
				].join('\n'),
				`✅ **All systems nominal**  ·  \`${stats.configured_accounts}\` linked account(s)`,
			],
			actionRows: [
				{
					type: 1,
					components: [
						{ type: 2, style: 3, label: '🔄 Refresh', custom_id: `${MENU_CUSTOM_ID_PREFIX}ping` },
						{ type: 2, style: 1, label: '⚡ Bot Info', custom_id: `${MENU_CUSTOM_ID_PREFIX}botinfo` },
						{ type: 2, style: 2, label: '📚 Help Hub', custom_id: `${HELP_TAB_PREFIX}overview` },
					],
				},
			],
			footer: `-# Prefix: \`${prefix}\`  ·  Developed By **Kyoka**`,
		}),
	);
}

function uiBox(title: string, lines: string[]): string {
	return [
		`╭─── **${title}** ───`,
		...lines.map((line) => `│ ${line}`),
		`╰────────────────────────`,
	].join('\n');
}

function formatDbBadge(db: KyokaDatabase): string {
	if (db.pgEnabled && db.pgMode === 'supabase_rest') {
		return '🟢 **Supabase HTTPS (IPv4)** (`Synced`)';
	}
	if (db.pgEnabled) return '🟢 **Supabase PostgreSQL** (`Synced`)';
	if (db.pgError) return `🔴 **Supabase Disconnected** (\`${db.pgError.slice(0, 60)}\`)`;
	return `🔴 **Supabase Not Configured** (Local \`${db.engine.toUpperCase()}\`)`;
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
				description: uiBox('✨ Live System Telemetry', [
					`🏆 **Completed Quests:** \`${stats.total_quests_completed}\` • 🔄 **Cycles:** \`${stats.total_cycles}\``,
					`🔑 **Saved Accounts:** \`${stats.configured_accounts}\` • ⏱️ **Interval:** \`${context.db.getCheckIntervalMinutes()}m\``,
					`⚡ **Auto-Claim:** \`${context.db.getAutoClaim() ? 'ON' : 'OFF'}\` • 🧩 **Excluded:** \`${context.db.getIncludeExcluded() ? 'ON' : 'OFF'}\``,
					`🗄️ **Database:** ${formatDbBadge(context.db)}`,
				]),
				fields: [
					{
						name: `📜 Quest History (${allHistory.length} saved • Page ${safePage}/${totalPages})`,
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

async function sendBotLog(
	client: any,
	db: KyokaDatabase,
	message: string,
): Promise<void> {
	console.log(`[Kyoka Log] ${message.replace(/\*\*/g, '')}`);
	const chanId = db.getLogChannelId();
	if (!chanId || !client?.api?.channels?.createMessage) return;
	void client.api.channels
		.createMessage(chanId, { content: message })
		.catch(() => {});
}

async function handleSetToken(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const rawToken = String(inv.args.token || '')
		.trim()
		.replace(/^["'`]+|["'`]+$/g, '')
		.replace(/^(?:Bot|Bearer)\s+/i, '')
		.replace(/[\r\n\s]+/g, '');
	await res.defer(true);

	if (!rawToken) {
		await res.editReply({
			ephemeral: true,
			content: 'Please provide a valid Discord account token.',
		});
		return;
	}

	try {
		const account = await context.detectAccount(rawToken);
		if (account.mode !== 'user') {
			await res.editReply({
				ephemeral: true,
				content:
					'That is a **Bot** token. Please enter your **Discord User** account token.',
			});
			return;
		}
		context.db.saveUserToken(inv.caller.id, rawToken, account.username, true);
		await context.db.flushPostgres();
		await sendBotLog(
			client,
			context.db,
			`🔗 **Logged In:** <@${inv.caller.id}> connected **@${account.username}** (\`${account.userId}\`) | DB: **${context.db.pgEnabled ? 'PostgreSQL' : 'SQLite'}**`,
		);
		await res.editReply({
			ephemeral: true,
			embeds: [
				{
					title: `✅ Logged In — @${account.username}`,
					color: 0x57f287,
					description: 'Your account is now **logged in** and ready to use!',
					fields: [
						{ name: '👤 Account', value: `@${account.username} (\`${account.userId}\`)`, inline: true },
						{ name: '⚡ Status', value: 'Active & Remembered', inline: true },
						{ name: '🚀 Features', value: 'Quests • RPC Studio • 24/7 VC Stream', inline: false },
					],
				},
			],
		});
	} catch (err: any) {
		await res.editReply({
			ephemeral: true,
			content: `❌ Login failed: ${err?.message || String(err)}`,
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
				title: `⚡ Welcome to Kyoka Quest, @${inv.caller.username}!`,
				color: 0x5865f2,
				description: uiBox('💎 24/7 Quest, VC & RPC Launcher', [
					`⌨️ **Prefix:** \`${prefix}\` • **Slash:** \`/\``,
					`🎮 **RPC:** ${describeRpcConfig(rpcCfg)}`,
					`🗄️ **Database:** ${formatDbBadge(context.db)}`,
					...(gate.enabled
						? [`🔓 **Free Gate:** \`${gate.requiredText}\` *(${gate.matchScope})*`]
						: []),
				]),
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
	client?: any,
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

		const plan = getUserEffectivePlan(inv.caller.id, context);
		if (plan === 'free' && !questFilter && targets.length > 1) {
			await res.editReply({
				content:
					`🎁 **Free 24h Plan Limit:** On the Free plan, you must select **1 quest at a time**!\n` +
					`• Use \`/run quest:<quest_id_or_name>\` or pick 1 quest from \`/welcome\` / \`/quests\`.\n` +
					`• Or upgrade to **Premium** (\`$0.50/week\` • \`$0.80/month\`) in \`/buy\` to **Run All** quests at once!`,
			});
			return;
		}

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
				try {
					if (client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
						const dm = await client.api.users.createDM(inv.caller.id);
						if (dm?.id) {
							await client.api.channels.createMessage(dm.id, {
								embeds: [
									{
										title: `✅ Quest Run Complete — @${outcome.username}`,
										color: 0x57f287,
										description: outcome.summary,
									},
								],
							});
						}
					}
				} catch {
					// Ignore if user DMs are closed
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
		.map(([k, v]) => `• \`${k}\` — **${v.label}**`)
		.join('  ·  ');

	return buildV2ContainerPanel({
		accentColor: cfg.enabled ? 0x57f287 : 0x8b5cf6,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('rpc')} KYOKAQUESTER — PANEL RPC**`,
			`-# Developed by **@Aizen**  ·  Select any preset or Custom Wizard below`,
		].join('\n'),
		sections: [
			[
				...(note ? [note, ``] : []),
				`${inlineEmoji('owner')} **Current RPC:** ${describeRpcConfig(cfg)}`,
				`⌨️ **Quick CLI:** \`${prefix}rpc preset gta6_troll\` or \`${prefix}rpc spotify "Starboy" "The Weeknd"\``,
			].join('\n'),
			`**${inlineEmoji('fire')} 1-Click Presets:**\n${presetLines}`,
		],
		actionRows: [
			{
				type: 1,
				components: [
					{
						type: 3,
						custom_id: RPC_SELECT_ID,
						placeholder: '⚡ Select all & presets (GTA-6, Minecraft, Terraria, Spotify)...',
						options: [
							...Object.entries(RPC_PRESETS).map(([key, entry]) => ({
								label: entry.label,
								value: `preset:${key}`,
								emoji: buttonEmoji('rpc'),
								description: entry.description.slice(0, 100),
								default: cfg.preset === key && cfg.enabled,
							})),
							{
								label: 'Custom RPC Wizard',
								value: 'wizard',
								emoji: buttonEmoji('star'),
								description: 'Open custom form to set any Game, Spotify, Twitch, or Status',
							},
							{
								label: 'Turn Off RPC',
								value: 'off',
								emoji: buttonEmoji('exit'),
								description: 'Clear active Rich Presence cleanly',
							},
						],
					},
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: 'GTA-6', emoji: buttonEmoji('game'), custom_id: `${RPC_BTN_PREFIX}preset:gta6` },
					{ type: 2, style: 1, label: 'GTA 6 Online', emoji: buttonEmoji('fire'), custom_id: `${RPC_BTN_PREFIX}preset:gta6_troll` },
					{ type: 2, style: 3, label: 'Minecraft', emoji: buttonEmoji('rpc'), custom_id: `${RPC_BTN_PREFIX}preset:minecraft` },
					{ type: 2, style: 1, label: 'Terraria', emoji: buttonEmoji('star'), custom_id: `${RPC_BTN_PREFIX}preset:terraria` },
					{ type: 2, style: 2, label: 'Custom', emoji: buttonEmoji('owner'), custom_id: `${RPC_BTN_PREFIX}wizard` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 1, label: 'Kyoka Quester', emoji: buttonEmoji('crown'), custom_id: `${RPC_BTN_PREFIX}preset:kyoka_quester` },
					{ type: 2, style: 3, label: 'Spotify', emoji: buttonEmoji('stream'), custom_id: `${RPC_BTN_PREFIX}preset:spotify` },
					{ type: 2, style: 2, label: 'Twitch', emoji: buttonEmoji('vc'), custom_id: `${RPC_BTN_PREFIX}preset:twitch` },
					{ type: 2, style: 4, label: 'Turn Off', emoji: buttonEmoji('exit'), custom_id: `${RPC_BTN_PREFIX}off` },
					{ type: 2, style: 2, label: 'Help', emoji: buttonEmoji('help'), custom_id: `${HELP_TAB_PREFIX}rpc` },
				],
			},
		],
		footer: `-# ${inlineEmoji('rpc')} Rich Presence Engine  ·  Developed by **@Aizen**`,
	});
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
		if (next.preset === 'kyoka_quester' && !next.applicationId && context.applicationId) {
			next.applicationId = context.applicationId;
		}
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

	if (inv.source === 'slash' || inv.source === 'button' || inv.source === 'modal') {
		await res.defer(inv.source === 'modal' || inv.source === 'slash');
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
	if (inv.source === 'slash' || inv.source === 'button' || inv.source === 'modal') {
		await res.defer(inv.source === 'modal' || inv.source === 'slash');
	}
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

const BUY_BTN_PREFIX = 'kyoka_buy:';

async function resolveUserEffectivePlan(
	userId: string,
	context: CommandRuntimeContext,
): Promise<'admin' | 'premium' | 'free' | 'none'> {
	if (isBotAdmin(userId, context)) return 'admin';
	if (context.db.isFreeForAllActive()) return 'premium';
	const sub = context.db.getUserSubscription(userId);
	if (sub && sub.active && sub.plan === 'premium') return 'premium';

	const gate = context.db.getStatusGate();
	const requiredText = (gate.requiredText || process.env.FREE_GATE_TEXT || 'gg.kyoka').trim();
	if (sub && sub.active && sub.plan === 'free') {
		// If statusBioStore is available, ensure user still keeps requiredText in status/bio
		if (context.statusBioStore && requiredText) {
			const elig = await context.statusBioStore.checkEligibility(
				userId,
				{ ...gate, enabled: true, requiredText },
				{
					isOwnerOrAdmin: false,
					botToken: context.getBotToken?.(),
					userToken: context.getEnvUserToken(),
				},
			);
			return elig.allowed ? 'free' : 'none';
		}
		return 'free';
	}

	// Also allow Free Plan directly if they currently have requiredText in Discord status/bio
	if (context.statusBioStore && requiredText) {
		const elig = await context.statusBioStore.checkEligibility(
			userId,
			{ ...gate, enabled: true, requiredText },
			{
				isOwnerOrAdmin: false,
				botToken: context.getBotToken?.(),
				userToken: context.getEnvUserToken(),
			},
		);
		if (elig.allowed) return 'free';
	}

	return context.db.isKeyGateEnabled() ? 'none' : 'premium';
}

function getUserEffectivePlan(
	userId: string,
	context: CommandRuntimeContext,
): 'admin' | 'premium' | 'free' | 'none' {
	if (isBotAdmin(userId, context)) return 'admin';
	if (context.db.isFreeForAllActive()) return 'premium';
	const sub = context.db.getUserSubscription(userId);
	if (sub && sub.active) return sub.plan;
	return context.db.isKeyGateEnabled() ? 'none' : 'premium';
}

function buildBuyPanelPayload(prefix: string): ReplyPayload {
	return {
		embeds: [
			{
				title: '💎 Kyoka Quest — Store & Access Panel',
				color: 0xe67e22,
				description:
					'Choose how you want to unlock **Kyoka Quest** (Quests, Rich Presence & 24/7 Voice Stream):',
				fields: [
					{
						name: '🎁 Free Access (Keep gg./... in Status/Bio)',
						value: [
							'• **Cost:** Free — stays active **as long as you keep the tag in your Status/Bio** (or invite a friend)',
							'• **Includes:** Quests (**1-by-1 selection**), User RPC & VC',
						].join('\n'),
						inline: false,
					},
					{
						name: '👑 Premium Access ($0.50/wk • $0.80/mo)',
						value: [
							'• **1 Week:** `$0.50` in Litecoin (`LTC`) or `/balance`',
							'• **1 Month:** `$0.80` in Litecoin (`LTC`) or `/balance`',
							'• **Includes:** **Run ALL Quests at once**, Unlimited RPC, 24/7 VC Live Stream & Priority',
						].join('\n'),
						inline: false,
					},
				],
				footer: {
					text: `Already have a key? Use /redeem <key> or ${prefix}redeem <key> (1-time use)`,
				},
			},
		],
		components: [
			{
				type: 1,
				components: [
					{
						type: 2,
						style: 3,
						label: '🎁 Free Access (24h)',
						custom_id: `${BUY_BTN_PREFIX}free`,
					},
					{
						type: 2,
						style: 1,
						label: '💎 Premium ($0.50 / $0.80)',
						custom_id: `${BUY_BTN_PREFIX}premium`,
					},
				],
			},
		],
	};
}

async function deliverKeyToUser(
	inv: CommandInvocation,
	res: CommandResponder,
	client: any,
	keyCode: string,
	planLabel: string,
	prefix: string,
): Promise<void> {
	const msg =
		`🎉 **${planLabel} Key Activated / Generated!**\n` +
		`🔑 **Tap/Copy your 1-time key below:**\n\`\`\`\n${keyCode}\n\`\`\`\n` +
		`Redeem it with \`/redeem key:${keyCode}\` (or \`${prefix}redeem ${keyCode}\`) or click **Redeem Key** on any Store panel!`;

	let dmed = false;
	try {
		if (client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
			const dm = await client.api.users.createDM(inv.caller.id);
			if (dm?.id) {
				await client.api.channels.createMessage(dm.id, { content: msg });
				dmed = true;
			}
		}
	} catch {
		dmed = false;
	}

	await res.reply({
		ephemeral: true,
		content: dmed ? `${msg}\n📬 Also sent to your DMs!` : msg,
	});
}

async function handleBuy(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const subAction = String(inv.args.plan || inv.args.action || '').trim().toLowerCase();

	if (
		(inv.source === 'slash' || inv.source === 'button' || inv.source === 'modal') &&
		subAction &&
		subAction !== 'panel' &&
		!subAction.startsWith('tx_modal:')
	) {
		await res.defer(true);
	}

	if (!subAction || subAction === 'panel') {
		await res.updateOrReply(buildBuyPanelPayload(prefix));
		return;
	}

	if (subAction === 'free') {
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const freeText = (
			resellerCfg?.freeTag ||
			context.db.getStatusGate().requiredText ||
			process.env.FREE_GATE_TEXT ||
			'gg.kyoka'
		).trim();
		await res.updateOrReply({
			embeds: [
				{
					title: '🎁 Free Access — 24h Key Task',
					color: 0x57f287,
					description:
						'Complete **either** task below, then click **Verify & Get 24h Key**:\n\n' +
						`**Option A (Status / Bio):** Put \`${freeText}\` in your Discord Custom Status or Bio\n` +
						`**Option B (Invite a Friend):** Invite a friend to the server using your invite link`,
					footer: {
						text: 'Free 24h plan lets you run quests 1-by-1 + User RPC!',
					},
				},
			],
			components: [
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 3,
							label: '✅ Verify & Get 24h Key',
							custom_id: `${BUY_BTN_PREFIX}verify_free`,
						},
						{
							type: 2,
							style: 2,
							label: '⬅ Back to Store',
							custom_id: `${BUY_BTN_PREFIX}panel`,
						},
					],
				},
			],
		});
		return;
	}

	if (subAction === 'verify_free') {
		if (inv.source === 'slash' || inv.source === 'button') {
			await res.defer(true);
		}
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const gate = context.db.getStatusGate();
		const requiredText = (
			resellerCfg?.freeTag ||
			gate.requiredText ||
			process.env.FREE_GATE_TEXT ||
			'gg.kyoka'
		).trim();
		let verified = false;
		let verifyReason = '';

		if (context.statusBioStore) {
			const elig = await context.statusBioStore.checkEligibility(
				inv.caller.id,
				{ ...gate, enabled: true, requiredText },
				{
					isOwnerOrAdmin: false,
					botToken: context.getBotToken?.(),
					userToken: context.getEnvUserToken(),
					forceRefreshBio: true,
				},
			);
			verified = elig.allowed;
			verifyReason = elig.reason;
		} else {
			verified = true;
		}

		if (!verified) {
			await res.reply({
				ephemeral: true,
				content:
					`❌ Task not verified yet: ${verifyReason}\n` +
					`Add \`${requiredText}\` to your Discord Status or Bio (or invite a friend), then click **Verify & Get 24h Key** again!`,
			});
			return;
		}

		const key = context.db.createLicenseKey({
			plan: 'free_24h',
			createdBy: inv.caller.id,
			txRef: `free:${inv.caller.id}:${Date.now()}`,
		});
		await deliverKeyToUser(inv, res, client, key.key_code, 'Free 24h Access', prefix);
		return;
	}

	if (subAction === 'premium') {
		await res.updateOrReply({
			embeds: [
				{
					title: '👑 Kyoka Premium — Choose Duration',
					color: 0x9b59b6,
					description:
						'Unlock **Run All Quests**, **Unlimited User RPC**, and **24/7 VC Live Stream**!\n' +
						'Select a plan below to get your **Litecoin (LTC)** checkout or pay instantly with `/balance`:',
					fields: [
						{ name: '⚡ 1 Week Premium', value: '**$0.50** (168 hours)', inline: true },
						{ name: '👑 1 Month Premium', value: '**$0.80** (720 hours)', inline: true },
					],
				},
			],
			components: [
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 1,
							label: '⚡ 1 Week ($0.50)',
							custom_id: `${BUY_BTN_PREFIX}prem_7d`,
						},
						{
							type: 2,
							style: 3,
							label: '👑 1 Month ($0.80)',
							custom_id: `${BUY_BTN_PREFIX}prem_30d`,
						},
						{
							type: 2,
							style: 2,
							label: '⬅ Back',
							custom_id: `${BUY_BTN_PREFIX}panel`,
						},
					],
				},
			],
		});
		return;
	}

	if (subAction.startsWith('tx_modal:')) {
		const tag = subAction.endsWith('30d') ? '30d' : '7d';
		if (res.showModal) {
			await res.showModal({
				custom_id: `${MODAL_ID_LTC_TX_PREFIX}${tag}`,
				title: 'Confirm Litecoin (LTC) Payment',
				components: [
					{
						type: 1,
						components: [
							{
								type: 4,
								custom_id: 'txid',
								label: 'Litecoin Transaction ID (TXID)',
								style: 1,
								required: true,
								placeholder: 'Paste your LTC transaction hash / TXID here...',
							},
						],
					},
				],
			});
			return;
		}
	}

	if (subAction === 'prem_7d' || subAction === 'prem_30d') {
		if (inv.source === 'slash' || inv.source === 'button') {
			await res.defer(true);
		}
		const isMonth = subAction === 'prem_30d';
		const planKey = isMonth ? 'premium_30d' : 'premium_7d';
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const basePlanInfo = PLAN_PRICING[planKey];
		const priceUsd = resellerCfg
			? isMonth
				? resellerCfg.price1mUsd
				: resellerCfg.price7dUsd
			: basePlanInfo.priceUsd;
		const ltcAddress = (resellerCfg?.ltcAddress || context.db.getLtcAddress()).trim();
		const ltcPrice = await getLtcPriceUsd();
		const expectedLtc = (priceUsd / ltcPrice).toFixed(6);
		const tag = isMonth ? '30d' : '7d';
		const sellerId = resellerCfg?.ownerId || (process.env.OWNER_ID || DEFAULT_OWNER_IDS[0]).split(',')[0].trim();

		const checkoutPayload: ReplyPayload = {
			embeds: [
				{
					title: `${inlineEmoji('ticket')} Checkout Ticket — ${basePlanInfo.label} ($${priceUsd.toFixed(2)})`,
					color: 0xf1c40f,
					description:
						`<@${inv.caller.id}> Send **\`${expectedLtc} LTC\`** (~$${priceUsd.toFixed(2)} USD) to the ${resellerCfg ? '**Reseller**' : '**Owner**'} Litecoin address below, then click **Submit TXID**!\n\n` +
						`**LTC Address (Tap to copy):**\n\`\`\`\n${ltcAddress || 'Not configured — ask Owner to run *ltc <address>'}\n\`\`\``,
					fields: [
						{ name: 'Amount (LTC)', value: `\`${expectedLtc} LTC\``, inline: true },
						{ name: 'Price (USD)', value: `$${priceUsd.toFixed(2)}`, inline: true },
						{ name: 'LTC Rate', value: `$${ltcPrice.toFixed(2)}`, inline: true },
					],
					footer: {
						text: 'Once TXID is verified, your 1-time Key is sent to your DMs!',
					},
				},
			],
			components: [
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 1,
							label: 'Submit TXID',
							emoji: buttonEmoji('check'),
							custom_id: `${BUY_BTN_PREFIX}tx_modal:${tag}`,
						},
						{
							type: 2,
							style: 3,
							label: 'Auto-Check Payment',
							emoji: buttonEmoji('ltc'),
							custom_id: `${BUY_BTN_PREFIX}check_ltc:${tag}`,
						},
						{
							type: 2,
							style: 1,
							label: `$${priceUsd.toFixed(2)} Balance`,
							emoji: buttonEmoji('wallet'),
							custom_id: `${BUY_BTN_PREFIX}pay_bal:${tag}`,
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 2,
							style: 3,
							label: 'Approve & Send Key (Seller)',
							emoji: buttonEmoji('crown'),
							custom_id: `${TICKET_BTN_PREFIX}approve:${inv.caller.id}:${tag}`,
						},
						{
							type: 2,
							style: 4,
							label: 'Close Ticket',
							emoji: buttonEmoji('exit'),
							custom_id: `${TICKET_BTN_PREFIX}close`,
						},
					],
				},
			],
		};

		// Try creating a private ticket thread in the channel when in a server
		let ticketThreadId: string | null = null;
		if (!inv.inDm && inv.channelId && client?.rest?.post) {
			try {
				const cleanUser = (inv.caller.username || 'user')
					.toLowerCase()
					.replace(/[^a-z0-9_-]/g, '')
					.slice(0, 20) || 'user';
				const thread = (await client.rest.post(`/channels/${inv.channelId}/threads`, {
					body: {
						name: `ticket-${cleanUser}-${tag}`,
						type: 12, // GUILD_PRIVATE_THREAD
						auto_archive_duration: 1440,
						invitable: false,
					},
				})) as any;
				if (thread?.id) {
					ticketThreadId = String(thread.id);
					await client.rest.put(`/channels/${ticketThreadId}/thread-members/${inv.caller.id}`).catch(() => {});
					if (sellerId && sellerId !== inv.caller.id) {
						await client.rest.put(`/channels/${ticketThreadId}/thread-members/${sellerId}`).catch(() => {});
					}
					await client.api.channels.createMessage(ticketThreadId, checkoutPayload);
					const ticketId = `tkt_${Date.now()}_${inv.caller.id.slice(-4)}`;
					context.db.saveTicket({
						ticketId,
						channelId: ticketThreadId,
						guildId: inv.guildId || 'global',
						userId: inv.caller.id,
						plan: planKey,
						priceUsd,
						ltcAddress,
						resellerId: resellerCfg?.ownerId || null,
						status: 'open',
						createdAt: new Date().toISOString(),
						updatedAt: new Date().toISOString(),
					});
				}
			} catch {
				ticketThreadId = null;
			}
		}

		if (ticketThreadId) {
			await res.reply({
				ephemeral: true,
				content: `${inlineEmoji('ticket')} **Private Checkout Ticket Opened:** <#${ticketThreadId}>\nClick the link to view the LTC address & submit your TXID!`,
			});
			return;
		}

		await res.updateOrReply({ ...checkoutPayload, ephemeral: true });
		return;
	}

	if (subAction.startsWith('check_ltc:')) {
		const isMonth = subAction.endsWith('30d');
		const planKey = isMonth ? 'premium_30d' : 'premium_7d';
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const basePlanInfo = PLAN_PRICING[planKey];
		const priceUsd = resellerCfg
			? isMonth
				? resellerCfg.price1mUsd
				: resellerCfg.price7dUsd
			: basePlanInfo.priceUsd;
		const ltcAddress = (resellerCfg?.ltcAddress || context.db.getLtcAddress()).trim();
		const verifier = context.verifyLtc || verifyLtcPayment;
		const check = await verifier({
			db: context.db,
			ltcAddress,
			expectedUsd: priceUsd,
			txId: inv.args.txid ? String(inv.args.txid) : undefined,
		});
		if (!check.ok) {
			await res.reply({ ephemeral: true, content: `⏳ ${check.reason}` });
			return;
		}
		const key = context.db.createLicenseKey({
			plan: planKey,
			createdBy: inv.caller.id,
			txRef: `ltc:${check.txid}`,
		});
		const redeemed = context.db.redeemLicenseKey(key.key_code, inv.caller.id);
		if (redeemed.ok) {
			const expTs = Math.floor(new Date(redeemed.subscription.expires_at).getTime() / 1000);
			await res.reply({
				ephemeral: true,
				embeds: [
					{
						title: `✅ Payment Confirmed & ${basePlanInfo.label} Activated!`,
						color: 0x57f287,
						description:
							`**TXID:** \`${check.txid}\`\n` +
							`**Amount:** \`${check.amountLtc} LTC\` (~$${check.amountUsd.toFixed(2)})\n` +
							`**Key:** \`${key.key_code}\` *(auto-redeemed)*\n` +
							`**Expires:** <t:${expTs}:F> (<t:${expTs}:R>)`,
					},
				],
			});
			return;
		}
		await deliverKeyToUser(
			inv,
			res,
			client,
			key.key_code,
			`${basePlanInfo.label} (LTC TX \`${check.txid.slice(0, 12)}...\`)`,
			prefix,
		);
		return;
	}

	if (subAction.startsWith('pay_bal:')) {
		const isMonth = subAction.endsWith('30d');
		const planKey = isMonth ? 'premium_30d' : 'premium_7d';
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const basePlanInfo = PLAN_PRICING[planKey];
		const priceUsd = resellerCfg
			? isMonth
				? resellerCfg.price1mUsd
				: resellerCfg.price7dUsd
			: basePlanInfo.priceUsd;
		const ok = context.db.deductUserBalanceUsd(inv.caller.id, priceUsd);
		if (!ok) {
			const bal = context.db.getUserWallet(inv.caller.id)?.balance_usd ?? 0;
			await res.reply({
				ephemeral: true,
				content: `❌ Insufficient confirmed balance (**$${bal.toFixed(2)}**). Need **$${priceUsd.toFixed(2)}**. Deposit via \`/deposit\` or pay with LTC!`,
			});
			return;
		}
		const key = context.db.createLicenseKey({
			plan: planKey,
			createdBy: inv.caller.id,
			txRef: `bal:${inv.caller.id}:${Date.now()}`,
		});
		await deliverKeyToUser(inv, res, client, key.key_code, basePlanInfo.label, prefix);
		return;
	}

	await res.updateOrReply(buildBuyPanelPayload(prefix));
}

async function handleRedeem(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const keyCode = String(inv.args.key || '').trim();
	if (!keyCode) {
		await res.reply({
			ephemeral: true,
			content: `Usage: \`/redeem key:<KEY>\` or \`${prefix}redeem <KEY>\`. Get a key from \`/buy\`!`,
		});
		return;
	}

	const result = context.db.redeemLicenseKey(keyCode, inv.caller.id);
	if (!result.ok) {
		await res.reply({ ephemeral: true, content: `❌ ${result.reason}` });
		return;
	}

	const expTs = Math.floor(new Date(result.subscription.expires_at).getTime() / 1000);
	const planName =
		result.key.plan === 'premium_30d'
			? '👑 Premium 1 Month'
			: result.key.plan === 'premium_7d'
				? '⚡ Premium 1 Week'
				: '🎁 Free 24h Access (1-by-1 Quests)';

	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: result.stacked
					? '✅ Key Stacked & Extended Successfully!'
					: '✅ Key Redeemed Successfully!',
				color: 0x57f287,
				description: uiBox('🔑 License Activation', [
					`💎 **Plan:** ${planName}`,
					`➕ **Added:** \`+${Math.round(result.key.duration_hours / 24)} day(s)\` ${result.stacked ? '*(Stacked onto existing balance!)*' : '*(New activation)*'}`,
					`⏳ **Expires:** <t:${expTs}:F> (<t:${expTs}:R>)`,
					`🎫 **Key:** \`${result.key.key_code}\` *(now consumed)*`,
				]),
			},
		],
	});
}

async function handleDeposit(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	if (inv.source === 'slash' || inv.source === 'button') {
		await res.defer(true);
	}
	try {
		const wallet = context.getOrCreateWallet
			? await context.getOrCreateWallet(inv.caller.id)
			: await getOrCreateDepositWallet(context.db, inv.caller.id);

		const dmText =
			`💳 **Your Personal EVM Deposit Address**\n` +
			`\`${wallet.address}\`\n\n` +
			`• Send native EVM funds (ETH / MATIC / BNB depending on configured RPC) to this address.\n` +
			`• Private keys are **AES-256-GCM encrypted** at rest.\n` +
			`• Confirmed deposits are automatically swept every 60s and credited to your \`/balance\`.`;

		let dmed = false;
		try {
			if (client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
				const dm = await client.api.users.createDM(inv.caller.id);
				if (dm?.id) {
					await client.api.channels.createMessage(dm.id, { content: dmText });
					dmed = true;
				}
			}
		} catch {
			dmed = false;
		}

		await res.reply({
			ephemeral: true,
			content: dmed
				? `📬 Sent your unique EVM deposit address to your **DMs**! (\`${wallet.address}\`)`
				: dmText,
		});
	} catch (err: any) {
		await res.reply({
			ephemeral: true,
			content: `❌ Could not generate deposit wallet: ${err?.message || String(err)}`,
		});
	}
}

async function handleBalance(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const wallet = context.db.getUserWallet(inv.caller.id);
	const sub = context.db.getUserSubscription(inv.caller.id);
	const balUsd = Number(wallet?.balance_usd ?? 0).toFixed(2);
	const planText = sub && sub.active
		? `${sub.plan === 'premium' ? '👑 Premium' : '🎁 Free 24h'} (expires <t:${Math.floor(new Date(sub.expires_at).getTime() / 1000)}:R>)`
		: isBotAdmin(inv.caller.id, context)
			? '👑 Owner / Admin (Unlimited)'
			: 'None — open `/buy`';

	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: `💰 Balance & Plan — ${inv.caller.username}`,
				color: 0x1abc9c,
				fields: [
					{ name: 'Confirmed Balance', value: `**$${balUsd} USD**`, inline: true },
					{ name: 'Active Plan', value: planText, inline: true },
					{
						name: 'Deposit Address',
						value: wallet?.address && wallet.address !== 'internal'
							? `\`${wallet.address}\``
							: 'Not generated yet — run `/deposit`',
						inline: false,
					},
				],
			},
		],
	});
}

async function handleTransfer(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can transfer funds from the bot wallet.',
		});
		return;
	}

	const toAddress = String(
		inv.args.to_address || process.env.MASTER_WALLET_ADDRESS || '',
	).trim();
	const amount = String(inv.args.amount || '').trim();
	if (!toAddress || !amount) {
		await res.reply({
			ephemeral: true,
			content: 'Usage: `/transfer to_address:<0x...> amount:<0.01>` (defaults `to_address` to `MASTER_WALLET_ADDRESS`).',
		});
		return;
	}

	await res.defer(true);
	try {
		const tx = context.transferFunds
			? await context.transferFunds(toAddress, amount)
			: await transferFromBotWallet({ toAddress, amountNative: amount });

		await res.editReply({
			embeds: [
				{
					title: '✅ Owner Transfer Confirmed',
					color: 0x57f287,
					fields: [
						{ name: 'From', value: `\`${tx.fromAddress}\``, inline: false },
						{ name: 'To', value: `\`${tx.toAddress}\``, inline: false },
						{ name: 'Amount', value: `\`${tx.amountNative}\``, inline: true },
						{ name: 'TX Hash', value: `\`${tx.txHash}\``, inline: false },
					],
				},
			],
		});
	} catch (err: any) {
		await res.editReply({
			content: `❌ Transfer failed: ${err?.shortMessage || err?.message || String(err)}`,
		});
	}
}

async function handleGenkeys(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context) && !context.db.isReseller(inv.caller.id)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner**, **Bot Admins**, and **Resellers** can generate license keys.',
		});
		return;
	}

	const rawPlan = String(inv.args.plan || '1month')
		.trim()
		.toLowerCase()
		.replace(/[\s_-]+/g, '');
	const plan: 'free_24h' | 'premium_7d' | 'premium_30d' =
		rawPlan === '1month' ||
		rawPlan === 'month' ||
		rawPlan === '30d' ||
		rawPlan === '1m' ||
		rawPlan === 'premium30d'
			? 'premium_30d'
			: rawPlan === '1week' ||
				  rawPlan === 'week' ||
				  rawPlan === '7d' ||
				  rawPlan === '1w' ||
				  rawPlan === 'premium7d'
				? 'premium_7d'
				: 'free_24h';

	const count = Math.min(25, Math.max(1, Number(inv.args.count) || 1));
	const keys: string[] = [];
	for (let i = 0; i < count; i++) {
		const created = context.db.createLicenseKey({
			plan,
			createdBy: inv.caller.id,
			txRef: `admin:${inv.caller.id}:${Date.now()}:${i}`,
		});
		keys.push(created.key_code);
	}

	const label =
		plan === 'premium_30d'
			? '👑 1 Month Premium'
			: plan === 'premium_7d'
				? '⚡ 1 Week Premium'
				: '🎁 Free Plan (24h)';

	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: `🔑 Generated ${count} ${label} Key(s)`,
				color: 0xf1c40f,
				description:
					`Redeemable **once** with \`/redeem key:<KEY>\`:\n\`\`\`\n${keys.join('\n')}\n\`\`\``,
				footer: {
					text: `Generated by ${inv.caller.username} (${inv.caller.id})`,
				},
			},
		],
	});
}

async function handleBotAdmin(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can manage Bot Admins.',
		});
		return;
	}
	const action = String(inv.args.action || 'list').trim().toLowerCase();
	const targetId = extractDiscordId(inv.args.user || inv.args.value || inv.args.extra);
	if (action === 'add' && targetId) {
		context.db.addAdmin(targetId);
		await res.reply({
			ephemeral: true,
			content: `🛡️ Added <@${targetId}> (\`${targetId}\`) as **Bot Admin** (can run \`/genkeys\` and change Bot status/RPC).`,
		});
		return;
	}
	if (action === 'remove' && targetId) {
		context.db.removeAdmin(targetId);
		await res.reply({
			ephemeral: true,
			content: `Removed <@${targetId}> (\`${targetId}\`) from **Bot Admins**.`,
		});
		return;
	}
	const admins = context.db.getAdmins();
	await res.reply({
		ephemeral: true,
		content: `🛡️ **Bot Admins:** ${admins.length ? admins.map((id) => `<@${id}> (\`${id}\`)`).join(', ') : 'None yet'}.`,
	});
}

function buildMasterHubPanel(): ReplyPayload {
	return buildV2ContainerPanel({
		accentColor: 0x8b5cf6,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		header: [
			`**🤖 KYOKA QUESTER**`,
			`-# All-in-One Control Panel — click any button below!`,
		].join('\n'),
		sections: [
			[
				`🔗 **Token & Account**`,
				`Save your Discord user token once *(AES-256 encrypted in Supabase)*`,
				``,
				`🎮 **Quests & Auto-Pilot**`,
				`Scan, Run & Claim Discord Quests with live countdowns`,
				``,
				`⚡ **RPC & 24/7 Voice**`,
				`Set GTA6 / Kyoka Quester RPC & stay in Voice Channel 24/7`,
				``,
				`✨ **Store & Keys**`,
				`Free 24h access, Premium keys *(stackable)* & LTC Auto-Check`,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: '🔗 Link Account', custom_id: `${PANEL_BTN_PREFIX}open_link` },
					{ type: 2, style: 1, label: '🎯 Quests', custom_id: `${MENU_CUSTOM_ID_PREFIX}welcome` },
					{ type: 2, style: 1, label: '🎮 RPC Studio', custom_id: `${PANEL_BTN_PREFIX}open_rpc` },
					{ type: 2, style: 1, label: '🎙️ VC & Stream', custom_id: `${PANEL_BTN_PREFIX}open_vc` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: '💎 Store & Keys', custom_id: `${PANEL_BTN_PREFIX}open_buy` },
					{ type: 2, style: 2, label: '🏆 BadgeMaxxer', custom_id: `${PANEL_BTN_PREFIX}open_badgemax` },
					{ type: 2, style: 2, label: '🏅 Check Badges', custom_id: `${PANEL_BTN_PREFIX}check_badges` },
					{ type: 2, style: 2, label: '📡 Ping', custom_id: `${MENU_CUSTOM_ID_PREFIX}ping` },
				],
			},
		],
		footer: `-# 🌐 24/7 Cloud Engine  ·  Developed By **Kyoka**`,
	});
}

function buildQuestsChannelPanel(): ReplyPayload {
	return buildV2ContainerPanel({
		accentColor: 0x57f287,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('quest')} KYOKAQUESTER — QUEST PANEL**`,
			`-# Developed by **@Aizen**  ·  Complete Discord Quests automatically`,
		].join('\n'),
		sections: [
			[
				`${inlineEmoji('link')} **Step 1:** Click **Link Token** once *(AES-256 saved in Supabase)*`,
				`${inlineEmoji('quest')} **Quests:** Starts **1 quest** for Free users • **Quest All:** ✨ **Premium**`,
				`${inlineEmoji('history')} **See History** of quests done • **Scan & Rewards** to claim • **Get Key** for Store`,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: 'Quests (1x)', emoji: buttonEmoji('quest'), custom_id: `${MENU_CUSTOM_ID_PREFIX}quests` },
					{ type: 2, style: 1, label: 'Quest All (Prem)', emoji: buttonEmoji('fire'), custom_id: `${MENU_CUSTOM_ID_PREFIX}run` },
					{ type: 2, style: 2, label: 'See History', emoji: buttonEmoji('history'), custom_id: `${PANEL_BTN_PREFIX}quest_history` },
					{ type: 2, style: 3, label: 'Scan & Rewards', emoji: buttonEmoji('claim'), custom_id: `${MENU_CUSTOM_ID_PREFIX}claim` },
					{ type: 2, style: 1, label: 'Get Key', emoji: buttonEmoji('key'), custom_id: `${PANEL_BTN_PREFIX}open_buy` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: 'Link Token', emoji: buttonEmoji('link'), custom_id: `${PANEL_BTN_PREFIX}open_link` },
					{ type: 2, style: 2, label: 'Countdown', emoji: buttonEmoji('timer'), custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown` },
				],
			},
		],
		footer: `-# ${inlineEmoji('quest')} Auto-DM on Quest Completion  ·  Developed by **@Aizen**`,
	});
}

function buildVcChannelPanel(prefix: string): ReplyPayload {
	return buildV2ContainerPanel({
		accentColor: 0x9b59b6,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('vc')} KYOKAQUESTER — PANEL VC**`,
			`-# Developed by **@Aizen**  ·  Stay AFK in VC with Live Stream 24/7`,
		].join('\n'),
		sections: [
			`Enter your Voice Channel ID via **Join VC**, then toggle **Stream On/Off**, **Mute On/Off**, or **Exit** — or use \`${prefix}vc <channel_id> stream\`.`,
		],
		actionRows: [
			{
				type: 1,
				components: [
					{
						type: 3,
						custom_id: VC_SELECT_ID,
						placeholder: '⚡ Choose a 24/7 Voice Channel option...',
						options: [
							{ label: 'Join VC & Go Live (Stream)', value: 'open_vc', emoji: buttonEmoji('vc'), description: 'Enter Voice Channel ID & start 24/7 Live Stream' },
							{ label: 'Stream On / Off', value: 'stream', emoji: buttonEmoji('stream'), description: 'Turn Go Live (op 18) ON or OFF in current VC' },
							{ label: 'Mute On / Off', value: 'mute', emoji: buttonEmoji('mute'), description: 'Mute or Unmute your mic in VC' },
							{ label: 'Deafen On / Off', value: 'deaf', emoji: buttonEmoji('deaf'), description: 'Deafen or Undeafen in VC' },
							{ label: 'Camera On / Off', value: 'video', emoji: buttonEmoji('game'), description: 'Turn VC camera flag ON or OFF' },
							{ label: 'Exit Voice Channel', value: 'leave', emoji: buttonEmoji('exit'), description: 'Disconnect from 24/7 VC' },
						],
					},
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: 'Join VC', emoji: buttonEmoji('vc'), custom_id: `${PANEL_BTN_PREFIX}open_vc` },
					{ type: 2, style: 1, label: 'Stream On/Off', emoji: buttonEmoji('stream'), custom_id: `${VC_BTN_PREFIX}stream` },
					{ type: 2, style: 2, label: 'Mute On/Off', emoji: buttonEmoji('mute'), custom_id: `${VC_BTN_PREFIX}mute` },
					{ type: 2, style: 2, label: 'Deafen', emoji: buttonEmoji('deaf'), custom_id: `${VC_BTN_PREFIX}deaf` },
					{ type: 2, style: 4, label: 'Exit', emoji: buttonEmoji('exit'), custom_id: `${VC_BTN_PREFIX}leave` },
				],
			},
		],
		footer: `-# ${inlineEmoji('vc')} Auto-Reconnect Watchdog Active  ·  Developed by **@Aizen**`,
	});
}

const BADGE_BTN_PREFIX = 'kyoka_bmax:';

function buildBadgeMaxChannelPanel(context: CommandRuntimeContext): ReplyPayload {
	const cfg = context.db.getBadgeMaxSettings();
	return buildV2ContainerPanel({
		accentColor: 0x9b59b6,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		header: [
			`**🏆 KYOKA BADGEMAXXER & HYPESQUAD**`,
			`-# Unlock Played-Games Badges & HypeSquad House — click any button below!`,
		].join('\n'),
		sections: [
			[
				`🎮 **Free Plan Batch** — Up to \`${cfg.freeGamesLimit} games\` *(Limit: \`${cfg.freeDailyRuns}/day\`)*`,
				`🔥 **500 Games Batch** — \`$${cfg.batch500Usd.toFixed(2)} USD\` *(or included w/ Premium)*`,
				`💎 **1,000 Games Max** — \`$${cfg.batch1000Usd.toFixed(2)} USD\` *(or included w/ Premium)*`,
				`💜 **HypeSquad Picker** — Switch Bravery / Brilliance / Balance instantly`,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: `🎮 ${cfg.freeGamesLimit} Games (Free)`, custom_id: `${BADGE_BTN_PREFIX}run:100` },
					{ type: 2, style: 1, label: `🔥 500 Games ($${cfg.batch500Usd.toFixed(2)})`, custom_id: `${BADGE_BTN_PREFIX}run:500` },
					{ type: 2, style: 1, label: `💎 1000 Games ($${cfg.batch1000Usd.toFixed(2)})`, custom_id: `${BADGE_BTN_PREFIX}run:1000` },
					{ type: 2, style: 2, label: '📊 My Limits', custom_id: `${BADGE_BTN_PREFIX}limits` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: '💜 Bravery', custom_id: `${BADGE_BTN_PREFIX}hs:1` },
					{ type: 2, style: 2, label: '❤️ Brilliance', custom_id: `${BADGE_BTN_PREFIX}hs:2` },
					{ type: 2, style: 2, label: '💚 Balance', custom_id: `${BADGE_BTN_PREFIX}hs:3` },
					{ type: 2, style: 4, label: '🚪 Leave HS', custom_id: `${BADGE_BTN_PREFIX}hs:0` },
				],
			},
		],
		footer: `-# 📊 Daily Quota & Audit Logs Active  ·  Developed By **Kyoka**`,
	});
}

function buildOwnerChannelPanel(context: CommandRuntimeContext): ReplyPayload {
	const cfg = context.db.getBadgeMaxSettings();
	const allowedCount = context.db.getAllowedServers().length;
	const resellersCount = context.db.getResellers().length;
	const ltc = context.db.getLtcAddress() || 'Not set';
	const freeTag = context.db.getStatusGate().requiredText || 'gg.kyoka';
	return buildV2ContainerPanel({
		accentColor: 0xf1c40f,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		header: [
			`**👑 KYOKA OWNER & ADMIN CONTROL PANEL**`,
			`-# Manage Servers, LTC, Free Gate, BadgeMaxxer Limits, Logs & Owner RPC`,
		].join('\n'),
		sections: [
			[
				`🏠 **Authorized Servers:** \`${allowedCount || 'All (Open)'}\`  ·  🤝 **Resellers:** \`${resellersCount}\``,
				`🪙 **Main LTC:** \`${ltc}\`  ·  🔓 **Free Tag:** \`${freeTag}\``,
				`⚙️ **BadgeMax Limits:** \`${cfg.freeGamesLimit} Free Games\` • \`${cfg.freeDailyRuns}/day\` • 500=\`$${cfg.batch500Usd.toFixed(2)}\` • 1000=\`$${cfg.batch1000Usd.toFixed(2)}\``,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: '🏠 Authorize Server', custom_id: `${PANEL_BTN_PREFIX}open_addserver` },
					{ type: 2, style: 1, label: '🪙 Set LTC', custom_id: `${PANEL_BTN_PREFIX}open_setltc` },
					{ type: 2, style: 1, label: '🔓 Free Tag', custom_id: `${PANEL_BTN_PREFIX}open_setfreetag` },
					{ type: 2, style: 1, label: '⚙️ Badge Limits', custom_id: `${PANEL_BTN_PREFIX}open_setbadgelimit` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: '📜 Bot Logs', custom_id: `${PANEL_BTN_PREFIX}botlogs` },
					{ type: 2, style: 2, label: '👑 Owner RPC', custom_id: `${PANEL_BTN_PREFIX}ownerrpc` },
					{ type: 2, style: 2, label: '📊 Diagnostics', custom_id: `${PANEL_BTN_PREFIX}owner_diag` },
				],
			},
		],
		footer: `-# 🔒 Restricted to Bot Owner & Admins  ·  Developed By **Kyoka**`,
	});
}

function buildBadgesChannelPanel(context?: CommandRuntimeContext): ReplyPayload {
	const cfg = context?.db.getBadgeMaxSettings() || {
		freeGamesLimit: 100,
		freeDailyRuns: 2,
		premiumDailyRuns: 20,
		batch500Usd: 0.25,
		batch1000Usd: 0.5,
	};
	return buildV2ContainerPanel({
		accentColor: 0xeb459e,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('badge')} KYOKAQUESTER — BADGE PANEL**`,
			`-# Developed by **@Aizen**  ·  Select any badge or hours/games target below`,
		].join('\n'),
		sections: [
			[
				`${inlineEmoji('timer')} **Hrs Played** — Free: \`50–100 hrs/day\` • Premium: \`200–400 hrs/day\``,
				`${inlineEmoji('stream')} **Streamer Badge** — Free: \`20–30 hrs\` • Premium: \`80–100 hrs\``,
				`${inlineEmoji('game')} **Games Tried** — Free: \`60–${cfg.freeGamesLimit} games/day\` • Premium: \`300–500+ games/day\``,
				`💜 **HypeSquad & More** — Bravery / Brilliance / Balance / Active Dev *(Live DM progress)*`,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: 'Hrs Played', emoji: buttonEmoji('timer'), custom_id: `${BADGE_BTN_PREFIX}open_hrs` },
					{ type: 2, style: 1, label: 'Streamer Badge', emoji: buttonEmoji('stream'), custom_id: `${BADGE_BTN_PREFIX}open_streamer` },
					{ type: 2, style: 3, label: 'Games Tried', emoji: buttonEmoji('game'), custom_id: `${BADGE_BTN_PREFIX}open_custom` },
					{ type: 2, style: 2, label: 'My Badges', emoji: buttonEmoji('badge'), custom_id: `${PANEL_BTN_PREFIX}check_badges` },
					{ type: 2, style: 2, label: 'My Limits', emoji: buttonEmoji('history'), custom_id: `${BADGE_BTN_PREFIX}limits` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: `${cfg.freeGamesLimit} (Free)`, emoji: buttonEmoji('game'), custom_id: `${BADGE_BTN_PREFIX}run:100` },
					{ type: 2, style: 1, label: '250 Games', emoji: buttonEmoji('star'), custom_id: `${BADGE_BTN_PREFIX}run:250` },
					{ type: 2, style: 1, label: `500 ($${cfg.batch500Usd.toFixed(2)})`, emoji: buttonEmoji('fire'), custom_id: `${BADGE_BTN_PREFIX}run:500` },
					{ type: 2, style: 1, label: `1000 ($${cfg.batch1000Usd.toFixed(2)})`, emoji: buttonEmoji('store'), custom_id: `${BADGE_BTN_PREFIX}run:1000` },
					{ type: 2, style: 1, label: '1500 Max', emoji: buttonEmoji('crown'), custom_id: `${BADGE_BTN_PREFIX}run:1500` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: 'Bravery', emoji: { name: '💜' }, custom_id: `${BADGE_BTN_PREFIX}hs:1` },
					{ type: 2, style: 2, label: 'Brilliance', emoji: { name: '❤️' }, custom_id: `${BADGE_BTN_PREFIX}hs:2` },
					{ type: 2, style: 2, label: 'Balance', emoji: { name: '💚' }, custom_id: `${BADGE_BTN_PREFIX}hs:3` },
					{ type: 2, style: 4, label: 'Leave HS', emoji: buttonEmoji('exit'), custom_id: `${BADGE_BTN_PREFIX}hs:0` },
					{ type: 2, style: 2, label: 'Active Dev', emoji: buttonEmoji('owner'), custom_id: `${BADGE_BTN_PREFIX}activedev` },
				],
			},
		],
		footer: `-# ${inlineEmoji('badge')} Live DM Progress Active  ·  Developed by **@Aizen**`,
	});
}

function buildLinkChannelPanel(): ReplyPayload {
	return buildV2ContainerPanel({
		accentColor: 0x1abc9c,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		header: [
			`**🔐 KYOKA ACCOUNT LINK PANEL**`,
			`-# Link once — AES-256-GCM encrypted & persisted in Supabase`,
		].join('\n'),
		sections: [
			`Required for **Auto Quests**, **User RPC**, and **24/7 Voice Streaming**. Your token is stored encrypted and remembered across restarts.`,
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: '🔗 Link Token', custom_id: `${PANEL_BTN_PREFIX}open_link` },
					{ type: 2, style: 4, label: '🔓 Unlink Token', custom_id: `${PANEL_BTN_PREFIX}unlink` },
					{ type: 2, style: 2, label: '💰 My Balance', custom_id: `${PANEL_BTN_PREFIX}balance` },
				],
			},
		],
		footer: `-# 🔒 End-to-End Encrypted Storage  ·  Developed By **Kyoka**`,
	});
}

function buildStoreChannelPanel(prefix: string): ReplyPayload {
	return buildV2ContainerPanel({
		accentColor: 0x5865f2,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('store')} KYOKAQUESTER — STORE**`,
			`-# Developed by **@Aizen**  ·  Instant Ticket Checkout & DM Key Delivery`,
		].join('\n'),
		sections: [
			[
				`${inlineEmoji('claim')} **Free Access (24h)** — Keep status tag to get 24hrs access`,
				`${inlineEmoji('fire')} **7 Days — $0.30** — Opens private LTC ticket -> verified -> Key in DM`,
				`${inlineEmoji('crown')} **1 Month — $0.50** — Opens private LTC ticket -> verified -> 30-day Key in DM`,
				`${inlineEmoji('key')} **Redeem Key** — Already have a key? Redeem & stack days! (\`${prefix}redeem\`)`,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: 'Free Access', emoji: buttonEmoji('claim'), custom_id: `${BUY_BTN_PREFIX}free` },
					{ type: 2, style: 1, label: '7 Days ($0.30)', emoji: buttonEmoji('ticket'), custom_id: `${BUY_BTN_PREFIX}prem_7d` },
					{ type: 2, style: 1, label: '1m ($0.50)', emoji: buttonEmoji('crown'), custom_id: `${BUY_BTN_PREFIX}prem_30d` },
					{ type: 2, style: 2, label: 'Redeem Key', emoji: buttonEmoji('key'), custom_id: `${PANEL_BTN_PREFIX}open_redeem` },
				],
			},
			{
				type: 1,
				components: [
					{ type: 2, style: 2, label: 'Deposit Wallet', emoji: buttonEmoji('wallet'), custom_id: `${PANEL_BTN_PREFIX}deposit` },
					{ type: 2, style: 2, label: 'My Balance', emoji: buttonEmoji('ltc'), custom_id: `${PANEL_BTN_PREFIX}balance` },
				],
			},
		],
		footer: `-# ${inlineEmoji('ticket')} Private Ticket Checkout & Stackable Keys  ·  Developed by **@Aizen**`,
	});
}

async function handlePanel(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const subAction = String(inv.args.action || '').trim().toLowerCase();

	if (subAction === 'open_link' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_LINK,
			title: 'Link Your Discord Account (Encrypted)',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'token',
							label: 'Discord User Token (stored encrypted in DB)',
							style: 1,
							required: true,
							placeholder: 'Paste your Discord user token here...',
						},
					],
				},
			],
		});
		return;
	}

	if (subAction === 'open_redeem' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_REDEEM,
			title: 'Redeem License Key (1-Time Use)',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'key',
							label: 'License Key (KYOKA-FREE-... or KYOKA-PREM-...)',
							style: 1,
							required: true,
							placeholder: 'KYOKA-PREM-XXXX-XXXX',
						},
					],
				},
			],
		});
		return;
	}

	if (subAction === 'open_vc' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_VC,
			title: 'Join Voice Channel & Live Stream 24/7',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'channel_id',
							label: 'Voice Channel ID',
							style: 1,
							required: true,
							placeholder: 'Right-click Voice Channel -> Copy Channel ID',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'stream',
							label: 'Go Live / Stream in VC? (yes or no)',
							style: 1,
							required: false,
							value: 'yes',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'mute',
							label: 'Self-Mute? (yes or no)',
							style: 1,
							required: false,
							value: 'no',
						},
					],
				},
			],
		});
		return;
	}

	if (subAction === 'open_badges' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_BADGES,
			title: 'Check Discord User Badges',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'user',
							label: 'Discord User ID (or leave blank for yourself)',
							style: 1,
							required: false,
							placeholder: 'e.g. 1505515188991033409',
						},
					],
				},
			],
		});
		return;
	}
	if (subAction === 'quest_history') {
		const recent = context.db.getRecentQuests(12);
		const lines =
			recent.length > 0
				? recent
						.map((q) => {
							const icon =
								q.status === 'completed'
									? '✅'
									: q.status === 'failed'
										? '❌'
										: q.status === 'in_progress'
											? '⏳'
											: '📌';
							return `${icon} **${q.quest_name}** (\`${q.app_name}\`) — \`${q.status}\``;
						})
						.join('\n')
				: '_No quest history recorded yet. Click **Quests (1x)** or **Scan & Rewards** to begin!_';
		await res.reply(
			buildV2ContainerPanel({
				ephemeral: true,
				accentColor: 0x57f287,
				header: `**${inlineEmoji('history')} QUEST COMPLETION HISTORY**\n-# Last ${recent.length} quest(s) recorded in database`,
				sections: [lines],
				footer: `-# ${inlineEmoji('quest')} Kyokaquester  ·  Developed by **@Aizen**`,
			}),
		);
		return;
	}
	if (subAction === 'check_badges') {
		await handleBadges(inv, res, context, client);
		return;
	}
	if (subAction === 'unlink') {
		await handleRemoveToken(inv, res, context);
		return;
	}
	if (subAction === 'deposit') {
		await handleDeposit(inv, res, context, client);
		return;
	}
	if (subAction === 'balance') {
		await handleBalance(inv, res, context);
		return;
	}
	if (subAction === 'open_rpc') {
		await res.reply({ ...buildRpcStudioPayload(defaultRpcConfig(), prefix), ephemeral: true });
		return;
	}
	if (subAction === 'open_buy') {
		await res.reply({ ...buildStoreChannelPanel(prefix), ephemeral: true });
		return;
	}
	if (subAction === 'open_badgemax') {
		await res.reply({ ...buildBadgeMaxChannelPanel(context), ephemeral: true });
		return;
	}
	if (subAction === 'botlogs') {
		await handleBotLogs(inv, res, context);
		return;
	}
	if (subAction === 'ownerrpc') {
		await handleOwnerRpc(inv, res, context, client);
		return;
	}
	if (subAction === 'owner_diag') {
		await handleOwner({ ...inv, args: { action: 'status' } }, res, context);
		return;
	}
	if (subAction === 'open_addserver' && res.showModal) {
		if (!isBotOwner(inv.caller.id, context)) {
			await res.reply({ ephemeral: true, content: '👑 Owner-only action.' });
			return;
		}
		await res.showModal({
			custom_id: MODAL_ID_ADD_SERVER,
			title: 'Authorize Discord Server ID',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'server_id',
							label: 'Server (Guild) ID to Authorize',
							style: 1,
							required: true,
							placeholder: 'e.g. 123456789012345678',
						},
					],
				},
			],
		});
		return;
	}
	if (subAction === 'open_setltc' && res.showModal) {
		if (!isBotOwner(inv.caller.id, context)) {
			await res.reply({ ephemeral: true, content: '👑 Owner-only action.' });
			return;
		}
		await res.showModal({
			custom_id: MODAL_ID_SET_LTC,
			title: 'Set Main Litecoin (LTC) Address',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'address',
							label: 'Litecoin (LTC) Payout Address',
							style: 1,
							required: true,
							placeholder: 'ltc1q... or L...',
						},
					],
				},
			],
		});
		return;
	}
	if (subAction === 'open_setfreetag' && res.showModal) {
		if (!isBotAdmin(inv.caller.id, context)) {
			await res.reply({ ephemeral: true, content: '👑 Owner/Admin-only action.' });
			return;
		}
		await res.showModal({
			custom_id: MODAL_ID_SET_FREE_TAG,
			title: 'Set Free 24h Status/Bio Requirement',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'tag',
							label: 'Required Status Tag (e.g. .gg/kyoka)',
							style: 1,
							required: true,
							placeholder: '.gg/yourserver',
						},
					],
				},
			],
		});
		return;
	}
	if (subAction === 'open_setbadgelimit' && res.showModal) {
		if (!isBotOwner(inv.caller.id, context)) {
			await res.reply({ ephemeral: true, content: '👑 Owner-only action.' });
			return;
		}
		await res.showModal({
			custom_id: MODAL_ID_SET_BADGE_LIMIT,
			title: 'Customize BadgeMaxxer Limits & Prices',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'free_games',
							label: 'Free Games Cap (default 100)',
							style: 1,
							required: false,
							placeholder: '100',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'daily_limit',
							label: 'Daily Runs Limit (default 2)',
							style: 1,
							required: false,
							placeholder: '2',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'batch_500',
							label: '500 Games Batch Price USD (default 0.25)',
							style: 1,
							required: false,
							placeholder: '0.25',
						},
					],
				},
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'batch_1000',
							label: '1000 Games Batch Price USD (default 0.50)',
							style: 1,
							required: false,
							placeholder: '0.50',
						},
					],
				},
			],
		});
		return;
	}

	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can deploy channel panels.',
		});
		return;
	}

	const panelType = String(inv.args.type || 'hub').trim().toLowerCase();
	const targetChannelId = extractDiscordId(inv.args.channel) || inv.channelId;

	const payloads: ReplyPayload[] = [];
	if (panelType === 'hub' || panelType === 'master') {
		payloads.push(buildMasterHubPanel());
	}
	if (panelType === 'rpc' || panelType === 'all') {
		payloads.push(buildRpcStudioPayload(defaultRpcConfig(), prefix));
	}
	if (panelType === 'quests' || panelType === 'all') {
		payloads.push(buildQuestsChannelPanel());
	}
	if (panelType === 'vc' || panelType === 'all') {
		payloads.push(buildVcChannelPanel(prefix));
	}
	if (panelType === 'buy' || panelType === 'store' || panelType === 'all') {
		payloads.push(buildStoreChannelPanel(prefix));
	}
	if (panelType === 'link' || panelType === 'all') {
		payloads.push(buildLinkChannelPanel());
	}
	if (panelType === 'badges' || panelType === 'badge' || panelType === 'all') {
		payloads.push(buildBadgesChannelPanel(context));
	}
	if (panelType === 'badgemax' || panelType === 'all') {
		payloads.push(buildBadgeMaxChannelPanel(context));
	}
	if (panelType === 'owner') {
		payloads.push(buildOwnerChannelPanel(context));
	}

	if (payloads.length === 0) {
		await res.reply({
			ephemeral: true,
			content: `Unknown panel type \`${panelType}\`. Choose: \`rpc\`, \`quests\`, \`vc\`, \`buy\`, \`link\`, or \`all\`.`,
		});
		return;
	}

	if (inv.source === 'slash') {
		await res.defer(true);
	}

	try {
		if (client?.api?.channels?.createMessage) {
			for (const p of payloads) {
				await client.api.channels.createMessage(targetChannelId, p);
			}
			await res.reply({
				ephemeral: true,
				content: `✅ Deployed **${payloads.length}** interactive panel(s) (\`${panelType}\`) into <#${targetChannelId}>!`,
			});
			return;
		}
	} catch (err: any) {
		await res.reply({
			ephemeral: true,
			content: `❌ Could not post panel to <#${targetChannelId}>: ${err?.message || String(err)}`,
		});
		return;
	}

	await res.reply(payloads[0]);
}

async function handleKeygate(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can toggle the key system.',
		});
		return;
	}
	const raw = String(inv.args.mode || inv.args.value || '').trim().toLowerCase();
	if (raw !== 'on' && raw !== 'off' && raw !== 'true' && raw !== 'false') {
		const cur = context.db.isKeyGateEnabled();
		await res.reply({
			ephemeral: true,
			content: `🔐 License Key System is currently **${cur ? 'ON' : 'OFF'}**. Use \`/keygate mode:on\` or \`/keygate mode:off\`.`,
		});
		return;
	}
	const enabled = raw === 'on' || raw === 'true';
	context.db.setKeyGateEnabled(enabled);
	await res.reply({
		ephemeral: true,
		content: enabled
			? '🔐 License Key System is now **ON** (requires Free status tag / key or Premium).'
			: '🔓 License Key System is now **OFF** (all linked accounts have unlimited access!).',
	});
}

async function handleOffsecurity(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can run `/offsecurity`.',
		});
		return;
	}
	const raw = String(inv.args.mode || 'off').trim().toLowerCase();
	if (raw === 'on' || raw === 'true') {
		context.db.setKeyGateEnabled(true);
		await res.reply({
			ephemeral: true,
			content: '🔐 **Security Gate Re-Enabled!** Key/Status requirements are active again.',
		});
		return;
	}

	context.db.setKeyGateEnabled(false);
	const curGate = context.db.getStatusGate();
	if (curGate.enabled) {
		context.db.setStatusGate({ ...curGate, enabled: false });
	}
	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: '🔓 All Security Disabled — Open Access Mode',
				color: 0x57f287,
				description:
					'┏ **License Key Gate:** `OFF`\n' +
					'┣ **Status / Bio Gate:** `OFF`\n' +
					'┗ **Access:** Everyone can now use **Quests (Run All)**, **User RPC**, and **24/7 VC Stream** freely!',
			},
		],
	});
}

async function handleSetLimit(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can change the concurrency limit.',
		});
		return;
	}
	const rawLimit = Number(inv.args.limit);
	if (!Number.isFinite(rawLimit) || rawLimit < 1) {
		const cur = context.db.getConcurrencyLimit();
		await res.reply({
			ephemeral: true,
			content: `⚡ Current simultaneous account limit: **${cur}** (0 cooldown). Use \`/setlimit limit:500\` (1–2000).`,
		});
		return;
	}
	const updated = context.db.setConcurrencyLimit(rawLimit);
	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: '⚡ Concurrency Limit Updated',
				color: 0x57f287,
				description:
					`┏ **Simultaneous Accounts:** \`${updated}\`\n` +
					`┣ **Cooldown:** \`0ms (Disabled)\`\n` +
					`┗ Bot will process up to **${updated}** accounts at the exact same time!`,
			},
		],
	});
}

function parseFreeForAllDurationMs(raw: string): number | 'forever' | 'off' | null {
	const s = raw.trim().toLowerCase().replace(/\s+/g, '');
	if (!s) return null;
	if (s === 'off' || s === 'stop' || s === 'disable' || s === '0') return 'off';
	if (s === 'forever' || s === 'unlimited' || s === 'on') return 'forever';
	const m = s.match(/^(\d+(?:\.\d+)?)(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks|mo|month|months)$/);
	if (!m) return null;
	const num = parseFloat(m[1]);
	const unit = m[2];
	if (!Number.isFinite(num) || num <= 0) return null;
	if (unit.startsWith('m') && !unit.startsWith('mo')) return Math.round(num * 60_000);
	if (unit.startsWith('h')) return Math.round(num * 3600_000);
	if (unit.startsWith('d')) return Math.round(num * 86_400_000);
	if (unit.startsWith('w')) return Math.round(num * 7 * 86_400_000);
	if (unit.startsWith('mo')) return Math.round(num * 30 * 86_400_000);
	return null;
}

async function handleFreeForAll(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can run `/freeforall`.',
		});
		return;
	}
	const raw = String(inv.args.duration || '').trim();
	if (!raw) {
		const active = context.db.isFreeForAllActive();
		const until = context.db.getFreeForAllUntil();
		await res.reply({
			ephemeral: true,
			content: active
				? `🎉 **Free-For-All is ACTIVE** (${until === 'forever' ? 'Forever' : `until <t:${Math.floor(new Date(until!).getTime() / 1000)}:F>`}). Use \`/freeforall duration:off\` to end early.`
				: 'Use `/freeforall duration:1day` (e.g. `30m`, `12h`, `1day`, `1week`, `forever`, or `off`).',
		});
		return;
	}

	const parsed = parseFreeForAllDurationMs(raw);
	if (parsed === null) {
		await res.reply({
			ephemeral: true,
			content: `Invalid duration \`${raw}\`. Examples: \`30m\`, \`12h\`, \`1day\`, \`7d\`, \`forever\`, \`off\`.`,
		});
		return;
	}

	if (parsed === 'off') {
		context.db.setFreeForAll(null);
		await res.reply({
			ephemeral: true,
			content: '🔒 **Free-For-All ended.** Normal key/status access rules resumed.',
		});
		return;
	}

	if (parsed === 'forever') {
		context.db.setFreeForAll('forever');
		await res.reply({
			embeds: [
				{
					title: '🎉 Free-For-All Unlocked (Unlimited)!',
					color: 0x57f287,
					description: 'Everyone now has **full Premium access** (Quests, Run All, RPC & 24/7 VC Stream) with no key required!',
				},
			],
		});
		return;
	}

	const expiresAt = new Date(Date.now() + parsed).toISOString();
	const ts = Math.floor(new Date(expiresAt).getTime() / 1000);
	context.db.setFreeForAll(expiresAt);
	await res.reply({
		embeds: [
			{
				title: `🎉 Free-For-All Active (${raw})!`,
				color: 0x57f287,
				description:
					`Everyone now has **full Premium access** (Quests, Run All, RPC & 24/7 VC Stream)!\n` +
					`**Expires:** <t:${ts}:F> (<t:${ts}:R>)`,
			},
		],
	});
}

function formatPlanBadge(userId: string, context: CommandRuntimeContext): string {
	if (isBotOwner(userId, context)) return '👑 **OWNER** (Unlimited)';
	if (isBotAdmin(userId, context)) return '🛡️ **ADMIN** (Unlimited)';
	if (context.db.isFreeForAllActive()) return '🎉 **FREE-FOR-ALL** (Premium)';
	const sub = context.db.getUserSubscription(userId);
	if (sub && sub.active && sub.plan === 'premium') {
		const ts = Math.floor(new Date(sub.expires_at).getTime() / 1000);
		return `👑 **PREMIUM** (expires <t:${ts}:R>)`;
	}
	if (sub && sub.active && sub.plan === 'free') {
		return '🎁 **FREE PLAN** (1 quest at a time)';
	}
	return context.db.isKeyGateEnabled() ? '🔒 **NO PLAN** (Free tag / Buy)' : '⚡ **OPEN**';
}

async function handleFreeAccess24(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can configure `*freeaccess24`.',
		});
		return;
	}
	const tag = String(inv.args.tag || '').trim();
	if (!tag) {
		const cur = context.db.getStatusGate().requiredText || 'gg.kyoka';
		await res.reply({
			ephemeral: true,
			content: `🎁 Current Free Access status tag: \`${cur}\`. Usage: \`/freeaccess24 tag:gg.kyoka\``,
		});
		return;
	}
	const curGate = context.db.getStatusGate();
	context.db.setStatusGate({
		...curGate,
		enabled: true,
		requiredText: tag,
		matchScope: 'both',
	});
	context.db.setKeyGateEnabled(true);
	await res.reply({
		embeds: [
			{
				title: '🎁 Free Access Status Rule Updated',
				color: 0x57f287,
				description:
					`┏ **Required Status/Bio Tag:** \`${tag}\`\n` +
					`┣ **Free Plan Rule:** Users keeping \`${tag}\` can run **1 quest at a time** + RPC & VC\n` +
					`┗ **Premium Rule:** Paid keys ($0.50/wk • $0.80/mo) unlock **Run All Quests**!`,
			},
		],
	});
}

async function handleMyAccOnline(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	if (!tokenInfo) {
		await res.reply({
			ephemeral: true,
			content: `🔗 Link your Discord account first using \`/link\` (or click **🔗 Link Account**), then run \`/myacconline\`!`,
		});
		return;
	}

	const rawDur = String(inv.args.duration || '7days').trim();
	const parsed = parseFreeForAllDurationMs(rawDur);
	if (parsed === 'off') {
		const next: KeepOnlineConfig = {
			enabled: false,
			status: 'online',
			expiresAt: new Date(0).toISOString(),
			updatedAt: new Date().toISOString(),
		};
		context.db.setUserKeepOnline(inv.caller.id, next);
		if (context.applyKeepOnline) {
			await context.applyKeepOnline(next, inv.caller.id).catch(() => {});
		}
		await res.reply({
			ephemeral: true,
			content: '🔴 Stopped 24/7 Keep-Online mode for your account.',
		});
		return;
	}

	const durationMs =
		typeof parsed === 'number' && parsed > 0
			? parsed
			: 7 * 86_400_000;
	const rawStatus = String(inv.args.status || 'online').trim().toLowerCase();
	const status: 'online' | 'idle' | 'dnd' =
		rawStatus === 'dnd' ? 'dnd' : rawStatus === 'idle' ? 'idle' : 'online';
	const expiresAt = new Date(Date.now() + durationMs).toISOString();
	const ts = Math.floor(new Date(expiresAt).getTime() / 1000);

	const cfg: KeepOnlineConfig = {
		enabled: true,
		status,
		expiresAt,
		updatedAt: new Date().toISOString(),
	};
	context.db.setUserKeepOnline(inv.caller.id, cfg);

	if (inv.source === 'slash' || inv.source === 'button') {
		await res.defer(true);
	}

	if (context.applyKeepOnline) {
		try {
			await context.applyKeepOnline(cfg, inv.caller.id);
		} catch (err: any) {
			await res.reply({
				ephemeral: true,
				content: `Saved Keep-Online config, but failed to connect Gateway: ${err?.message || String(err)}`,
			});
			return;
		}
	}

	await res.reply({
		ephemeral: true,
		embeds: [
			{
				title: '🟢 24/7 Account Online Active!',
				color: 0x57f287,
				description:
					`Your account (<@${inv.caller.id}>) will stay **${status.toUpperCase()}** 24/7 even when your phone/PC is offline!\n` +
					`• **Active Until:** <t:${ts}:F> (<t:${ts}:R>)\n` +
					`• **Turn Off Anytime:** \`${prefix}myacconline off\``,
			},
		],
	});
}

export function getDiscordBadges(flags: number): string[] {
	const badges: string[] = [];
	if ((flags & 1) === 1) badges.push('🛡️ Discord Staff');
	if ((flags & 2) === 2) badges.push('🤝 Partnered Server Owner');
	if ((flags & 4) === 4) badges.push('🎪 HypeSquad Events');
	if ((flags & 8) === 8) badges.push('🐛 Bug Hunter (Level 1)');
	if ((flags & 64) === 64) badges.push('💜 HypeSquad Bravery');
	if ((flags & 128) === 128) badges.push('❤️ HypeSquad Brilliance');
	if ((flags & 256) === 256) badges.push('💚 HypeSquad Balance');
	if ((flags & 512) === 512) badges.push('⭐ Early Supporter');
	if ((flags & 16384) === 16384) badges.push('🏆 Bug Hunter (Level 2)');
	if ((flags & 65536) === 65536) badges.push('🤖 Verified Bot');
	if ((flags & 131072) === 131072) badges.push('👨‍💻 Early Verified Bot Developer');
	if ((flags & 4194304) === 4194304) badges.push('⚡ Active Developer');
	return badges;
}

async function handleBadges(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const targetId = extractDiscordId(inv.args.user) || inv.caller.id;
	if (inv.source === 'slash' || inv.source === 'button' || inv.source === 'modal') {
		await res.defer(true);
	}
	let username = inv.caller.id === targetId ? inv.caller.username : targetId;
	let flags = 0;
	let avatarUrl: string | undefined;

	if (client?.api?.users?.get) {
		try {
			const u = await client.api.users.get(targetId);
			if (u) {
				username = u.global_name || u.username || username;
				flags = Number(u.public_flags ?? u.flags ?? 0);
				if (u.avatar) {
					avatarUrl = `https://cdn.discordapp.com/avatars/${targetId}/${u.avatar}.png?size=256`;
				}
			}
		} catch {
			// Fall back to default flags
		}
	}

	const badges = getDiscordBadges(flags);
	await res.reply({
		embeds: [
			{
				title: `🏅 Discord Badges — ${username}`,
				color: 0xf1c40f,
				...(avatarUrl ? { thumbnail: { url: avatarUrl } } : {}),
				description:
					`**User:** <@${targetId}> (\`${targetId}\`)\n` +
					`**Kyoka Plan:** ${formatPlanBadge(targetId, context)}\n` +
					`**Flags Bitmask:** \`${flags}\``,
				fields: [
					{
						name: `✨ Profile Badges (${badges.length})`,
						value: badges.length ? badges.join('\n') : '_No public Discord badges_',
						inline: false,
					},
				],
			},
		],
	});
}

async function handleHca(
	_inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const categories: CommandCategory[] = [
		'Quests & Rewards',
		'RPC & Presence',
		'Store & Crypto',
		'Account & Tokens',
		'Utility & Status',
		'Owner Only',
	];
	const fields = categories
		.map((cat) => {
			const cmds = COMMAND_DOCS.filter((c) => c.category === cat);
			if (cmds.length === 0) return null;
			const lines = cmds.map(
				(c) => `• \`/${c.name}\` (\`${prefix}${c.name}\`) — ${c.summary}`,
			);
			const val = lines.join('\n').slice(0, 1020);
			return { name: `📌 ${cat} (${cmds.length})`, value: val, inline: false };
		})
		.filter((f): f is { name: string; value: string; inline: false } => Boolean(f));

	await res.reply({
		embeds: [
			{
				title: `📜 All Kyoka Quest Commands (${COMMAND_DOCS.length} Commands)`,
				color: 0x5865f2,
				description: `Prefix: \`${prefix}\` or \`/\` slash commands. Every command and its function:`,
				fields,
				footer: { text: `Use /help or ${prefix}help for interactive module explorer` },
			},
		],
	});
}

async function handleAllowServer(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can manage allowed servers.',
		});
		return;
	}
	const action = String(inv.args.action || 'add').trim().toLowerCase();
	const serverId = extractDiscordId(inv.args.server_id || inv.guildId || '');
	if (action === 'add' && serverId) {
		context.db.addAllowedServer(serverId);
		await context.db.flushPostgres();
		await res.reply({
			ephemeral: true,
			content: `✅ Server \`${serverId}\` added to **Allowed Servers**! Bot will auto-leave any server not on this list.`,
		});
		return;
	}
	if (action === 'remove' && serverId) {
		context.db.removeAllowedServer(serverId);
		await context.db.flushPostgres();
		await res.reply({
			ephemeral: true,
			content: `🗑️ Removed server \`${serverId}\` from **Allowed Servers**.`,
		});
		return;
	}
	const list = context.db.getAllowedServers();
	await res.reply({
		ephemeral: true,
		content: `🛡️ **Allowed Servers (${list.length}):** ${list.length ? list.map((id) => `\`${id}\``).join(', ') : 'All servers allowed (none added yet)'}.`,
	});
}

async function handleAddReseller(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can add or remove Resellers.',
		});
		return;
	}
	const action = String(inv.args.action || 'add').trim().toLowerCase();
	const targetId = extractDiscordId(inv.args.user || inv.args.value || '');
	if (action === 'add' && targetId) {
		context.db.addReseller(targetId);
		await context.db.flushPostgres();
		await res.reply({
			ephemeral: true,
			content: `🏪 Added <@${targetId}> (\`${targetId}\`) as **Bot Reseller** (saved in database — can use \`/resellerpannel\` & \`/genkeys\`).`,
		});
		return;
	}
	if (action === 'remove' && targetId) {
		context.db.removeReseller(targetId);
		await context.db.flushPostgres();
		await res.reply({
			ephemeral: true,
			content: `Removed <@${targetId}> (\`${targetId}\`) from **Bot Resellers**.`,
		});
		return;
	}
	const list = context.db.getResellers();
	await res.reply({
		ephemeral: true,
		content: `🏪 **Resellers (${list.length}):** ${list.length ? list.map((id) => `<@${id}> (\`${id}\`)`).join(', ') : 'None yet'}.`,
	});
}

async function handleLtc(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 **Owner Only:** Only the Bot Owner can set the main LTC address.',
		});
		return;
	}
	const addr = String(inv.args.address || '').trim();
	if (!addr) {
		const cur = context.db.getLtcAddress();
		await res.reply({
			ephemeral: true,
			content: cur ? `🪙 Current LTC Address: \`${cur}\`` : 'Usage: `*ltc <your_ltc_address>`',
		});
		return;
	}
	context.db.setLtcAddress(addr);
	await context.db.flushPostgres();
	await res.reply({
		ephemeral: true,
		content: `🪙 Saved LTC payout address: \`${addr}\` (persisted in database!).`,
	});
}

async function handleResellerPanel(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context) && !context.db.isReseller(inv.caller.id)) {
		await res.reply({
			ephemeral: true,
			content: '🏪 Only **Bot Owner**, **Bot Admins**, and authorized **Resellers** (`*addreseller @user`) can deploy `/resellerpannel`.',
		});
		return;
	}

	const guildId = inv.guildId || 'global';
	const existing = context.db.getResellerConfig(guildId);
	const price1m = Number.isFinite(Number(inv.args.price_1m)) && Number(inv.args.price_1m) > 0
		? Number(inv.args.price_1m)
		: existing?.price1mUsd ?? 0.5;
	const price7d = Number.isFinite(Number(inv.args.price_7d)) && Number(inv.args.price_7d) > 0
		? Number(inv.args.price_7d)
		: existing?.price7dUsd ?? 0.3;
	const freeTag = String(inv.args.free_tag || existing?.freeTag || context.db.getStatusGate().requiredText || 'gg.kyoka').trim();
	const ltcAddress = String(inv.args.ltc_address || existing?.ltcAddress || context.db.getLtcAddress()).trim();
	const botName = String(inv.args.bot_name || existing?.botName || 'Kyokaquester Store').trim();
	const mediaUrl = String(inv.args.media_url || existing?.mediaUrl || getPublicAssetUrl('kyoka-banner.jpg')).trim();

	let serverName = existing?.serverName || (guildId === 'global' ? 'Official Store' : `Server ${guildId}`);
	if (guildId !== 'global' && client?.api?.guilds?.get) {
		try {
			const g = await client.api.guilds.get(guildId);
			if (g?.name) serverName = String(g.name);
		} catch {
			// keep fallback serverName
		}
	}

	context.db.setResellerConfig({
		guildId,
		ownerId: inv.caller.id,
		price1mUsd: price1m,
		price7dUsd: price7d,
		freeTag,
		ltcAddress,
		botName,
		mediaUrl,
		serverName,
		updatedAt: new Date().toISOString(),
	});
	await context.db.flushPostgres();

	const panelPayload: ReplyPayload = buildV2ContainerPanel({
		accentColor: 0xe67e22,
		thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
		bannerUrl: /^https?:\/\//i.test(mediaUrl) ? mediaUrl : getPublicAssetUrl('kyoka-banner.jpg'),
		header: [
			`**${inlineEmoji('reseller')} ${botName.toUpperCase()}**`,
			`-# Server: **${serverName}**  ·  Replies & Tickets are private!`,
		].join('\n'),
		sections: [
			[
				`${inlineEmoji('claim')} **Free 24hrs** — Keep \`${freeTag}\` in Status/Bio *(1 quest at a time)*`,
				`${inlineEmoji('fire')} **7 Days** — \`$${price7d.toFixed(2)}\` *(Opens private ticket w/ Reseller LTC)*`,
				`${inlineEmoji('crown')} **30 Days** — \`$${price1m.toFixed(2)}\` *(Opens private ticket w/ Reseller LTC)*`,
				`${inlineEmoji('ltc')} **Reseller LTC:** \`${ltcAddress || 'Ask server reseller'}\``,
			].join('\n'),
		],
		actionRows: [
			{
				type: 1,
				components: [
					{ type: 2, style: 3, label: `Free 24hrs (${freeTag})`, emoji: buttonEmoji('claim'), custom_id: `${BUY_BTN_PREFIX}free` },
					{ type: 2, style: 1, label: `7 Days ($${price7d.toFixed(2)})`, emoji: buttonEmoji('ticket'), custom_id: `${BUY_BTN_PREFIX}prem_7d` },
					{ type: 2, style: 1, label: `30 Days ($${price1m.toFixed(2)})`, emoji: buttonEmoji('crown'), custom_id: `${BUY_BTN_PREFIX}prem_30d` },
					{ type: 2, style: 2, label: 'Redeem Key', emoji: buttonEmoji('key'), custom_id: `${PANEL_BTN_PREFIX}open_redeem` },
				],
			},
		],
		footer: `-# ${inlineEmoji('ticket')} Server-Specific Reseller Store  ·  Developed by **@Aizen**`,
	});

	const targetChan = extractDiscordId(inv.args.channel) || inv.channelId;
	if (client?.api?.channels?.createMessage && inv.source === 'slash') {
		await res.defer(true);
		await client.api.channels.createMessage(targetChan, panelPayload);
		await res.reply({
			ephemeral: true,
			content: `✅ Deployed Reseller Panel in <#${targetChan}> (` +
				`1M: \`$${price1m.toFixed(2)}\` • 7D: \`$${price7d.toFixed(2)}\` • Free: \`${freeTag}\` • LTC: \`${ltcAddress || 'default'}\`)!`,
		});
		return;
	}
	await res.reply(panelPayload);
}

async function handleTicket(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const prefix = context.db.getPrefix();
	const rawAction = String(inv.args.action || 'open').trim().toLowerCase();

	if (rawAction.startsWith('approve:')) {
		const parts = rawAction.split(':');
		const buyerId = parts[1] || '';
		const tag = parts[2] === '30d' ? '30d' : '7d';
		const resellerCfg = inv.guildId ? context.db.getResellerConfig(inv.guildId) : null;
		const isAuthorized =
			isBotAdmin(inv.caller.id, context) ||
			(resellerCfg && resellerCfg.ownerId === inv.caller.id) ||
			context.db.isReseller(inv.caller.id);
		if (!isAuthorized) {
			await res.reply({
				ephemeral: true,
				content: '👑 Only **Bot Owner**, **Bot Admins**, or the **Server Reseller** can approve & send keys.',
			});
			return;
		}
		if (inv.source === 'button' || inv.source === 'slash') {
			await res.defer(true);
		}
		const planKey = tag === '30d' ? 'premium_30d' : 'premium_7d';
		const key = context.db.createLicenseKey({
			plan: planKey,
			createdBy: inv.caller.id,
			txRef: `ticket-approved:${inv.caller.id}:${Date.now()}`,
		});
		context.db.updateTicket(inv.channelId, {
			status: 'paid',
			keyCode: key.key_code,
		});
		let dmed = false;
		if (buyerId && client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
			try {
				const dm = await client.api.users.createDM(buyerId);
				if (dm?.id) {
					await client.api.channels.createMessage(dm.id, {
						content:
							`🎉 **Payment Approved by <@${inv.caller.id}>!**\n` +
							`🔑 **Tap/Copy your 1-time ${PLAN_PRICING[planKey].label} Key:**\n\`\`\`\n${key.key_code}\n\`\`\`\n` +
							`Redeem it with \`/redeem key:${key.key_code}\` or click **Redeem Key** on the Store panel!`,
					});
					dmed = true;
				}
			} catch {
				dmed = false;
			}
		}
		await res.reply({
			ephemeral: true,
			content:
				`✅ **Approved!** Generated key \`${key.key_code}\` for <@${buyerId || inv.caller.id}>.\n` +
				(dmed ? '📬 Key delivered to buyer DMs!' : '⚠️ Buyer DMs are closed — share the key with them in this ticket.'),
		});
		return;
	}

	if (rawAction === 'close') {
		const ticket = context.db.getTicket(inv.channelId);
		const isAuthorized =
			isBotAdmin(inv.caller.id, context) ||
			context.db.isReseller(inv.caller.id) ||
			(ticket && ticket.userId === inv.caller.id);
		if (!ticket && !isBotAdmin(inv.caller.id, context)) {
			await res.reply({
				ephemeral: true,
				content: '❌ Run `/ticket close` inside a ticket thread.',
			});
			return;
		}
		if (!isAuthorized) {
			await res.reply({
				ephemeral: true,
				content: '🔒 Only the ticket owner, Reseller, or Bot Admin can close this ticket.',
			});
			return;
		}
		if (ticket) {
			context.db.updateTicket(ticket.ticketId, { status: 'closed' });
		}
		await res.reply({
			ephemeral: false,
			content: `🔒 Ticket closed by <@${inv.caller.id}>. Archiving thread...`,
		});
		if (client?.rest?.patch && inv.channelId) {
			await client.rest
				.patch(`/channels/${inv.channelId}`, {
					body: { archived: true, locked: true },
				})
				.catch(() => {});
		}
		return;
	}

	if (rawAction === 'add') {
		const targetId = extractDiscordId(inv.args.user);
		if (!targetId) {
			await res.reply({ ephemeral: true, content: 'Usage: `/ticket add user:@member`' });
			return;
		}
		if (client?.rest?.put && inv.channelId) {
			await client.rest
				.put(`/channels/${inv.channelId}/thread-members/${targetId}`)
				.catch(() => {});
		}
		await res.reply({
			ephemeral: true,
			content: `✅ Added <@${targetId}> to this ticket.`,
		});
		return;
	}

	if (rawAction === 'list') {
		if (!isBotAdmin(inv.caller.id, context) && !context.db.isReseller(inv.caller.id)) {
			await res.reply({ ephemeral: true, content: '🔒 Admin / Reseller only.' });
			return;
		}
		const open = context.db.getOpenTickets(inv.guildId || undefined);
		const lines =
			open.length > 0
				? open
						.slice(0, 15)
						.map(
							(t) =>
								`• <#${t.channelId}> — <@${t.userId}> (\`${t.plan}\` • \`$${t.priceUsd.toFixed(2)}\` • \`${t.status}\`)`,
						)
						.join('\n')
				: '_No open tickets right now._';
		await res.reply({
			ephemeral: true,
			embeds: [
				{
					title: `${inlineEmoji('ticket')} Open Tickets (${open.length})`,
					color: 0xf1c40f,
					description: lines,
				},
			],
		});
		return;
	}

	if (rawAction === 'panel') {
		if (!isBotAdmin(inv.caller.id, context) && !context.db.isReseller(inv.caller.id)) {
			await res.reply({ ephemeral: true, content: '🔒 Admin / Reseller only.' });
			return;
		}
		await res.reply(
			buildV2ContainerPanel({
				accentColor: 0xf1c40f,
				thumbnailUrl: getPublicAssetUrl('kyoka-avatar.jpg'),
				header: `**${inlineEmoji('ticket')} KYOKAQUESTER — TICKET SUPPORT & CHECKOUT**\n-# Click a button below to open a Private Ticket`,
				sections: [
					`Need **7 Days**, **1 Month**, or **Support**? Click below to open a private ticket thread with instant LTC checkout & DM key delivery.`,
				],
				actionRows: [
					{
						type: 1,
						components: [
							{ type: 2, style: 1, label: '7 Days Ticket', emoji: buttonEmoji('ticket'), custom_id: `${BUY_BTN_PREFIX}prem_7d` },
							{ type: 2, style: 3, label: '1 Month Ticket', emoji: buttonEmoji('crown'), custom_id: `${BUY_BTN_PREFIX}prem_30d` },
							{ type: 2, style: 2, label: 'Support Ticket', emoji: buttonEmoji('dm'), custom_id: `${TICKET_BTN_PREFIX}open_support` },
						],
					},
				],
				footer: `-# ${inlineEmoji('ticket')} Private Thread Tickets  ·  Developed by **@Aizen**`,
			}),
		);
		return;
	}

	// Default: open a ticket (7d, 30d, or support)
	const planArg = String(inv.args.plan || rawAction || 'support').toLowerCase();
	if (planArg === '7d' || planArg === 'prem_7d') {
		await handleBuy({ ...inv, args: { action: 'prem_7d' } }, res, context, client);
		return;
	}
	if (planArg === '30d' || planArg === '1m' || planArg === 'prem_30d') {
		await handleBuy({ ...inv, args: { action: 'prem_30d' } }, res, context, client);
		return;
	}

	// Support ticket
	if (inv.source === 'slash' || inv.source === 'button') {
		await res.defer(true);
	}
	if (!inv.inDm && inv.channelId && client?.rest?.post) {
		try {
			const cleanUser = (inv.caller.username || 'user')
				.toLowerCase()
				.replace(/[^a-z0-9_-]/g, '')
				.slice(0, 20) || 'user';
			const thread = (await client.rest.post(`/channels/${inv.channelId}/threads`, {
				body: {
					name: `support-${cleanUser}`,
					type: 12,
					auto_archive_duration: 1440,
					invitable: false,
				},
			})) as any;
			if (thread?.id) {
				const tid = String(thread.id);
				await client.rest.put(`/channels/${tid}/thread-members/${inv.caller.id}`).catch(() => {});
				const primaryOwner = (process.env.OWNER_ID || DEFAULT_OWNER_IDS[0]).split(',')[0].trim();
				if (primaryOwner) {
					await client.rest.put(`/channels/${tid}/thread-members/${primaryOwner}`).catch(() => {});
				}
				await client.api.channels.createMessage(tid, {
					embeds: [
						{
							title: `${inlineEmoji('ticket')} Support Ticket — <@${inv.caller.id}>`,
							color: 0x5865f2,
							description: `Describe your issue below! Staff / Owner will reply here.\nUse \`${prefix}ticket close\` or click **Close Ticket** when done.`,
						},
					],
					components: [
						{
							type: 1,
							components: [
								{
									type: 2,
									style: 4,
									label: 'Close Ticket',
									emoji: buttonEmoji('exit'),
									custom_id: `${TICKET_BTN_PREFIX}close`,
								},
							],
						},
					],
				});
				context.db.saveTicket({
					ticketId: `tkt_${Date.now()}_${inv.caller.id.slice(-4)}`,
					channelId: tid,
					guildId: inv.guildId || 'global',
					userId: inv.caller.id,
					plan: 'support',
					priceUsd: 0,
					ltcAddress: '',
					resellerId: null,
					status: 'open',
					createdAt: new Date().toISOString(),
					updatedAt: new Date().toISOString(),
				});
				await res.reply({
					ephemeral: true,
					content: `${inlineEmoji('ticket')} **Support Ticket Opened:** <#${tid}>`,
				});
				return;
			}
		} catch {
			// Fall back to ephemeral message
		}
	}
	await res.reply({
		ephemeral: true,
		content: `${inlineEmoji('ticket')} Run \`/ticket open\` inside a server channel to create a private ticket thread, or click **Talk to Creator (DM)** in \`/help\`!`,
	});
}

function getPublicAssetUrl(filename: string): string {
	const base = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '')
		.trim()
		.replace(/\/+$/, '');
	if (base) return `${base}/assets/${filename}`;
	return `https://raw.githubusercontent.com/ruthupavangoud2009-cmd/Kyoka-quest/main/assets/${filename}`;
}

async function fetchBotBrandingAssets(
	client: any,
	context: CommandRuntimeContext,
): Promise<{ botId: string; username: string; avatarUrl?: string; bannerUrl?: string }> {
	const fallbackId = context.applicationId || '';
	let userObj: any = null;
	try {
		if (client?.rest?.get) {
			userObj = await client.rest.get('/users/@me');
		}
	} catch {
		// Ignore REST failure in offline/mock environments
	}
	const botId = String(userObj?.id || fallbackId);
	const username = String(userObj?.username || 'Kyoka Quester');
	const avatarHash = userObj?.avatar ? String(userObj.avatar) : '';
	const bannerHash = userObj?.banner ? String(userObj.banner) : '';
	const avatarUrl =
		getPublicAssetUrl('kyoka-avatar.jpg') ||
		(botId && avatarHash
			? `https://cdn.discordapp.com/avatars/${botId}/${avatarHash}.${avatarHash.startsWith('a_') ? 'gif' : 'png'}?size=512`
			: undefined);
	const bannerUrl =
		getPublicAssetUrl('kyoka-banner.jpg') ||
		(botId && bannerHash
			? `https://cdn.discordapp.com/banners/${botId}/${bannerHash}.${bannerHash.startsWith('a_') ? 'gif' : 'png'}?size=1024`
			: undefined);
	return { botId, username, avatarUrl, bannerUrl };
}

async function handleOwnerRpc(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Access denied: this command is restricted to Kyoka Quest owners.',
		});
		return;
	}

	if (inv.source === 'slash') {
		await res.defer(true);
	}

	const rawStatus = String(inv.args.status || 'dnd').trim().toLowerCase();
	const isOff = rawStatus === 'off' || rawStatus === 'disable' || rawStatus === 'stop';
	const status = normalizeOnlineStatus(rawStatus) || 'dnd';
	const branding = await fetchBotBrandingAssets(client, context);

	const next: RpcConfig = isOff
		? { ...defaultRpcConfig(), enabled: false, mode: 'off', target: 'user', status: 'online' }
		: {
				enabled: true,
				mode: 'game',
				status,
				target: 'user',
				preset: 'kyoka_quester',
				applicationId: branding.botId || context.applicationId || undefined,
				name: 'Kyoka Quester',
				details: 'Auto Quest & RPC',
				state: '⚡ Quests • Music • 24/7 Voice',
				largeImageUrl: branding.avatarUrl,
				largeImageText: 'Kyoka Quester • Auto Quest & RPC',
				smallImageUrl: branding.bannerUrl || branding.avatarUrl,
				smallImageText: 'Free • Fast • Reliable',
				startTimestamp: Date.now(),
				buttons: [
					{ label: '⚡ Kyoka Quest Solver', url: 'https://discord.com' },
					{ label: '✨ Auto Quest & RPC', url: 'https://discord.com' },
				],
				updatedAt: new Date().toISOString(),
			};

	context.db.setUserRpcConfig(inv.caller.id, next);
	const savedToken = context.db.getUserToken(inv.caller.id);
	let liveApplied = false;
	if (savedToken && context.applyRpc) {
		try {
			await context.applyRpc(next, inv.caller.id);
			liveApplied = true;
		} catch {
			// Saved in DB even if live gateway reconnects later
		}
	}
	// Also update the bot's own presence so the bot itself displays Kyoka Quester
	if (context.applyRpc) {
		try {
			const botPresence: RpcConfig = {
				...next,
				target: 'bot',
				name: isOff ? 'Kyoka Quest' : 'Kyoka Quester — Auto Quest & RPC',
			};
			context.db.setRpcConfig(botPresence);
			await context.applyRpc(botPresence);
		} catch {
			// Ignore optional bot presence update error
		}
	}

	await res.updateOrReply({
		ephemeral: true,
		embeds: [
			{
				title: isOff ? '🛑 Owner RPC Disabled' : '👑 Kyoka Quester — Owner RPC Activated!',
				color: isOff ? 0xed4245 : 0x8b5cf6,
				thumbnail: branding.avatarUrl ? { url: branding.avatarUrl } : undefined,
				image: branding.bannerUrl ? { url: branding.bannerUrl } : undefined,
				description: isOff
					? uiBox('💤 Presence Cleared', ['Your Owner Rich Presence has been turned off.'])
					: uiBox('⚡ Kyoka Quester Flagship RPC', [
							`🎮 **Name:** \`Kyoka Quester\``,
							`📝 **Details:** \`Auto Quest & RPC\``,
							`⚡ **State:** \`⚡ Quests • Music • 24/7 Voice\``,
							`🖼️ **Avatar Asset:** ${branding.avatarUrl ? '🟢 Kyoka Avatar Linked' : '⚪ Default'}`,
							`🎨 **Banner Asset:** ${branding.bannerUrl ? '🟢 Kyoka Banner Linked' : '🟡 Fallback to Avatar'}`,
							`🟢 **Status:** \`${status.toUpperCase()}\` • **User RPC:** ${liveApplied ? '🟢 Live Applied' : savedToken ? '🟡 Saved' : '⚠️ Link token w/ /set-token'}`,
						]),
			},
		],
	});
}

async function handleBotInfo(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	if (inv.source === 'slash' || inv.source === 'button') {
		await res.defer(inv.source === 'button');
	}
	const branding = await fetchBotBrandingAssets(client, context);
	const stats = context.db.getStats();
	const prefix = context.db.getPrefix();
	const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
	const upSec = Math.floor(process.uptime());
	const upStr = `${Math.floor(upSec / 3600)}h ${Math.floor((upSec % 3600) / 60)}m`;
	const inviteUrl = branding.botId
		? `https://discord.com/oauth2/authorize?client_id=${branding.botId}&permissions=2147534848&scope=bot%20applications.commands`
		: 'https://discord.com';

	await res.reply({
		embeds: [
			{
				title: `⚡ ${branding.username} — System Profile`,
				color: 0x5865f2,
				thumbnail: branding.avatarUrl ? { url: branding.avatarUrl } : undefined,
				image: branding.bannerUrl ? { url: branding.bannerUrl } : undefined,
				description: uiBox('💎 Kyoka Quest Engine', [
					`🗄️ **Database:** ${formatDbBadge(context.db)}`,
					`⏱️ **Uptime / RAM:** \`${upStr}\` • \`${memMb} MB\``,
					`⌨️ **Prefix / Commands:** \`${prefix}\` • \`${KYOKA_SLASH_COMMANDS.length} Commands\``,
					`🏆 **Quests Done:** \`${stats.total_quests_completed}\` • 🔑 **Saved Accounts:** \`${stats.configured_accounts}\``,
					`🔗 **Invite:** [Add Bot to Server](${inviteUrl})`,
				]),
			},
		],
	});
}

async function handleBadgeMax(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	const action = String(inv.args.action || '').trim().toLowerCase();
	const cfg = context.db.getBadgeMaxSettings();
	const plan = await resolveUserEffectivePlan(inv.caller.id, context);
	const isPremiumOrAdmin = plan === 'premium' || plan === 'admin';
	const usage = context.db.getBadgeDailyUsage(inv.caller.id);
	const maxDailyRuns = isPremiumOrAdmin ? cfg.premiumDailyRuns : cfg.freeDailyRuns;

	if (!action && !inv.args.batch && !inv.args.games && !inv.args.hypesquad) {
		await res.reply(buildBadgeMaxChannelPanel(context));
		return;
	}

	if (action === 'open_custom' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_BADGE_GAMES,
			title: 'Games Tried — Select Target',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'games',
							label: isPremiumOrAdmin
								? 'Games Tried (Premium: 300-500/day, Max: 1500)'
								: `Games Tried (Free: 60-${cfg.freeGamesLimit}/day)`,
							style: 1,
							required: true,
							placeholder: isPremiumOrAdmin ? 'e.g. 300, 500, 1000' : `e.g. 60, ${cfg.freeGamesLimit}`,
						},
					],
				},
			],
		});
		return;
	}

	if (action === 'open_hrs' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_BADGE_HRS,
			title: 'Hours Played — Select Hours',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'hours',
							label: isPremiumOrAdmin
								? 'Hours Played (Premium: 200-400 hrs/day)'
								: 'Hours Played (Free: 50-100 hrs/day)',
							style: 1,
							required: true,
							placeholder: isPremiumOrAdmin ? 'e.g. 200, 300, 400' : 'e.g. 50, 75, 100',
						},
					],
				},
			],
		});
		return;
	}

	if (action === 'open_streamer' && res.showModal) {
		await res.showModal({
			custom_id: MODAL_ID_BADGE_STREAM,
			title: 'Streamer Badge — Select Hours',
			components: [
				{
					type: 1,
					components: [
						{
							type: 4,
							custom_id: 'hours',
							label: isPremiumOrAdmin
								? 'Streamer Hours (Premium: 80-100 hrs)'
								: 'Streamer Hours (Free: 20-30 hrs)',
							style: 1,
							required: true,
							placeholder: isPremiumOrAdmin ? 'e.g. 80, 100' : 'e.g. 20, 30',
						},
					],
				},
			],
		});
		return;
	}

	if (inv.source === 'slash' || inv.source === 'button' || inv.source === 'modal') {
		await res.defer(true);
	}

	if (action === 'limits') {
		await res.updateOrReply(
			buildV2ContainerPanel({
				ephemeral: true,
				accentColor: 0x5865f2,
				header: `**📊 YOUR BADGEMAXXER DAILY LIMITS**\n-# Date: \`${usage.date}\` • Plan: \`${plan.toUpperCase()}\``,
				sections: [
					[
						`🔄 **Runs Today:** \`${usage.runs} / ${maxDailyRuns}\``,
						`🎮 **Games Cycled Today:** \`${usage.games}\``,
						`🎁 **Free Max Batch:** \`${cfg.freeGamesLimit} games\``,
						`💎 **Batch Prices:** 500 Games = \`$${cfg.batch500Usd.toFixed(2)}\` • 1000 Games = \`$${cfg.batch1000Usd.toFixed(2)}\``,
					].join('\n'),
				],
				footer: `-# Resets daily at 00:00 UTC  ·  Developed By **Kyoka**`,
			}),
		);
		return;
	}

	const tokenInfo = resolveUserTokenForCaller(inv.caller, inv.inDm, context);
	if (!tokenInfo) {
		await res.updateOrReply({
			ephemeral: true,
			content: `🔗 Link your Discord User token first with \`/link\` or \`/set-token\` to use BadgeMaxxer & HypeSquad!`,
		});
		return;
	}

	// HypeSquad house switcher
	if (action.startsWith('hs:') || inv.args.hypesquad) {
		const rawHs = action.startsWith('hs:')
			? action.slice(3)
			: String(inv.args.hypesquad || '').toLowerCase();
		const houseMap: Record<string, 0 | 1 | 2 | 3> = {
			'0': 0,
			leave: 0,
			'1': 1,
			bravery: 1,
			'2': 2,
			brilliance: 2,
			'3': 3,
			balance: 3,
		};
		const houseId = houseMap[rawHs];
		if (houseId === undefined) {
			await res.updateOrReply({ ephemeral: true, content: 'Invalid HypeSquad option.' });
			return;
		}
		const hsRes = await setDiscordHypeSquadHouse(tokenInfo.token, houseId);
		context.db.addActivityLog({
			userId: inv.caller.id,
			username: inv.caller.username,
			action: 'HypeSquad',
			status: hsRes.ok ? 'ok' : 'fail',
			detail: hsRes.ok ? hsRes.label : `${hsRes.label}: ${hsRes.error}`,
		});
		await res.updateOrReply({
			ephemeral: true,
			content: hsRes.ok
				? `✅ Updated HypeSquad: **${hsRes.label}**!`
				: `❌ Failed to update HypeSquad (${hsRes.error}).`,
		});
		return;
	}

	if (action === 'activedev') {
		await res.updateOrReply({
			ephemeral: true,
			content:
				`⚡ **Active Developer Badge Guide:**\n` +
				`1. Create any Discord Bot App in the [Discord Developer Portal](https://discord.com/developers/applications)\n` +
				`2. Run any global slash command (like \`/ping\`) in your server\n` +
				`3. Claim your **Active Developer Badge** at \`https://discord.com/developers/active-developer\` after ~24 hours!`,
		});
		return;
	}

	if (action === 'streamer' || action === 'gametime') {
		const isStreamer = action === 'streamer';
		const maxHours = isStreamer
			? isPremiumOrAdmin
				? 100
				: 30
			: isPremiumOrAdmin
				? 400
				: 100;
		const defaultHours = isStreamer ? (isPremiumOrAdmin ? 80 : 20) : isPremiumOrAdmin ? 200 : 50;
		const requestedHours = Number(inv.args.hours || defaultHours);
		const targetHours = Math.max(1, Math.min(maxHours, Math.floor(requestedHours)));

		const rpcCfg: RpcConfig = {
			...defaultRpcConfig(),
			enabled: true,
			mode: isStreamer ? 'twitch' : 'game',
			target: 'user',
			status: 'online',
			name: isStreamer ? 'Twitch' : 'League of Legends',
			details: isStreamer
				? `📺 Streamer Badge (${targetHours}h target)`
				: `⏱️ Hours Played (${targetHours}h target)`,
			state: isStreamer ? 'Live Stream Progress' : 'Hours Played Progress',
			url: isStreamer ? 'https://www.twitch.tv/discord' : undefined,
			applicationId: isStreamer ? undefined : '356875570916753438',
			startTimestamp: Date.now() - targetHours * 3600_000,
		};
		context.db.setUserRpcConfig(inv.caller.id, rpcCfg);
		await context.applyRpc(rpcCfg, inv.caller.id);
		context.db.addActivityLog({
			userId: inv.caller.id,
			username: inv.caller.username,
			action: isStreamer ? 'Streamer Badge' : 'Hours Played',
			status: 'ok',
			detail: `Target ${targetHours}h (${plan.toUpperCase()})`,
		});

		// Send live DM progress without exposing internal mechanics
		try {
			if (client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
				const dm = await client.api.users.createDM(inv.caller.id);
				if (dm?.id) {
					await client.api.channels.createMessage(dm.id, {
						embeds: [
							{
								title: isStreamer
									? '📺 Streamer Badge — Live Progress'
									: '⏱️ Hours Played — Live Progress',
								color: 0x57f287,
								description:
									`✅ **Started for <@${inv.caller.id}>**\n` +
									`• **Target:** \`${targetHours} hours\` *(Plan limit: \`${maxHours} hrs\`)*\n` +
									`• **Status:** \`Running live on your profile\`\n` +
									`• **Progress:** \`[██░░░░░░░░] Active — tracking automatically\``,
								footer: { text: 'Kyokaquester Badge Engine • Developed by @Aizen' },
							},
						],
					});
				}
			}
		} catch {
			// Ignore DM disabled error
		}

		await res.updateOrReply({
			ephemeral: true,
			content: isStreamer
				? `📺 **Streamer Badge Activated!** Target: \`${targetHours} hrs\` *(Limit: \`${maxHours} hrs\`)* — live progress sent to your **DMs**!`
				: `⏱️ **Hours Played Activated!** Target: \`${targetHours} hrs\` *(Limit: \`${maxHours} hrs\`)* — live progress sent to your **DMs**!`,
		});
		return;
	}

	// Game Badge Batch Runner
	const customGames = Number(inv.args.games || 0);
	const rawBatch = action.startsWith('run:') ? action.slice(4) : String(inv.args.batch || '100');
	const parsedBatch = parseInt(rawBatch, 10);
	const requestedCount =
		Number.isFinite(customGames) && customGames > 0
			? Math.max(1, Math.min(1500, Math.floor(customGames)))
			: Number.isFinite(parsedBatch) && parsedBatch > 0
				? Math.max(1, Math.min(1500, parsedBatch))
				: cfg.freeGamesLimit;

	if (!isPremiumOrAdmin && !isBotOwner(inv.caller.id, context)) {
		if (requestedCount <= cfg.freeGamesLimit && usage.games + requestedCount > cfg.freeGamesLimit) {
			const remainingFree = Math.max(0, cfg.freeGamesLimit - usage.games);
			context.db.addActivityLog({
				userId: inv.caller.id,
				username: inv.caller.username,
				action: 'BadgeMaxxer',
				status: 'fail',
				detail: `Free daily cap reached (${usage.games}/${cfg.freeGamesLimit} games)`,
			});
			await res.updateOrReply({
				ephemeral: true,
				content:
					`⏳ Free plan users get **${cfg.freeGamesLimit} games per day** (\`${usage.games}/${cfg.freeGamesLimit}\` used today, \`${remainingFree}\` left).\n` +
					`Upgrade to **Premium** via \`/buy\` or choose a **500 / 1000 Games** batch!`,
			});
			return;
		}
	}

	if (usage.runs >= maxDailyRuns && !isBotOwner(inv.caller.id, context)) {
		context.db.addActivityLog({
			userId: inv.caller.id,
			username: inv.caller.username,
			action: 'BadgeMaxxer',
			status: 'fail',
			detail: `Daily limit reached (${usage.runs}/${maxDailyRuns})`,
		});
		await res.updateOrReply({
			ephemeral: true,
			content: `⏳ Daily BadgeMaxxer limit reached (\`${usage.runs}/${maxDailyRuns}\` runs today). Upgrade to **Premium** or try again tomorrow!`,
		});
		return;
	}

	let paidDetail = 'Free Plan';
	if (requestedCount > cfg.freeGamesLimit && !isPremiumOrAdmin) {
		const batchCost = requestedCount >= 1000 ? cfg.batch1000Usd : cfg.batch500Usd;
		const bal = context.db.getUserWallet(inv.caller.id)?.balance_usd ?? 0;
		if (bal < batchCost) {
			await res.updateOrReply({
				ephemeral: true,
				content:
					`💎 **${requestedCount} Games Batch** costs \`$${batchCost.toFixed(2)} USD\` *(or included free with Premium)*.\n` +
					`Your wallet balance is \`$${bal.toFixed(2)}\`. Deposit via \`/deposit\` or upgrade via \`/buy\`!`,
			});
			return;
		}
		if (batchCost > 0) {
			context.db.deductUserBalanceUsd(inv.caller.id, batchCost);
			paidDetail = `Paid $${batchCost.toFixed(2)}`;
		}
	}

	const games = await fetchDetectableGames(requestedCount);
	context.db.recordBadgeDailyUsage(inv.caller.id, requestedCount);
	context.db.addActivityLog({
		userId: inv.caller.id,
		username: inv.caller.username,
		action: `BadgeMaxxer (${games.length} games)`,
		status: 'ok',
		detail: `${paidDetail} • Started cycling ${games.length} detectable games`,
	});

	let dmChanId: string | null = null;
	let dmMsgId: string | null = null;
	if (client?.api?.users?.createDM && client?.api?.channels?.createMessage) {
		try {
			const dm = await client.api.users.createDM(inv.caller.id);
			if (dm?.id) {
				dmChanId = String(dm.id);
				const sent = await client.api.channels.createMessage(dmChanId, {
					embeds: [
						{
							title: '🎮 BadgeMaxxer — Live DM Tracker',
							color: 0x8b5cf6,
							description: `⏳ Starting **${games.length} games** batch (${paidDetail})...\n${renderProgressBar(0, games.length)} \`0/${games.length}\``,
						},
					],
				});
				if (sent?.id) dmMsgId = String(sent.id);
			}
		} catch {
			// Ignore if DMs are closed
		}
	}

	let cycledSoFar = 0;
	let lastDmEditAt = 0;
	const prevRpcCfg = context.db.getUserRpcConfig(inv.caller.id);
	// Run background game cycling on the user's Gateway session so the interaction responds fast
	void runGameBadgeBatch({
		games,
		batchSize: 5,
		delayMs: 300,
		sendActivities: async (activities) => {
			const first = activities[0];
			if (!first) return;
			cycledSoFar = Math.min(games.length, cycledSoFar + activities.length);
			await context.applyRpc(
				{
					...defaultRpcConfig(),
					enabled: true,
					mode: 'game',
					target: 'user',
					status: 'online',
					applicationId: first.application_id,
					name: first.name,
					details: `${first.name}`,
					state: `${cycledSoFar}/${games.length} Games`,
					startTimestamp: first.timestamps.start,
				},
				inv.caller.id,
			);
			if (dmChanId && dmMsgId && client?.api?.channels?.editMessage && Date.now() - lastDmEditAt >= 4000) {
				lastDmEditAt = Date.now();
				void client.api.channels
					.editMessage(dmChanId, dmMsgId, {
						embeds: [
							{
								title: '🎮 BadgeMaxxer — Live DM Tracker',
								color: 0x8b5cf6,
								description: `⚡ Cycling **${first.name}**...\n${renderProgressBar(cycledSoFar, games.length)} \`${cycledSoFar}/${games.length}\``,
							},
						],
					})
					.catch(() => {});
			}
		},
	})
		.then(async () => {
			// Restore previous RPC (or clear temporary cycling RPC) when batch finishes
			if (prevRpcCfg && prevRpcCfg.enabled && prevRpcCfg.mode !== 'off') {
				await context.applyRpc(prevRpcCfg, inv.caller.id).catch(() => {});
			} else {
				await context.applyRpc({ ...defaultRpcConfig(), enabled: false, mode: 'off', target: 'user' }, inv.caller.id).catch(() => {});
			}
			context.db.addActivityLog({
				userId: inv.caller.id,
				username: inv.caller.username,
				action: `BadgeMaxxer Done`,
				status: 'ok',
				detail: `Completed ${games.length} games batch`,
			});
			void sendBotLog(client, context.db, `✅ **BadgeMaxxer Done:** <@${inv.caller.id}> completed **${games.length} games**!`);
			if (dmChanId && dmMsgId && client?.api?.channels?.editMessage) {
				await client.api.channels
					.editMessage(dmChanId, dmMsgId, {
						embeds: [
							{
								title: '✅ BadgeMaxxer Batch Complete!',
								color: 0x57f287,
								description: `Finished cycling **${games.length} / ${games.length}** detectable games!\n${renderProgressBar(games.length, games.length)} \`100%\``,
							},
						],
					})
					.catch(() => {});
			}
		})
		.catch((err: any) => {
			context.db.addActivityLog({
				userId: inv.caller.id,
				username: inv.caller.username,
				action: `BadgeMaxxer Error`,
				status: 'fail',
				detail: err?.message || String(err),
			});
		});

	await res.updateOrReply(
		buildV2ContainerPanel({
			ephemeral: true,
			accentColor: 0x57f287,
			header: `**🏆 BADGEMAXXER STARTED!**\n-# Cycling **${games.length}** Discord detectable games on your account`,
			sections: [
				[
					`🎮 **Batch Size:** \`${games.length} games\` *(${paidDetail})*`,
					`📊 **Daily Usage:** \`${usage.runs + 1} / ${maxDailyRuns}\` runs today`,
					`📝 **Audit Log:** Recorded in \`/botlogs\``,
				].join('\n'),
			],
			footer: `-# Runs in background 24/7  ·  Developed By **Kyoka**`,
		}),
	);
}

async function handleSetBadgeLimit(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Access denied: only Bot Owners can customize BadgeMaxxer limits & prices.',
		});
		return;
	}
	const next = context.db.setBadgeMaxSettings({
		freeGamesLimit: inv.args.free_games !== undefined ? Number(inv.args.free_games) : undefined,
		freeDailyRuns: inv.args.daily_limit !== undefined ? Number(inv.args.daily_limit) : undefined,
		batch500Usd: inv.args.batch_500 !== undefined ? Number(inv.args.batch_500) : undefined,
		batch1000Usd: inv.args.batch_1000 !== undefined ? Number(inv.args.batch_1000) : undefined,
	});
	await res.reply(
		buildV2ContainerPanel({
			ephemeral: true,
			accentColor: 0xf1c40f,
			header: `**⚙️ BADGEMAXXER LIMITS UPDATED**\n-# Persisted in SQLite & Supabase PostgreSQL`,
			sections: [
				[
					`🎁 **Free Games Cap:** \`${next.freeGamesLimit} games\``,
					`📅 **Daily Limit (Free / Prem):** \`${next.freeDailyRuns}/day\` • \`${next.premiumDailyRuns}/day\``,
					`🔥 **500 Games Batch Price:** \`$${next.batch500Usd.toFixed(2)} USD\``,
					`💎 **1,000 Games Batch Price:** \`$${next.batch1000Usd.toFixed(2)} USD\``,
				].join('\n'),
			],
			footer: `-# Developed By **Kyoka**`,
		}),
	);
}

async function handleBotLogs(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can inspect audit logs.',
		});
		return;
	}
	const limit = Math.max(5, Math.min(30, Number(inv.args.limit) || 15));
	const logs = context.db.getActivityLogs(limit);
	const lines = logs.length
		? logs.map((l) => {
				const ts = Math.floor(new Date(l.createdAt).getTime() / 1000);
				const icon = l.status === 'ok' ? '✅' : '❌';
				return `${icon} <@${l.userId}> — **${l.action}** *(${l.detail})* <t:${ts}:R>`;
			})
		: ['_No activity logs recorded yet._'];

	await res.reply(
		buildV2ContainerPanel({
			ephemeral: inv.source === 'slash',
			accentColor: 0x5865f2,
			header: `**📜 KYOKA BOT ACTIVITY & AUDIT LOGS**\n-# Showing latest ${logs.length} event(s) — persisted in Supabase`,
			sections: [lines.join('\n')],
			footer: `-# 🗄️ ${formatDbBadge(context.db)}  ·  Developed By **Kyoka**`,
		}),
	);
}

async function handleSetLogsChannel(
	inv: CommandInvocation,
	res: CommandResponder,
	context: CommandRuntimeContext,
	client?: any,
): Promise<void> {
	if (!isBotAdmin(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: '👑 Only **Bot Owner** and **Bot Admins** can set the bot logs channel.',
		});
		return;
	}
	const raw = String(inv.args.channel || '').trim().toLowerCase();
	if (raw === 'off' || raw === 'none' || raw === 'disable') {
		context.db.setLogChannelId(null);
		await res.reply({ ephemeral: true, content: '🔕 Live Discord log channel disabled.' });
		return;
	}
	const targetChan = extractDiscordId(inv.args.channel) || inv.channelId;
	context.db.setLogChannelId(targetChan);
	await sendBotLog(
		client,
		context.db,
		`📜 **Logs Channel Configured:** <@${inv.caller.id}> set <#${targetChan}> as the live Kyoka Quest log channel!`,
	);
	await res.reply({
		ephemeral: true,
		content: `✅ All live bot logs (tokens, keys, free access, payments, BadgeMaxxer, VC, RPC) will now be sent to <#${targetChan}>!`,
	});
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
						description: uiBox('⚙️ Core & Database Status', [
							`🗄️ **Database:** ${formatDbBadge(context.db)}`,
							`🖥️ **Node / RAM:** \`${process.version}\` / \`${memMb} MB\``,
							`⌨️ **Prefix / Interval:** \`${prefix}\` / \`${context.db.getCheckIntervalMinutes()}m\``,
							`⚡ **AutoClaim / Excluded:** \`${context.db.getAutoClaim() ? 'ON' : 'OFF'}\` / \`${context.db.getIncludeExcluded() ? 'ON' : 'OFF'}\``,
						]),
						fields: [
							{ name: '🔑 Saved Tokens', value: String(stats.configured_accounts), inline: true },
							{ name: '🚫 Skipped Quests', value: String(blacklisted.length), inline: true },
							{ name: '🔨 Banned Users', value: String(banned.length), inline: true },
							{ name: '👑 Owners', value: owners.length ? owners.map((id) => `\`${id}\``).join(', ') : '_Auto_', inline: false },
							{ name: '🎮 Active RPC', value: describeRpcConfig(context.db.getRpcConfig()), inline: false },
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
		case 'genkey': {
			const p = value.toLowerCase();
			const plan: 'free_24h' | 'premium_7d' | 'premium_30d' =
				p === '30d' || p === 'month' || p === '1m'
					? 'premium_30d'
					: p === '7d' || p === 'week' || p === '1w'
						? 'premium_7d'
						: 'free_24h';
			const created = context.db.createLicenseKey({
				plan,
				createdBy: inv.caller.id,
				txRef: `owner:${inv.caller.id}:${Date.now()}`,
			});
			await res.reply({
				ephemeral: true,
				content: `🔑 Generated **${plan}** 1-time key: \`${created.key_code}\``,
			});
			return;
		}
		case 'keygate': {
			const enabled = value === 'on' || value === 'true' || value === '1';
			context.db.setKeyGateEnabled(enabled);
			await res.reply({
				ephemeral: true,
				content: `🔐 License key gate is now **${enabled ? 'ENABLED' : 'DISABLED'}**.`,
			});
			return;
		}
		case 'logchannel': {
			const chanId = extractDiscordId(value);
			context.db.setLogChannelId(chanId || null);
			await res.reply({
				ephemeral: true,
				content: chanId
					? `📝 Bot activity log channel set to <#${chanId}> (\`${chanId}\`).`
					: '📝 Cleared custom log channel.',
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
	client?: any,
): Promise<void> {
	if (context.db.isUserBanned(inv.caller.id) && !isBotOwner(inv.caller.id, context)) {
		await res.reply({
			ephemeral: true,
			content: 'You are restricted from using Kyoka Quest commands.',
		});
		return;
	}

	if (
		inv.guildId &&
		context.db.getAllowedServers().length > 0 &&
		!context.db.isServerAllowed(inv.guildId) &&
		!isBotOwner(inv.caller.id, context)
	) {
		await res.reply({
			ephemeral: true,
			content: `🔒 **Server Not Authorized.** Talk to the Bot Owner to authorize this server (\`*addserver ${inv.guildId}\`).`,
		});
		return;
	}

	const name = inv.commandName.toLowerCase();
	const gateExempt =
		name === 'welcome' ||
		name === 'help' ||
		name === 'ping' ||
		name === 'link' ||
		name === 'unlink' ||
		name === 'set-token' ||
		name === 'settoken' ||
		name === 'remove-token' ||
		name === 'removetoken' ||
		name === 'profile' ||
		name === 'owner' ||
		name === 'rpc' ||
		name === 'vc' ||
		name === 'buy' ||
		name === 'redeem' ||
		name === 'deposit' ||
		name === 'balance' ||
		name === 'transfer' ||
		name === 'genkeys' ||
		name === 'botadmin' ||
		name === 'panel' ||
		name === 'keygate' ||
		name === 'offsecurity' ||
		name === 'setlimit' ||
		name === 'freeforall' ||
		name === 'freeaccess24' ||
		name === 'myacconline' ||
		name === 'badges' ||
		name === 'hca' ||
		name === 'setfreerequirment' ||
		name === 'allowserver' ||
		name === 'addreseller' ||
		name === 'resellerpannel' ||
		name === 'ltc' ||
		name === 'ownerrpc' ||
		name === 'botinfo' ||
		name === 'badgemax' ||
		name === 'setbadgelimit' ||
		name === 'botlogs' ||
		name === 'setlogschannel';

	const keyProtected =
		name === 'run' ||
		name === 'quests' ||
		name === 'claim' ||
		name === 'rpc' ||
		name === 'vc';
	if (keyProtected && (await resolveUserEffectivePlan(inv.caller.id, context)) === 'none') {
		const prefix = context.db.getPrefix();
		const freeTag = (context.db.getStatusGate().requiredText || process.env.FREE_GATE_TEXT || 'gg.kyoka').trim();
		await res.reply({
			ephemeral: true,
			content:
				`🔐 **Access Required:** Keep \`${freeTag}\` in your Discord Status/Bio for **Free Plan** (1-by-1 quests), or open \`/buy\` (or \`${prefix}buy\`) for **Premium** (**$0.50/wk • $0.80/mo**)!`,
		});
		return;
	}
	if (!gateExempt && !context.db.isFreeForAllActive() && context.statusBioStore) {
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
			await handleSetToken(inv, res, context, client);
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
			await handleRun(inv, res, context, client);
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
		case 'buy':
			await handleBuy(inv, res, context, client);
			return;
		case 'redeem':
			await handleRedeem(inv, res, context);
			return;
		case 'deposit':
			await handleDeposit(inv, res, context, client);
			return;
		case 'balance':
			await handleBalance(inv, res, context);
			return;
		case 'transfer':
			await handleTransfer(inv, res, context);
			return;
		case 'genkeys':
			await handleGenkeys(inv, res, context);
			return;
		case 'botadmin':
			await handleBotAdmin(inv, res, context);
			return;
		case 'panel':
			await handlePanel(inv, res, context, client);
			return;
		case 'keygate':
			await handleKeygate(inv, res, context);
			return;
		case 'offsecurity':
			await handleOffsecurity(inv, res, context);
			return;
		case 'setlimit':
			await handleSetLimit(inv, res, context);
			return;
		case 'freeforall':
			await handleFreeForAll(inv, res, context);
			void sendBotLog(client, context.db, `🎉 **Free-For-All** updated by <@${inv.caller.id}> (\`${inv.args.duration || 'status'}\`)`);
			return;
		case 'freeaccess24':
			await handleFreeAccess24(inv, res, context);
			return;
		case 'myacconline':
			await handleMyAccOnline(inv, res, context);
			return;
		case 'badges':
			await handleBadges(inv, res, context, client);
			return;
		case 'hca':
			await handleHca(inv, res, context);
			return;
		case 'setfreerequirment':
			await handleFreeAccess24(inv, res, context);
			return;
		case 'allowserver':
			await handleAllowServer(inv, res, context);
			return;
		case 'addreseller':
			await handleAddReseller(inv, res, context);
			return;
		case 'resellerpannel':
			await handleResellerPanel(inv, res, context, client);
			return;
		case 'ticket':
			await handleTicket(inv, res, context, client);
			return;
		case 'ltc':
			await handleLtc(inv, res, context);
			return;
		case 'ownerrpc':
			await handleOwnerRpc(inv, res, context, client);
			return;
		case 'botinfo':
			await handleBotInfo(inv, res, context, client);
			return;
		case 'badgemax':
			await handleBadgeMax(inv, res, context, client);
			return;
		case 'setbadgelimit':
			await handleSetBadgeLimit(inv, res, context);
			return;
		case 'botlogs':
			await handleBotLogs(inv, res, context);
			return;
		case 'setlogschannel':
			await handleSetLogsChannel(inv, res, context, client);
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
							{ name: 'Plan', value: formatPlanBadge(targetId, context), inline: true },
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
		} else if (cid === VC_SELECT_ID) {
			const val = String(interaction?.data?.values?.[0] || '');
			if (val === 'open_vc') {
				commandName = 'panel';
				args.action = 'open_vc';
			} else {
				commandName = 'vc';
				args.action = val;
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
		} else if (cid.startsWith(BUY_BTN_PREFIX)) {
			commandName = 'buy';
			args.action = cid.slice(BUY_BTN_PREFIX.length);
		} else if (cid.startsWith(BADGE_BTN_PREFIX)) {
			commandName = 'badgemax';
			args.action = cid.slice(BADGE_BTN_PREFIX.length);
		} else if (cid.startsWith(PANEL_BTN_PREFIX)) {
			commandName = 'panel';
			args.action = cid.slice(PANEL_BTN_PREFIX.length);
		} else if (cid.startsWith(TICKET_BTN_PREFIX)) {
			commandName = 'ticket';
			args.action = cid.slice(TICKET_BTN_PREFIX.length);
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
		const modalCid = String(interaction?.data?.custom_id || '');
		const fields = getModalFields(interaction);
		if (modalCid === MODAL_ID_RPC) {
			commandName = 'rpc';
			args.mode = fields.mode || 'game';
			args.name = fields.name || 'Kyoka Quest';
			args.details = fields.details || '';
			args.state = fields.state || '';
			const extraTokens = (fields.app_id_and_status || '').trim().split(/\s+/).filter(Boolean);
			for (const tok of extraTokens) {
				if (/^\d{15,22}$/.test(tok)) args.app_id = tok;
				else if (normalizeOnlineStatus(tok)) args.status = tok;
			}
		} else if (modalCid === MODAL_ID_LINK) {
			commandName = 'link';
			args.token = fields.token || '';
		} else if (modalCid === MODAL_ID_REDEEM) {
			commandName = 'redeem';
			args.key = fields.key || '';
		} else if (modalCid === MODAL_ID_VC) {
			commandName = 'vc';
			args.channel_id = fields.channel_id || '';
			args.stream = !['no', 'false', '0', 'off'].includes((fields.stream || 'yes').trim().toLowerCase());
			args.mute = ['yes', 'true', '1', 'on'].includes((fields.mute || 'no').trim().toLowerCase());
		} else if (modalCid === MODAL_ID_BADGES) {
			commandName = 'badges';
			args.user = fields.user || '';
		} else if (modalCid.startsWith(MODAL_ID_LTC_TX_PREFIX)) {
			commandName = 'buy';
			const tag = modalCid.slice(MODAL_ID_LTC_TX_PREFIX.length);
			args.action = `check_ltc:${tag}`;
			args.txid = fields.txid || '';
		} else if (modalCid === MODAL_ID_ADD_SERVER) {
			commandName = 'allowserver';
			args.action = 'add';
			args.server_id = fields.server_id || '';
		} else if (modalCid === MODAL_ID_SET_LTC) {
			commandName = 'ltc';
			args.address = fields.address || '';
		} else if (modalCid === MODAL_ID_SET_FREE_TAG) {
			commandName = 'setfreerequirment';
			args.tag = fields.tag || '';
		} else if (modalCid === MODAL_ID_SET_BADGE_LIMIT) {
			commandName = 'setbadgelimit';
			if (fields.free_games) args.free_games = Number(fields.free_games);
			if (fields.daily_limit) args.daily_limit = Number(fields.daily_limit);
			if (fields.batch_500) args.batch_500 = Number(fields.batch_500);
			if (fields.batch_1000) args.batch_1000 = Number(fields.batch_1000);
		} else if (modalCid === MODAL_ID_BADGE_GAMES) {
			commandName = 'badgemax';
			args.games = Math.max(1, Math.min(1500, parseInt(fields.games || '100', 10) || 100));
		} else if (modalCid === MODAL_ID_BADGE_HRS) {
			commandName = 'badgemax';
			args.action = 'gametime';
			args.hours = Math.max(1, Math.min(400, parseInt(fields.hours || '50', 10) || 50));
		} else if (modalCid === MODAL_ID_BADGE_STREAM) {
			commandName = 'badgemax';
			args.action = 'streamer';
			args.hours = Math.max(1, Math.min(100, parseInt(fields.hours || '20', 10) || 20));
		} else {
			return;
		}
	} else {
		return;
	}

	const isPublicPanelClick =
		source === 'button' &&
		Boolean(interaction?.message) &&
		(Number(interaction.message.flags || 0) & 64) === 0;

	const isUpdateCapable =
		source === 'button' &&
		!isPublicPanelClick &&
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
		isUpdateCapable || (!isPublicPanelClick && source === 'button' && commandName === 'quests'),
		isPublicPanelClick,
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
			client,
		);
		if (commandName !== 'botlogs' && commandName !== 'setlogschannel') {
			context.db.addActivityLog({
				userId: caller.id,
				username: caller.username,
				action: `/${commandName}`,
				status: 'ok',
				detail: args.action ? String(args.action) : source,
			});
			if (['link', 'set-token', 'redeem', 'buy', 'badgemax', 'vc', 'rpc', 'ownerrpc', 'allowserver', 'addreseller'].includes(commandName)) {
				void sendBotLog(
					client,
					context.db,
					`📌 **/${commandName}** by <@${caller.id}> (\`${args.action || args.preset || args.batch || args.games || source}\`)`,
				);
			}
		}
	} catch (err: any) {
		context.db.addActivityLog({
			userId: caller.id,
			username: caller.username,
			action: `/${commandName}`,
			status: 'fail',
			detail: err?.message || 'Error',
		});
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
