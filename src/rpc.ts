export type RpcMode =
	| 'game'
	| 'spotify'
	| 'twitch'
	| 'watching'
	| 'competing'
	| 'custom'
	| 'off';

export type OnlineStatusMode = 'online' | 'idle' | 'dnd' | 'invisible';

export interface RpcButton {
	label: string;
	url: string;
}

export interface RpcConfig {
	enabled: boolean;
	mode: RpcMode;
	status: OnlineStatusMode;
	target: 'bot' | 'user';
	preset?: string;
	applicationId?: string;
	name: string;
	details?: string;
	state?: string;
	url?: string;
	largeImageKey?: string;
	largeImageText?: string;
	smallImageKey?: string;
	smallImageText?: string;
	startTimestamp?: number | null;
	endTimestamp?: number | null;
	buttons?: RpcButton[];
	updatedAt?: string;
}

export interface DiscordPresenceUpdateData {
	since: number | null;
	activities: Record<string, any>[];
	status: OnlineStatusMode;
	afk: boolean;
}

const ACTIVITY_PLAYING = 0;
const ACTIVITY_STREAMING = 1;
const ACTIVITY_LISTENING = 2;
const ACTIVITY_WATCHING = 3;
const ACTIVITY_CUSTOM = 4;
const ACTIVITY_COMPETING = 5;

const VALID_MODES = new Set<string>([
	'game',
	'spotify',
	'twitch',
	'watching',
	'competing',
	'custom',
	'off',
]);
const VALID_STATUSES = new Set<string>(['online', 'idle', 'dnd', 'invisible']);

/**
 * Built-in Rich Presence presets merged from:
 * - custom-discord-status-main (Minecraft, Dota 2, Terraria, GTA VI)
 * - gta6-rpc-troll-main (GTA VI Multiplayer Mode + buttons)
 * - Discord-RPC-Selfbot-main (Spotify, Twitch)
 */
export const RPC_PRESETS: Record<
	string,
	{ label: string; description: string; config: Partial<RpcConfig> }
> = {
	minecraft: {
		label: 'Minecraft',
		description: 'Minecraft game RPC with live elapsed timer',
		config: {
			mode: 'game',
			applicationId: '1402418491272986635',
			name: 'Minecraft',
			details: 'Survival World',
			state: 'In the game',
		},
	},
	dota2: {
		label: 'Dota 2',
		description: 'Dota 2 game RPC with live match timer',
		config: {
			mode: 'game',
			applicationId: '356875988589740042',
			name: 'Dota 2',
			details: 'Ranked Match',
			state: 'In the game',
		},
	},
	terraria: {
		label: 'Terraria',
		description: 'Terraria game RPC with live elapsed timer',
		config: {
			mode: 'game',
			applicationId: '1402418344912752671',
			name: 'Terraria',
			details: 'Master Mode',
			state: 'In the game',
		},
	},
	gta6: {
		label: 'GTA VI',
		description: 'Grand Theft Auto VI RPC status',
		config: {
			mode: 'game',
			applicationId: '1445160676522856458',
			name: 'Grand Theft Auto VI',
			details: 'Vice City Online',
			state: 'In the game',
		},
	},
	gta6_troll: {
		label: 'GTA6 Troll',
		description: 'GTA VI Multiplayer Beta RPC preset with gamelogo & clickable buttons',
		config: {
			mode: 'game',
			applicationId: '1540711673889824928',
			name: 'Grand Theft Auto VI',
			details: 'Multiplayer Mode',
			state: 'Vice City Session',
			largeImageKey: 'gamelogo',
			largeImageText: 'v0.861 Beta',
			buttons: [
				{ label: 'Get GTA VI', url: 'https://aka.ms/confidential' },
				{ label: 'Join Beta', url: 'https://aka.ms/confidential' },
			],
		},
	},
	spotify: {
		label: 'Spotify Chill',
		description: 'Spotify Listening Rich Presence with track timer',
		config: {
			mode: 'spotify',
			name: 'Spotify',
			details: 'Night Drive',
			state: 'Kyoka Mix',
		},
	},
	twitch: {
		label: 'Twitch Stream',
		description: 'Purple Streaming RPC status with Twitch link',
		config: {
			mode: 'twitch',
			name: 'Twitch',
			details: 'Kyoka Quest 24/7 Live',
			state: 'Completing Discord Quests',
			url: 'https://www.twitch.tv/discord',
		},
	},
};

export function buildPresetRpcConfig(
	presetName: string,
	overrides: Partial<RpcConfig> = {},
): RpcConfig | null {
	const key = presetName.trim().toLowerCase().replace(/[\s-]+/g, '_');
	const aliasMap: Record<string, string> = {
		gta6troll: 'gta6_troll',
		gta_vi: 'gta6',
		gtavi: 'gta6',
		mc: 'minecraft',
		dota: 'dota2',
		spotify_chill: 'spotify',
		twitch_live: 'twitch',
	};
	const resolvedKey = aliasMap[key] || key;
	const entry = RPC_PRESETS[resolvedKey];
	if (!entry) return null;
	const base = defaultRpcConfig();
	return {
		...base,
		...entry.config,
		...overrides,
		preset: resolvedKey,
		enabled: true,
		startTimestamp: overrides.startTimestamp ?? Date.now(),
		updatedAt: new Date().toISOString(),
	};
}

export function defaultRpcConfig(): RpcConfig {
	const envModeRaw = (process.env.RPC_MODE || 'off').trim().toLowerCase();
	const mode: RpcMode = VALID_MODES.has(envModeRaw)
		? (envModeRaw as RpcMode)
		: 'off';
	const envStatusRaw = (process.env.RPC_STATUS || 'online').trim().toLowerCase();
	const status: OnlineStatusMode = VALID_STATUSES.has(envStatusRaw)
		? (envStatusRaw as OnlineStatusMode)
		: 'online';

	return {
		enabled: mode !== 'off',
		mode,
		status,
		target:
			(process.env.RPC_TARGET || '').trim().toLowerCase() === 'user'
				? 'user'
				: 'bot',
		applicationId: (process.env.RPC_APP_ID || '').trim() || undefined,
		name: (process.env.RPC_NAME || 'Kyoka Quest • 24/7').trim(),
		details: (process.env.RPC_DETAILS || '').trim() || undefined,
		state: (process.env.RPC_STATE || '').trim() || undefined,
		url: (process.env.RPC_URL || '').trim() || undefined,
		largeImageKey: (process.env.RPC_LARGE_IMAGE || '').trim() || undefined,
		largeImageText: (process.env.RPC_LARGE_TEXT || '').trim() || undefined,
		smallImageKey: (process.env.RPC_SMALL_IMAGE || '').trim() || undefined,
		smallImageText: (process.env.RPC_SMALL_TEXT || '').trim() || undefined,
		startTimestamp: process.env.RPC_START_TIMESTAMP
			? Number(process.env.RPC_START_TIMESTAMP) || Date.now()
			: null,
		endTimestamp: process.env.RPC_END_TIMESTAMP
			? Number(process.env.RPC_END_TIMESTAMP) || null
			: null,
		buttons: [],
	};
}

export function normalizeRpcMode(raw: string | undefined): RpcMode | null {
	if (!raw) return null;
	const lower = raw.trim().toLowerCase();
	if (VALID_MODES.has(lower)) return lower as RpcMode;
	if (lower === 'playing' || lower === 'play') return 'game';
	if (lower === 'streaming' || lower === 'stream') return 'twitch';
	if (lower === 'listening' || lower === 'music') return 'spotify';
	if (lower === 'watch') return 'watching';
	if (lower === 'clear' || lower === 'none' || lower === 'disable') return 'off';
	return null;
}

export function normalizeOnlineStatus(raw: string | undefined): OnlineStatusMode | null {
	if (!raw) return null;
	const lower = raw.trim().toLowerCase();
	return VALID_STATUSES.has(lower) ? (lower as OnlineStatusMode) : null;
}

export interface ResolvedAsset {
	id: string;
	name?: string;
}

/**
 * Resolve Discord application image asset names (like Discord-RPC-Selfbot/utils/discord.js)
 * while supporting direct IDs, `spotify:` image keys, and `mp:external/...` URLs.
 */
export async function resolveDiscordAsset(
	applicationId: string | undefined,
	key: string | undefined,
	fetchImpl: typeof fetch = fetch,
): Promise<ResolvedAsset | null> {
	if (!key) return null;
	const trimmed = key.trim();
	if (!trimmed) return null;

	if (
		trimmed.startsWith('spotify:') ||
		trimmed.startsWith('mp:') ||
		/^\d{15,22}$/.test(trimmed)
	) {
		return { id: trimmed };
	}

	if (/^https?:\/\//i.test(trimmed)) {
		return {
			id: `mp:external/kyoka/${trimmed.replace(/^https?:\/\//i, '')}`,
		};
	}

	if (!applicationId) {
		return { id: trimmed };
	}

	try {
		const res = await fetchImpl(
			`https://discord.com/api/v10/oauth2/applications/${applicationId}/assets`,
		);
		if (!res.ok) return { id: trimmed };
		const assets = (await res.json()) as { id: string; name: string }[];
		const matched = Array.isArray(assets)
			? assets.find((a) => a?.name === trimmed || a?.id === trimmed)
			: undefined;
		if (matched) {
			return { id: String(matched.id), name: String(matched.name) };
		}
	} catch {
		// Fall back cleanly to raw key on network/API failure
	}
	return { id: trimmed };
}

/**
 * Build standard Discord Gateway PresenceUpdate (Opcode 3) payload for Game, Spotify, Twitch,
 * Watching, Competing, Custom, or Off RPC modes.
 */
export async function buildPresencePayload(
	config: RpcConfig,
	fetchImpl: typeof fetch = fetch,
): Promise<DiscordPresenceUpdateData> {
	const status: OnlineStatusMode = config.status || 'online';
	if (!config.enabled || config.mode === 'off') {
		return {
			since: status === 'idle' ? Date.now() : null,
			activities: [],
			status,
			afk: status === 'idle',
		};
	}

	if (config.mode === 'custom') {
		return {
			since: status === 'idle' ? Date.now() : null,
			activities: [
				{
					name: 'Custom Status',
					type: ACTIVITY_CUSTOM,
					state: config.state || config.name || 'Kyoka Quest • 24/7',
				},
			],
			status,
			afk: status === 'idle',
		};
	}

	const activity: Record<string, any> = {
		name: config.name || 'Kyoka Quest',
		type: ACTIVITY_PLAYING,
	};

	if (config.details) activity.details = config.details;
	if (config.state) activity.state = config.state;

	if (config.startTimestamp || config.endTimestamp) {
		activity.timestamps = {};
		if (config.startTimestamp) activity.timestamps.start = Number(config.startTimestamp);
		if (config.endTimestamp) activity.timestamps.end = Number(config.endTimestamp);
	}

	if (config.mode === 'spotify') {
		activity.type = ACTIVITY_LISTENING;
		activity.name = config.name || 'Spotify';
		activity.id = 'spotify:1';
		activity.flags = (1 << 4) | (1 << 5);
		if (!activity.timestamps) {
			activity.timestamps = {
				start: Date.now(),
				end: Date.now() + 210_000,
			};
		}
	} else if (config.mode === 'twitch') {
		activity.type = ACTIVITY_STREAMING;
		activity.name = config.name || 'Twitch';
		activity.url =
			config.url && /^https?:\/\/(www\.)?(twitch\.tv|youtube\.com)\//i.test(config.url)
				? config.url
				: 'https://www.twitch.tv/discord';
		if (config.applicationId) {
			activity.application_id = config.applicationId;
		}
	} else if (config.mode === 'watching') {
		activity.type = ACTIVITY_WATCHING;
	} else if (config.mode === 'competing') {
		activity.type = ACTIVITY_COMPETING;
	} else {
		activity.type = ACTIVITY_PLAYING;
		if (config.applicationId) {
			activity.application_id = config.applicationId;
		}
	}

	const appForAssets =
		config.mode === 'game' || config.mode === 'twitch'
			? config.applicationId
			: undefined;

	const [largeAsset, smallAsset] = await Promise.all([
		resolveDiscordAsset(appForAssets, config.largeImageKey, fetchImpl),
		resolveDiscordAsset(appForAssets, config.smallImageKey, fetchImpl),
	]);

	if (largeAsset || smallAsset || config.largeImageText || config.smallImageText) {
		activity.assets = {};
		if (largeAsset) activity.assets.large_image = largeAsset.id;
		if (config.largeImageText || largeAsset?.name) {
			activity.assets.large_text = config.largeImageText || largeAsset?.name;
		}
		if (smallAsset) activity.assets.small_image = smallAsset.id;
		if (config.smallImageText || smallAsset?.name) {
			activity.assets.small_text = config.smallImageText || smallAsset?.name;
		}
	}

	// Custom clickable RPC buttons (User Gateway supports buttons + metadata.button_urls)
	if (config.target === 'user' && Array.isArray(config.buttons) && config.buttons.length > 0) {
		const validButtons = config.buttons
			.filter((b) => b?.label && /^https?:\/\//i.test(b.url || ''))
			.slice(0, 2);
		if (validButtons.length > 0) {
			activity.buttons = validButtons.map((b) => b.label.slice(0, 32));
			activity.metadata = {
				button_urls: validButtons.map((b) => b.url),
			};
		}
	}

	return {
		since: status === 'idle' ? Date.now() : null,
		activities: [activity],
		status,
		afk: status === 'idle',
	};
}

/**
 * Push a live PresenceUpdate (Opcode 3) across active Gateway shards of a ClientQuest instance.
 */
export async function applyGatewayPresence(
	websocketManager: { send: (shardId: number, payload: any) => Promise<void> },
	config: RpcConfig,
	fetchImpl: typeof fetch = fetch,
): Promise<DiscordPresenceUpdateData> {
	const d = await buildPresencePayload(config, fetchImpl);
	await websocketManager.send(0, {
		op: 3,
		d,
	});
	return d;
}

/**
 * Generate a standalone Node discord-rpc IPC script (for users wanting local Desktop Rich Presence
 * presets such as GTA VI / Minecraft with clickable buttons without uploading a user token).
 */
export function generateDesktopRpcScript(config: RpcConfig): string {
	const clientId = config.applicationId || '1402418491272986635';
	const activity: Record<string, any> = {
		details: config.details || config.name || 'Kyoka Quest',
		state: config.state || 'Online 24/7',
		timestamps: { start: Date.now() },
	};
	if (config.largeImageKey || config.smallImageKey) {
		activity.assets = {};
		if (config.largeImageKey) activity.assets.large_image = config.largeImageKey;
		if (config.largeImageText) activity.assets.large_text = config.largeImageText;
		if (config.smallImageKey) activity.assets.small_image = config.smallImageKey;
		if (config.smallImageText) activity.assets.small_text = config.smallImageText;
	}
	if (Array.isArray(config.buttons) && config.buttons.length > 0) {
		activity.buttons = config.buttons.slice(0, 2);
	}
	return [
		'// Run locally with: npm i discord-rpc && node kyoka-desktop-rpc.js',
		'const rpc = require("discord-rpc");',
		'const client = new rpc.Client({ transport: "ipc" });',
		'',
		'client.on("ready", () => {',
		'  console.log("Kyoka Desktop RPC active!");',
		`  client.request("SET_ACTIVITY", { pid: process.pid, activity: ${JSON.stringify(activity, null, 2)} });`,
		'});',
		'',
		`client.login({ clientId: ${JSON.stringify(clientId)} }).catch(console.error);`,
		'',
	].join('\n');
}

export function describeRpcConfig(config: RpcConfig): string {
	if (!config.enabled || config.mode === 'off') {
		return `RPC Off (Status: ${config.status})`;
	}
	const parts = [
		`Mode: **${config.mode.toUpperCase()}**`,
		`Target: **${config.target.toUpperCase()}**`,
		`Status: **${config.status}**`,
		`Title: **${config.name}**`,
	];
	if (config.preset) parts.push(`Preset: \`${config.preset}\``);
	if (config.details) parts.push(`Details: ${config.details}`);
	if (config.state) parts.push(`State: ${config.state}`);
	if (config.url) parts.push(`URL: ${config.url}`);
	if (config.buttons?.length) {
		parts.push(`Buttons: ${config.buttons.map((b) => b.label).join(', ')}`);
	}
	return parts.join(' | ');
}
