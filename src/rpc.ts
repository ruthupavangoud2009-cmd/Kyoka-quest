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
	largeImageUrl?: string;
	smallImageKey?: string;
	smallImageText?: string;
	smallImageUrl?: string;
	party?: { id: string; size: [number, number] };
	startTimestamp?: number | null;
	endTimestamp?: number | null;
	buttons?: RpcButton[];
	updatedAt?: string;
}

export interface DiscordPresenceUpdateData {
	since: number;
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
 * Built-in realistic player Rich Presence presets merged from:
 * - custom-discord-status-main (Minecraft, Dota 2, Terraria, GTA VI)
 * - gta6-rpc-troll-main (GTA VI Multiplayer Beta + buttons for Desktop IPC)
 * - Discord-RPC-Selfbot-main (Spotify, Twitch)
 */
export const RPC_PRESETS: Record<
	string,
	{ label: string; description: string; config: Partial<RpcConfig> }
> = {
	kyoka_quester: {
		label: 'Kyoka Quester',
		description: 'Playing Kyoka Quester — Auto Quest & RPC',
		config: {
			mode: 'game',
			name: 'Kyoka Quester',
			details: 'Auto Quest & RPC',
			state: '⚡ Quests • Music • 24/7 Voice',
			largeImageUrl:
				'https://raw.githubusercontent.com/ruthupavangoud2009-cmd/Kyoka-quest/main/assets/kyoka-avatar.jpg',
			largeImageText: 'Kyoka Quester • Auto Quest & RPC',
			smallImageUrl:
				'https://raw.githubusercontent.com/ruthupavangoud2009-cmd/Kyoka-quest/main/assets/kyoka-banner.jpg',
			smallImageText: 'Free • Fast • Reliable',
			buttons: [
				{ label: '⚡ Kyoka Quest Solver', url: 'https://discord.com' },
				{ label: '✨ Auto Quest & RPC', url: 'https://discord.com' },
			],
		},
	},
	gta6: {
		label: 'GTA VI',
		description: 'Playing Grand Theft Auto VI (Verified App ID from custom-discord-status)',
		config: {
			mode: 'game',
			applicationId: '1445160676522856458',
			name: 'Grand Theft Auto VI',
			state: 'In the game',
		},
	},
	gta6_troll: {
		label: 'GTA6 Troll',
		description: 'Playing Grand Theft Auto VI — Multiplayer Mode (gta6-rpc-troll)',
		config: {
			mode: 'game',
			applicationId: '1540711673889824928',
			name: 'Grand Theft Auto VI',
			details: 'Multiplayer Mode',
			largeImageKey: 'gamelogo',
			largeImageText: 'v0.861 Beta',
			party: { id: 'gta6-beta-1', size: [8, 32] },
			buttons: [
				{ label: 'Get GTA VI', url: 'https://aka.ms/confidential' },
				{ label: 'Join Beta', url: 'https://aka.ms/confidential' },
			],
		},
	},
	minecraft: {
		label: 'Minecraft',
		description: 'Playing Minecraft (Verified App ID from custom-discord-status)',
		config: {
			mode: 'game',
			applicationId: '1402418491272986635',
			name: 'Minecraft',
			state: 'In the game',
		},
	},
	valorant: {
		label: 'VALORANT',
		description: 'Playing VALORANT — Competitive (2 of 5)',
		config: {
			mode: 'game',
			applicationId: '700136079562375258',
			name: 'VALORANT',
			details: 'Competitive',
			state: 'In Game',
			party: { id: 'val-party-1', size: [2, 5] },
		},
	},
	dota2: {
		label: 'Dota 2',
		description: 'Playing Dota 2 (Verified App ID from custom-discord-status)',
		config: {
			mode: 'game',
			applicationId: '356875988589740042',
			name: 'Dota 2',
			state: 'In the game',
		},
	},
	terraria: {
		label: 'Terraria',
		description: 'Playing Terraria (Verified App ID from custom-discord-status)',
		config: {
			mode: 'game',
			applicationId: '1402418344912752671',
			name: 'Terraria',
			state: 'In the game',
		},
	},
	spotify: {
		label: 'Spotify Chill',
		description: 'Listening to Spotify — Blinding Lights • The Weeknd',
		config: {
			mode: 'spotify',
			name: 'Spotify',
			details: 'Blinding Lights',
			state: 'The Weeknd',
			largeImageKey: 'spotify:ab67616d0000b2738863bc11d2aa12b54f5aeb36',
			largeImageText: 'After Hours',
		},
	},
	twitch: {
		label: 'Twitch Stream',
		description: 'Streaming Grand Theft Auto VI live on Twitch',
		config: {
			mode: 'twitch',
			applicationId: '1445160676522856458',
			name: 'Twitch',
			details: 'Grand Theft Auto VI',
			state: 'Live on Twitch',
			url: 'https://www.twitch.tv/rockstargames',
			largeImageKey: 'twitch:rockstargames',
			largeImageText: 'Live on Twitch',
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
		val: 'valorant',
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
 * Resolve Discord application image asset names while supporting direct IDs, `spotify:`, and URLs.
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
		trimmed.startsWith('twitch:') ||
		/^\d{15,22}$/.test(trimmed)
	) {
		return { id: trimmed };
	}

	if (/^https?:\/\//i.test(trimmed)) {
		return null;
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
		// Fall back cleanly to raw key
	}
	return { id: trimmed };
}

/**
 * Build realistic Discord Gateway PresenceUpdate (Opcode 3) payload for User & Bot profiles.
 */
export async function buildPresencePayload(
	config: RpcConfig,
	fetchImpl: typeof fetch = fetch,
): Promise<DiscordPresenceUpdateData> {
	const status: OnlineStatusMode = config.status || 'online';
	const since = status === 'idle' ? Date.now() : 0;

	if (!config.enabled || config.mode === 'off') {
		return {
			since,
			activities: [],
			status,
			afk: status === 'idle',
		};
	}

	const hasRichCustomFields = Boolean(
		config.details ||
			config.applicationId ||
			config.largeImageKey ||
			config.largeImageUrl ||
			config.smallImageKey ||
			config.smallImageUrl ||
			(config.name && config.name !== 'Custom Status') ||
			(Array.isArray(config.buttons) && config.buttons.length > 0),
	);

	if (config.mode === 'custom' && !hasRichCustomFields) {
		return {
			since,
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
	if (config.party?.id && Array.isArray(config.party?.size)) {
		activity.party = {
			id: config.party.id,
			size: config.party.size,
		};
	}

	if (config.startTimestamp || config.endTimestamp) {
		activity.timestamps = {};
		if (config.startTimestamp) activity.timestamps.start = Number(config.startTimestamp);
		if (config.endTimestamp) activity.timestamps.end = Number(config.endTimestamp);
	} else {
		activity.timestamps = { start: Date.now() };
	}

	if (config.mode === 'spotify') {
		activity.type = ACTIVITY_LISTENING;
		activity.name = config.name || 'Spotify';
		activity.id = 'spotify:1';
		activity.flags = (1 << 4) | (1 << 5);
		if (!config.endTimestamp) {
			activity.timestamps = {
				start: Number(config.startTimestamp || Date.now()),
				end: Number(config.startTimestamp || Date.now()) + 210_000,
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
		activity.application_id = config.applicationId || FALLBACK_EXTERNAL_APP_ID;
	}

	if (Array.isArray(config.buttons) && config.buttons.length > 0) {
		const validButtons = config.buttons
			.filter((b) => b?.label && b?.url && /^https?:\/\//i.test(b.url))
			.slice(0, 2);
		if (validButtons.length > 0) {
			activity.buttons = validButtons.map((b) => b.label.slice(0, 32));
			activity.metadata = {
				button_urls: validButtons.map((b) => b.url),
			};
		}
	}

	const appForAssets =
		config.mode === 'game' || config.mode === 'twitch' || config.mode === 'custom'
			? config.applicationId || FALLBACK_EXTERNAL_APP_ID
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

	return {
		since,
		activities: [activity],
		status,
		afk: status === 'idle',
	};
}

const externalAssetCache = new Map<string, string>();
const FALLBACK_EXTERNAL_APP_ID = '1445160676522856458';

/**
 * Uses Discord's `/applications/{appId}/external-assets` endpoint (authenticated with user token)
 * to convert external `https://...` image URLs into real `mp:external/...` CDN paths so logos appear on profiles.
 */
export async function resolveExternalRpcAssets(
	config: RpcConfig,
	userToken?: string,
	fetchImpl: typeof fetch = fetch,
): Promise<RpcConfig> {
	const next: RpcConfig = { ...config };
	const largeUrl =
		next.largeImageUrl ||
		(next.largeImageKey && /^https?:\/\//i.test(next.largeImageKey)
			? next.largeImageKey
			: undefined);
	const smallUrl =
		next.smallImageUrl ||
		(next.smallImageKey && /^https?:\/\//i.test(next.smallImageKey)
			? next.smallImageKey
			: undefined);

	const urlsToResolve = [largeUrl, smallUrl].filter(
		(u): u is string => Boolean(u && /^https?:\/\//i.test(u)),
	);

	if (userToken && urlsToResolve.length > 0) {
		const candidateApps = Array.from(
			new Set([next.applicationId, FALLBACK_EXTERNAL_APP_ID].filter(Boolean)),
		) as string[];

		for (const appId of candidateApps) {
			const uncached = urlsToResolve.filter(
				(u) => !externalAssetCache.has(`${appId}:${u}`),
			);
			if (uncached.length > 0) {
				try {
					const res = await fetchImpl(
						`https://discord.com/api/v9/applications/${appId}/external-assets`,
						{
							method: 'POST',
							headers: {
								Authorization: userToken,
								'Content-Type': 'application/json',
								'User-Agent':
									'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
								Origin: 'https://discord.com',
								Referer: 'https://discord.com/channels/@me',
							},
							body: JSON.stringify({ urls: uncached }),
						},
					);
					if (res.ok) {
						const data = (await res.json()) as {
							url?: string;
							external_asset_path?: string;
						}[];
						if (Array.isArray(data)) {
							for (const item of data) {
								if (item?.url && item?.external_asset_path) {
									const mpPath = item.external_asset_path.startsWith('mp:')
										? item.external_asset_path
										: `mp:${item.external_asset_path}`;
									externalAssetCache.set(`${appId}:${item.url}`, mpPath);
								}
							}
						}
					}
				} catch {
					// Fall back gracefully
				}
			}

			const resolvedLarge = largeUrl ? externalAssetCache.get(`${appId}:${largeUrl}`) : undefined;
			const resolvedSmall = smallUrl ? externalAssetCache.get(`${appId}:${smallUrl}`) : undefined;
			if (resolvedLarge) {
				next.largeImageKey = resolvedLarge;
				if (!next.applicationId) next.applicationId = appId;
			}
			if (resolvedSmall) {
				next.smallImageKey = resolvedSmall;
				if (!next.applicationId) next.applicationId = appId;
			}
			if (resolvedLarge || resolvedSmall) break;
		}
	}

	// If Twitch streaming has no external mp: asset yet, use twitch:<channel> so Discord never renders '?'
	if (next.mode === 'twitch' && (!next.largeImageKey || /^https?:\/\//i.test(next.largeImageKey))) {
		const m = String(next.url || '').match(/twitch\.tv\/([a-zA-Z0-9_]+)/i);
		next.largeImageKey = `twitch:${m ? m[1] : 'discord'}`;
	}

	return next;
}

/**
 * Push a live PresenceUpdate (Opcode 3) across shard 0 of a ClientQuest instance.
 */
export async function applyGatewayPresence(
	websocketManager: { send: (shardId: number, payload: any) => Promise<void> },
	config: RpcConfig,
	fetchImpl: typeof fetch = fetch,
	userToken?: string,
): Promise<DiscordPresenceUpdateData> {
	const resolvedCfg = await resolveExternalRpcAssets(config, userToken, fetchImpl);
	const d = await buildPresencePayload(resolvedCfg, fetchImpl);
	await websocketManager.send(0, {
		op: 3,
		d,
	});
	return d;
}

/**
 * Generate a standalone Node discord-rpc IPC script (supports custom buttons locally on PC).
 */
export function generateDesktopRpcScript(config: RpcConfig): string {
	const clientId = config.applicationId || '1445160676522856458';
	const activity: Record<string, any> = {
		details: config.details || config.name || 'Kyoka Quest',
		state: config.state || 'In Online Session',
		timestamps: { start: Date.now() },
	};
	if (config.party) activity.party = config.party;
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
	return parts.join(' | ');
}
