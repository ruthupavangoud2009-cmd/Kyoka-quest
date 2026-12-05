import { buttonEmoji, inlineEmoji } from './emojis';
import { RPC_PRESETS, type RpcConfig, describeRpcConfig } from './rpc';
import type { ServerRuntimeStatus } from './server';

export const HELP_SELECT_ID = 'kyoka_help_select';
export const QUEST_SELECT_ID = 'kyoka_quest_select';
export const RPC_SELECT_ID = 'kyoka_rpc_select';
export const VC_SELECT_ID = 'kyoka_vc_select';
export const HELP_TAB_PREFIX = 'kyoka_help:';
export const MENU_CUSTOM_ID_PREFIX = 'kyoka_menu:';
export const RPC_BTN_PREFIX = 'kyoka_rpc:';

export type CommandCategory =
	| 'Quests & Rewards'
	| 'Badges & Maxxer'
	| 'RPC & Presence'
	| 'Resellers & Tickets'
	| 'Store & Crypto'
	| 'Account & Tokens'
	| 'Utility & Status'
	| 'Owner Only';

export interface CommandDocEntry {
	name: string;
	category: CommandCategory;
	usage: string;
	prefixUsage: string;
	summary: string;
	details: string;
	ownerOnly?: boolean;
}

export const COMMAND_DOCS: CommandDocEntry[] = [
	{
		name: 'help',
		category: 'Utility & Status',
		usage: '/help [command]',
		prefixUsage: '{prefix}help [module|command]',
		summary: 'Modular interactive hub for all Slash & Prefix commands',
		details:
			'Browse categorized modules via dropdown or buttons, or inspect detailed syntax and examples for any single command.',
	},
	{
		name: 'quests',
		category: 'Quests & Rewards',
		usage: '/quests [include_excluded] [page]',
		prefixUsage: '{prefix}quests [all] [page]',
		summary: 'Scan ALL available, pending, and claimable quests (no limit)',
		details:
			'Lists every eligible quest with task type, reward, duration ETA, Prev/Next pagination, and 1-click Run & Claim buttons.',
	},
	{
		name: 'run',
		category: 'Quests & Rewards',
		usage: '/run [quest] [include_excluded]',
		prefixUsage: '{prefix}run [all|quest_id]',
		summary: 'Run ALL eligible quests concurrently with unlimited queue',
		details:
			'Starts all uncompleted non-blacklisted quests (or one specific quest ID/name) with live /countdown timers and optional auto-claim.',
	},
	{
		name: 'claim',
		category: 'Quests & Rewards',
		usage: '/claim',
		prefixUsage: '{prefix}claim',
		summary: 'Redeem all completed unclaimed Discord quest rewards now',
		details:
			'Checks completed quests whose rewards are unclaimed and calls /claim-reward (using YES_CAPTCHA_API_KEY if configured).',
	},
	{
		name: 'countdown',
		category: 'Quests & Rewards',
		usage: '/countdown [page]',
		prefixUsage: '{prefix}countdown [page]',
		summary: 'Live progress bars & remaining timers for active quests',
		details:
			'Paginated live view of all running quests with visual progress bars, ETA countdown, rewards, and Refresh button.',
	},
	{
		name: 'quest-info',
		category: 'Quests & Rewards',
		usage: '/quest-info <query>',
		prefixUsage: '{prefix}questinfo <id|name>',
		summary: 'Search built-in 41+ QUEST_DB catalog & saved history',
		details:
			'Finds quest metadata, default durations, and past SQLite execution logs without making rate-limited Discord API requests.',
	},
	{
		name: 'welcome',
		category: 'Utility & Status',
		usage: '/welcome',
		prefixUsage: '{prefix}welcome',
		summary: 'Guided welcome panel with interactive Quest Selector (run all or pick 1)',
		details:
			'Opens the Kyoka Quest Welcome & Launcher UI where you can verify access, pick individual quests or Run All from a dropdown, and track live countdowns.',
	},
	{
		name: 'script',
		category: 'Owner Only',
		usage: '/script',
		prefixUsage: '{prefix}script',
		summary: 'Private Owner-Only DevTools script (ephemeral, never shared publicly)',
		details:
			'Private owner utility: attaches kyoka-auto-quest.js ephemerally to the bot owner only.',
		ownerOnly: true,
	},
	{
		name: 'rpc',
		category: 'RPC & Presence',
		usage: '/rpc [preset|mode|name|...]',
		prefixUsage: '{prefix}rpc [preset <name>|game|spotify|twitch|off]',
		summary: 'Rich Presence Studio for your linked account (GTA6, Minecraft, Spotify, Twitch)',
		details:
			'Applies Rich Presence directly to YOUR linked Discord account (/link). Bot Owner & Bot Admins can also pass target:bot to change the bot profile.',
		ownerOnly: false,
	},
	{
		name: 'vc',
		category: 'RPC & Presence',
		usage: '/vc [channel_id] [guild_id] [stream] [mute] [deaf] [video] [action]',
		prefixUsage: '{prefix}vc <channel_id> [stream|mute|deaf|video|leave]',
		summary: 'Keep your linked account in a Voice Channel 24/7 (with Live Stream badge)',
		details:
			'Connects your linked Discord account to a Voice Channel via Gateway op 4 and optionally starts Go Live (op 18) so your account stays streaming in VC.',
		ownerOnly: false,
	},
	{
		name: 'link',
		category: 'Account & Tokens',
		usage: '/link <token>',
		prefixUsage: '{prefix}link <token> (DM recommended)',
		summary: 'Link & privately encrypt your Discord User token (remembered 24/7)',
		details:
			'Validates a User session token (rejects Bot tokens), encrypts it with AES-256-GCM in SQLite/Cloud, and deletes accidental public prefix leaks.',
	},
	{
		name: 'unlink',
		category: 'Account & Tokens',
		usage: '/unlink',
		prefixUsage: '{prefix}unlink',
		summary: 'Unlink & delete your saved User token from Kyoka Quest',
		details: 'Removes your encrypted User token record from SQLite immediately.',
	},
	{
		name: 'status',
		category: 'RPC & Presence',
		usage: '/status <online|idle|dnd|invisible|text>',
		prefixUsage: '{prefix}status <online|idle|dnd|invisible|text>',
		summary: 'Quickly change bot online status or custom status text (Owner/Admin)',
		details:
			'Owner & Bot Admin shortcut to switch bot status (online, idle, dnd, invisible) or set a custom status line immediately.',
		ownerOnly: true,
	},
	{
		name: 'set-token',
		category: 'Account & Tokens',
		usage: '/set-token <token>',
		prefixUsage: '{prefix}settoken <token> (DM recommended)',
		summary: 'Privately save your Discord User token (AES-256-GCM encrypted)',
		details:
			'Validates a User session token (rejects Bot tokens), encrypts it in SQLite via ephemeral reply, and deletes accidental public prefix leaks.',
	},
	{
		name: 'remove-token',
		category: 'Account & Tokens',
		usage: '/remove-token',
		prefixUsage: '{prefix}removetoken',
		summary: 'Delete your saved User token from Kyoka Quest',
		details: 'Removes your encrypted User token record from SQLite immediately.',
	},
	{
		name: 'ping',
		category: 'Utility & Status',
		usage: '/ping',
		prefixUsage: '{prefix}ping',
		summary: 'Latency, Gateway state, active prefix, RPC & uptime',
		details:
			'Checks REST roundtrip ms, Discord Gateway status, active prefix, scan interval, DB engine, and uptime.',
	},
	{
		name: 'stats',
		category: 'Utility & Status',
		usage: '/stats [page]',
		prefixUsage: '{prefix}stats [page]',
		summary: 'All-time persisted stats & paginated quest history',
		details:
			'Displays total completed quests, cycle count, saved accounts, auto-claim/excluded toggles, and paginated quest history.',
	},
	{
		name: 'owner',
		category: 'Owner Only',
		usage: '/owner <action> [value] [extra]',
		prefixUsage: '{prefix}owner <action> [value] (or {prefix}prefix, {prefix}interval, {prefix}runall)',
		summary: 'Owner controls: prefix, interval, runall, blacklist, ban, sync, genkey',
		details:
			'Control dynamic prefix, scan interval (0=pause, >=1m), excluded toggle, auto-claim, quest skips, user bans, co-owners, slash sync, keygen, and DB reset.',
		ownerOnly: true,
	},
	{
		name: 'buy',
		category: 'Store & Crypto',
		usage: '/buy',
		prefixUsage: '{prefix}buy',
		summary: 'Store panel: Free Plan (status/invite) OR Premium ($0.50/wk • $0.80/mo)',
		details:
			'Choose Free Access (complete status/bio or invite task for a 24h 1-by-1 key) or Premium (pay via Litecoin LTC or /balance for 1 week / 1 month full access).',
	},
	{
		name: 'redeem',
		category: 'Store & Crypto',
		usage: '/redeem <key>',
		prefixUsage: '{prefix}redeem <key>',
		summary: 'Redeem a 1-time Free 24h or Premium license key',
		details:
			'Activates your 1-time license key from /buy immediately and unlocks quests, RPC, and Voice Channel streaming.',
	},
	{
		name: 'deposit',
		category: 'Store & Crypto',
		usage: '/deposit',
		prefixUsage: '{prefix}deposit',
		summary: 'Generate your unique EVM deposit address (sent privately via DM)',
		details:
			'Creates an AES-256-GCM encrypted EVM deposit wallet for you. Confirmed deposits are swept automatically every 60s and credited to your /balance.',
	},
	{
		name: 'balance',
		category: 'Store & Crypto',
		usage: '/balance',
		prefixUsage: '{prefix}balance',
		summary: 'Check your confirmed internal balance, deposit address & active plan',
		details:
			'Displays your confirmed swept crypto balance (USD & native), deposit wallet address, and active Free/Premium subscription expiry.',
	},
	{
		name: 'transfer',
		category: 'Owner Only',
		usage: '/transfer <to_address> <amount>',
		prefixUsage: '{prefix}transfer <to_address> <amount>',
		summary: 'Owner-only: transfer native funds from the bot wallet to your address',
		details:
			'Restricted strictly to Bot Owner. Signs and broadcasts an on-chain native transfer from the configured master/bot wallet.',
		ownerOnly: true,
	},
	{
		name: 'genkeys',
		category: 'Owner Only',
		usage: '/genkeys <plan> [count]',
		prefixUsage: '{prefix}genkeys <free|1week|1month> [count]',
		summary: 'Owner & Bot Admin: generate 1-time license keys (e.g. 1month)',
		details:
			'Generates 1 to 25 single-use license keys for Free, 1 Week, or 1 Month Premium and replies ephemerally.',
		ownerOnly: true,
	},
	{
		name: 'botadmin',
		category: 'Owner Only',
		usage: '/botadmin <add|remove|list> [@user]',
		prefixUsage: '{prefix}botadmin <add|remove|list> [@user]',
		summary: 'Owner-only: add, remove, or list Bot Admins who can run /genkeys & bot RPC',
		details:
			'Grants or revokes Bot Admin permissions for any Discord user. Bot Admins can use /genkeys and change Bot status/RPC.',
		ownerOnly: true,
	},
	{
		name: 'panel',
		category: 'Owner Only',
		usage: '/panel <type> [channel]',
		prefixUsage: '{prefix}panel <rpc|quests|vc|buy|link|all> [#channel]',
		summary: 'Owner & Admin: deploy interactive no-command panels to any channel',
		details:
			'Posts permanent interactive panels (RPC Studio, Quests Launcher, VC & Live Stream, Store & Keys, Link Token) so users can click buttons without typing commands.',
		ownerOnly: true,
	},
	{
		name: 'keygate',
		category: 'Owner Only',
		usage: '/keygate <on|off>',
		prefixUsage: '{prefix}keygate <on|off>',
		summary: 'Owner & Admin: turn the license key system ON or OFF',
		details:
			'Enable or disable the license key requirement for quests, RPC, and VC. When OFF, all linked users have unlimited access.',
		ownerOnly: true,
	},
	{
		name: 'offsecurity',
		category: 'Owner Only',
		usage: '/offsecurity [off|on]',
		prefixUsage: '{prefix}offsecurity (or {prefix}onsecurity)',
		summary: 'Owner-only: disable ALL key & status/bio gates so everything is open to everyone',
		details:
			'Turns off both the license key gate and the Discord status/bio gate at once so every user can access all features freely.',
		ownerOnly: true,
	},
	{
		name: 'setlimit',
		category: 'Owner Only',
		usage: '/setlimit <limit>',
		prefixUsage: '{prefix}setlimit <1..2000>',
		summary: 'Owner & Admin: set concurrent multi-account limit (default 350, no cooldown)',
		details:
			'Sets how many Discord accounts run quests, RPC, and VC simultaneously (up to 2000 at the same time with zero cooldown).',
		ownerOnly: true,
	},
	{
		name: 'freeforall',
		category: 'Owner Only',
		usage: '/freeforall <duration>',
		prefixUsage: '{prefix}freeforall <1day|12h|1week|forever|off>',
		summary: 'Owner-only: unlock full access for everyone for a set time (e.g. 1day)',
		details:
			'Temporarily removes key/status gates so everyone gets full Premium access until the timer expires (or off to stop early).',
		ownerOnly: true,
	},
	{
		name: 'freeaccess24',
		category: 'Owner Only',
		usage: '/freeaccess24 <tag>',
		prefixUsage: '{prefix}freeaccess24 <gg.something>',
		summary: 'Owner & Admin: set required Discord status tag for Free 1-by-1 quest access',
		details:
			'Sets the status/bio tag (e.g. gg.kyoka) required for Free users. Free users can run 1 quest at a time as long as they keep the tag.',
		ownerOnly: true,
	},
	{
		name: 'myacconline',
		category: 'RPC & Presence',
		usage: '/myacconline [duration] [status]',
		prefixUsage: '{prefix}myacconline <7days|24h|off> [online|dnd|idle]',
		summary: 'Keep your linked Discord account Online (green dot) 24/7 even when offline',
		details:
			'Keeps a persistent Gateway session for your linked account so your profile stays Online (or DND/Idle) 24/7 for up to 7+ days even when your phone/PC is off.',
		ownerOnly: false,
	},
	{
		name: 'badges',
		category: 'Badges & Maxxer',
		usage: '/badges [user]',
		prefixUsage: '{prefix}badges [@user]',
		summary: 'Inspect Discord profile badges (Staff, HypeSquad, Bug Hunter, Early, Active Dev) & Plan',
		details:
			'Reads Discord public_flags bitmask for you or any @user and lists every profile badge plus their Kyoka Quest plan.',
		ownerOnly: false,
	},
	{
		name: 'hca',
		category: 'Utility & Status',
		usage: '/hca',
		prefixUsage: '{prefix}hca',
		summary: 'Show ALL commands with their exact functions in one clean list',
		details:
			'Displays every Slash & Prefix command grouped by category with a short description of what each command does.',
		ownerOnly: false,
	},
	{
		name: 'setfreerequirment',
		category: 'Owner Only',
		usage: '/setfreerequirment <tag>',
		prefixUsage: '{prefix}setfreerequirment <.gg/something>',
		summary: 'Owner & Admin: set required Discord status tag for Free 24h access',
		details:
			'Sets the status/bio requirement (e.g. .gg/omyjointhis) users must keep to get Free 1-by-1 quest access.',
		ownerOnly: true,
	},
	{
		name: 'allowserver',
		category: 'Owner Only',
		usage: '/allowserver <server_id> [action]',
		prefixUsage: '{prefix}allowserver <server_id>',
		summary: 'Owner-only: allow only approved servers (auto-leaves any other server)',
		details:
			'Restricts the bot to your allowlisted Server IDs. Whenever the bot is added to an unapproved server, it leaves automatically.',
		ownerOnly: true,
	},
	{
		name: 'addreseller',
		category: 'Owner Only',
		usage: '/addreseller <add|remove|list> [@user]',
		prefixUsage: '{prefix}addreseller <@user>',
		summary: 'Owner-only: authorize a Reseller who can deploy /resellerpannel & /genkeys',
		details:
			'Grants or revokes Reseller permissions (saved in Supabase PostgreSQL) so resellers can run their own store panel and generate keys.',
		ownerOnly: true,
	},
	{
		name: 'resellerpannel',
		category: 'Resellers & Tickets',
		usage: '/resellerpannel [1m] [7days] [freeaccess24] [ltc] [bot_name] [media_url] [channel]',
		prefixUsage: '{prefix}resellerpannel 1m:0.5$ 7days:0.3$ freeaccess24:.gg/tag ltc:addy',
		summary: 'Owner & Reseller: deploy a custom-priced Store Panel w/ custom Bot Name, Media, LTC & Tickets',
		details:
			'Creates a server-branded store panel with custom Bot Name, Media Banner, 1-Month / 7-Day prices, Free status tag, and private LTC Ticket checkout.',
		ownerOnly: true,
	},
	{
		name: 'ticket',
		category: 'Resellers & Tickets',
		usage: '/ticket <open|close|add|list|panel> [plan|user]',
		prefixUsage: '{prefix}ticket <open|close|add|list|panel>',
		summary: 'Private LTC Checkout & Support Tickets (auto-opens on 7d/30d Store clicks)',
		details:
			'Creates private ticket threads for 7-Day / 30-Day LTC payments or support, supports adding users, manual approval, TXID verification, and DM key delivery.',
		ownerOnly: false,
	},
	{
		name: 'ltc',
		category: 'Store & Crypto',
		usage: '/ltc <address>',
		prefixUsage: '{prefix}ltc <ltc_address>',
		summary: 'Owner-only: set your Litecoin (LTC) payout address for /buy & TXID check',
		details:
			'Saves your LTC address in PostgreSQL/SQLite. Buyers pay to this address and submit their TXID to verify & activate Premium instantly.',
		ownerOnly: true,
	},
	{
		name: 'ownerrpc',
		category: 'Owner Only',
		usage: '/ownerrpc [status]',
		prefixUsage: '{prefix}ownerrpc [online|idle|dnd|off]',
		summary: 'Owner-only: set flagship "Kyoka Quester" RPC using the bot avatar & banner',
		details:
			'Fetches the bot live Avatar & Banner from Discord and applies the signature "Kyoka Quester" Rich Presence to your account.',
		ownerOnly: true,
	},
	{
		name: 'botinfo',
		category: 'Utility & Status',
		usage: '/botinfo',
		prefixUsage: '{prefix}botinfo',
		summary: 'Show premium Box UI bot profile, avatar, banner, DB & live stats',
		details:
			'Displays the bot Avatar, Banner, Supabase PostgreSQL status, active Quest/VC/RPC workers, and bot invite link.',
	},
	{
		name: 'badgemax',
		category: 'Badges & Maxxer',
		usage: '/badgemax [batch] [hypesquad]',
		prefixUsage: '{prefix}badgemax [100|500|1000|hrs|streamer|bravery|brilliance|balance]',
		summary: 'BadgeMaxxer: Hrs Played, Streamer Badge, Games Tried (60-500+) & HypeSquad',
		details:
			'Unlocks Played-Games, Hours Played, Streamer Badge, and HypeSquad House with live DM progress tracking.',
	},
	{
		name: 'setbadgelimit',
		category: 'Owner Only',
		usage: '/setbadgelimit [free_games] [daily_limit] [batch_500] [batch_1000]',
		prefixUsage: '{prefix}setbadgelimit free_games:100 daily_limit:3 batch_500:0.25 batch_1000:0.50',
		summary: 'Owner-only: customize BadgeMaxxer daily limits, free game cap & batch prices',
		details:
			'Lets the owner change how many games Free users get (default 100), daily run limits, and USD prices for 500/1000-game batches anytime.',
		ownerOnly: true,
	},
	{
		name: 'botlogs',
		category: 'Owner Only',
		usage: '/botlogs [limit]',
		prefixUsage: '{prefix}botlogs [limit]',
		summary: 'Owner & Admin: view persistent audit logs of what users ran & results',
		details:
			'Shows who used BadgeMaxxer, HypeSquad, Quests, VC, RPC, Keys, or Payments, whether it worked or failed, and when.',
		ownerOnly: true,
	},
	{
		name: 'setlogschannel',
		category: 'Owner Only',
		usage: '/setlogschannel <#channel>',
		prefixUsage: '{prefix}setlogschannel <#channel|off>',
		summary: 'Owner & Admin: set the channel where all live bot logs are posted',
		details:
			'Routes all token links, key redemptions, free access grants, payments, BadgeMaxxer runs, and VC/RPC events to your chosen channel.',
		ownerOnly: true,
	},
];

interface ModuleMeta {
	key: string;
	category: CommandCategory | 'Overview';
	label: string;
	emoji: string;
	color: number;
	tagline: string;
}

export const HELP_MODULES: Record<string, ModuleMeta> = {
	overview: {
		key: 'overview',
		category: 'Overview',
		label: '1. Help Home',
		emoji: '🧭',
		color: 0x8b5cf6,
		tagline: 'Kyokaquester Guide, Quick-Start & All Boards',
	},
	quests: {
		key: 'quests',
		category: 'Quests & Rewards',
		label: '2. Quests Help Board',
		emoji: '🎯',
		color: 0x57f287,
		tagline: 'Auto Quests, History, Rewards & Live Countdown Timers',
	},
	badges: {
		key: 'badges',
		category: 'Badges & Maxxer',
		label: '3. Badge Help Board',
		emoji: '🏅',
		color: 0xeb459e,
		tagline: 'Hrs Played, Streamer Badge, Games Tried & HypeSquad',
	},
	rpc: {
		key: 'rpc',
		category: 'RPC & Presence',
		label: '4. RPC & VC Help Board',
		emoji: '🎮',
		color: 0x9b59b6,
		tagline: 'GTA6, Minecraft, Terraria, Custom RPC & 24/7 VC Stream',
	},
	resellers: {
		key: 'resellers',
		category: 'Resellers & Tickets',
		label: '5. Resellers & Tickets Board',
		emoji: '🏪',
		color: 0xe67e22,
		tagline: 'Custom Server Store, Reseller Panel & Private LTC Tickets',
	},
	buy: {
		key: 'buy',
		category: 'Store & Crypto',
		label: '6. Store & Crypto',
		emoji: '💎',
		color: 0x5865f2,
		tagline: 'Free 24h Gate, 7D/30D Keys, Deposit & LTC Auto-Check',
	},
	account: {
		key: 'account',
		category: 'Account & Tokens',
		label: '7. Account & Tokens',
		emoji: '🔐',
		color: 0x1abc9c,
		tagline: 'Encrypted User Session Storage & Zero-Token Privacy',
	},
	utility: {
		key: 'utility',
		category: 'Utility & Status',
		label: '8. Utility & Stats',
		emoji: '📊',
		color: 0x3498db,
		tagline: 'Ping, Diagnostics, BotInfo & Full Command Directory',
	},
	owner: {
		key: 'owner',
		category: 'Owner Only',
		label: '9. Owner / Botadmin',
		emoji: '👑',
		color: 0xf1c40f,
		tagline: 'Prefix, Panels, Resellers, Blacklists, Bans & Logs',
	},
};

export function normalizeHelpTabKey(raw: string | undefined): string {
	const k = String(raw || 'overview').trim().toLowerCase().replace(/^\//, '');
	const aliases: Record<string, string> = {
		all: 'overview',
		home: 'overview',
		menu: 'overview',
		quest: 'quests',
		rewards: 'quests',
		badge: 'badges',
		badgemax: 'badges',
		presence: 'rpc',
		status: 'rpc',
		reseller: 'resellers',
		ticket: 'resellers',
		tickets: 'resellers',
		tokens: 'account',
		token: 'account',
		utils: 'utility',
		util: 'utility',
		admin: 'owner',
	};
	return HELP_MODULES[k] ? k : aliases[k] || k;
}

export function buildModularHelpComponents(activeKey: string): any[] {
	const ownerId = (process.env.OWNER_ID || '1505515188991033409').trim();
	const supportUrl = (process.env.SUPPORT_SERVER_URL || 'https://discord.gg/kyoka').trim();
	return [
		{
			type: 1,
			components: [
				{
					type: 3, // StringSelect
					custom_id: HELP_SELECT_ID,
					placeholder: '🏠 HOME — Click to open any Kyokaquester Help Board...',
					options: Object.values(HELP_MODULES).map((m) => ({
						label: m.label,
						value: m.key,
						emoji: { name: m.emoji },
						description: m.tagline.slice(0, 100),
						default: m.key === activeKey,
					})),
				},
			],
		},
		{
			type: 1,
			components: [
				{
					type: 2,
					style: activeKey === 'overview' ? 1 : 2,
					label: 'Help Home',
					emoji: buttonEmoji('help'),
					custom_id: `${HELP_TAB_PREFIX}overview`,
				},
				{
					type: 2,
					style: activeKey === 'quests' ? 1 : 3,
					label: 'Quests',
					emoji: buttonEmoji('quest'),
					custom_id: `${HELP_TAB_PREFIX}quests`,
				},
				{
					type: 2,
					style: activeKey === 'badges' ? 1 : 2,
					label: 'Badges',
					emoji: buttonEmoji('badge'),
					custom_id: `${HELP_TAB_PREFIX}badges`,
				},
				{
					type: 2,
					style: activeKey === 'rpc' ? 1 : 2,
					label: 'RPC & VC',
					emoji: buttonEmoji('rpc'),
					custom_id: `${HELP_TAB_PREFIX}rpc`,
				},
				{
					type: 2,
					style: activeKey === 'resellers' ? 1 : 2,
					label: 'Resellers',
					emoji: buttonEmoji('reseller'),
					custom_id: `${HELP_TAB_PREFIX}resellers`,
				},
			],
		},
		{
			type: 1,
			components: [
				{
					type: 2,
					style: 3,
					label: 'Scan Quests',
					emoji: buttonEmoji('fire'),
					custom_id: `${MENU_CUSTOM_ID_PREFIX}quests`,
				},
				{
					type: 2,
					style: 1,
					label: 'Live Countdown',
					emoji: buttonEmoji('timer'),
					custom_id: `${MENU_CUSTOM_ID_PREFIX}countdown`,
				},
				{
					type: 2,
					style: 5,
					label: 'Talk to Creator (DM)',
					emoji: buttonEmoji('dm'),
					url: `https://discord.com/users/${ownerId}`,
				},
				{
					type: 2,
					style: 5,
					label: 'Join Server',
					emoji: buttonEmoji('server'),
					url: supportUrl,
				},
			],
		},
	];
}

function formatTreeCommand(c: CommandDocEntry, prefix: string): string {
	const pfx = c.prefixUsage.replace(/\{prefix\}/g, prefix);
	const tag = c.ownerOnly ? ' `OWNER`' : '';
	return `┣ **${c.usage}** • \`${pfx}\`${tag}\n┗ _${c.summary}_`;
}

export function buildSingleCommandHelpEmbed(
	doc: CommandDocEntry,
	prefix: string,
): Record<string, any> {
	const pfx = doc.prefixUsage.replace(/\{prefix\}/g, prefix);
	return {
		title: `📖 Command Reference — /${doc.name}`,
		color: doc.ownerOnly ? 0xf1c40f : 0x5865f2,
		description: doc.summary,
		fields: [
			{ name: 'Slash Syntax', value: `\`${doc.usage}\``, inline: true },
			{ name: 'Prefix Syntax', value: `\`${pfx}\``, inline: true },
			{ name: 'Module', value: doc.category, inline: true },
			{ name: 'How It Works', value: doc.details, inline: false },
		],
		footer: {
			text: `Prefix: ${prefix} | Switch modules anytime using the dropdown menu below`,
		},
	};
}

export function buildModuleHelpEmbed(params: {
	tabKey: string;
	prefix: string;
	applicationId: string;
	runtime: ServerRuntimeStatus;
	configuredAccounts: number;
	intervalMinutes: number;
	rpcConfig: RpcConfig;
	pingMs?: number;
}): Record<string, any> {
	const mod = HELP_MODULES[params.tabKey] || HELP_MODULES.overview;
	const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${params.applicationId}&permissions=2147534848&scope=bot%20applications.commands`;
	const activeRunning = (params.runtime.activeQuests || []).filter(
		(q) => q.status === 'Running',
	).length;

	if (mod.key === 'overview') {
		const p = params.prefix;
		const base = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '')
			.trim()
			.replace(/\/+$/, '');
		const bannerUrl =
			(process.env.HELP_MEDIA_URL || '').trim() ||
			(base
				? `${base}/assets/kyoka-banner.jpg`
				: 'https://raw.githubusercontent.com/ruthupavangoud2009-cmd/Kyoka-quest/main/assets/kyoka-banner.jpg');
		const avatarUrl = base
			? `${base}/assets/kyoka-avatar.jpg`
			: 'https://raw.githubusercontent.com/ruthupavangoud2009-cmd/Kyoka-quest/main/assets/kyoka-avatar.jpg';

		return {
			title: `${inlineEmoji('owner')} Kyokaquester — Help Home (${COMMAND_DOCS.length} Commands)`,
			color: 0x8b5cf6,
			thumbnail: { url: avatarUrl },
			image: { url: bannerUrl },
			description: [
				`**${inlineEmoji('crown')} KYOKAQUESTER** • *Developed by @Aizen* (<@1505515188991033409>)`,
				`-# Ping: **${params.pingMs ?? 1}ms**  ·  Prefix: \`${p}\`  ·  Active Quests: **${activeRunning}**`,
				``,
				`**HELP MENU**`,
				`${inlineEmoji('star')} Easy to guide`,
				`${inlineEmoji('quest')} Does ur quests for you`,
				`${inlineEmoji('badge')} Gets you badges *(Hrs Played, Streamer, Games Tried)*`,
				`${inlineEmoji('rpc')} RPC & 24/7 VC Live Stream`,
				``,
				`**📋 Help Boards** *(select from the **HOME** dropdown below)*`,
				`1️⃣ **Help Home** — Overview & Quick-Start`,
				`2️⃣ **Quests Help Board** — \`/quests\`, \`/run\`, \`/claim\`, \`/countdown\``,
				`3️⃣ **Badge Help Board** — \`/badgemax\`, \`/badges\`, Hrs Played, Streamer, HypeSquad`,
				`4️⃣ **RPC & VC Help Board** — \`/rpc\`, \`/vc\`, \`/myacconline\`, GTA6, Minecraft`,
				`5️⃣ **Resellers & Tickets Board** — \`/resellerpannel\`, \`/ticket\`, \`/buy\`, \`/redeem\``,
				`6️⃣ **Owner / Botadmin** — \`/panel\`, \`/owner\`, \`/addreseller\`, \`/botlogs\``,
				``,
				`**About Creator** • Click **Talk to Creator (DM)** or **Join Server** below!`,
				`-# 🌐 [Invite Kyokaquester](${inviteUrl})  ·  Developed by **@Aizen**`,
			].join('\n'),
			footer: {
				text: `HOME • Click dropdown or colorful buttons below • Scan Interval: ${params.intervalMinutes}m`,
			},
		};
	}

	const entries = COMMAND_DOCS.filter((c) => c.category === mod.category);
	const fields: any[] = [];

	if (mod.key === 'rpc') {
		fields.push({
			name: '🔥 1-Click Presets (Custom Status + GTA6 Troll + RPC)',
			value: Object.entries(RPC_PRESETS)
				.map(([k, v]) => `\`${k}\` — **${v.label}**`)
				.join(' • '),
		});
		fields.push({
			name: '💻 Usage Examples',
			value: [
				`\`${params.prefix}rpc\` — Open interactive preset studio & custom modal wizard`,
				`\`${params.prefix}rpc preset gta6_troll\` — Launch GTA VI Multiplayer Mode preset`,
				`\`${params.prefix}rpc spotify "Starboy" "The Weeknd"\` — Listening RPC`,
				`\`${params.prefix}rpc desktop\` — Download local Desktop IPC script w/ clickable buttons`,
			].join('\n'),
		});
	} else if (mod.key === 'owner') {
		fields.push({
			name: '⚡ Fast Prefix Shortcuts & Owner Actions',
			value: [
				`\`${params.prefix}prefix !\` — Change prefix • \`${params.prefix}interval 5\` — Scan speed (\`0\` pauses)`,
				`\`${params.prefix}runall\` — Run all accounts • \`${params.prefix}owner skip <id>\` — Blacklist quest`,
				`\`${params.prefix}owner gatetext .gg/kyoka\` • \`${params.prefix}owner gate off\` — Status/Bio lock`,
				`\`${params.prefix}owner botadmin add <uid>\` — Admin status access • \`${params.prefix}owner ban <uid>\` • \`${params.prefix}sync\``,
			].join('\n'),
		});
	}

	return {
		title: `${mod.emoji} ${mod.label} — Kyoka Quest Module`,
		color: mod.color,
		description:
			`*${mod.tagline}*\n\n` +
			entries.map((c) => formatTreeCommand(c, params.prefix)).join('\n\n'),
		fields,
		footer: {
			text: `Prefix: ${params.prefix} | Tip: run /help command:<name> for deep reference`,
		},
	};
}
