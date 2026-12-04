import { Constants } from './constants';

export type DiscordAccountMode = 'bot' | 'user';

export interface DiscordAccountInfo {
	mode: DiscordAccountMode;
	userId: string;
	username: string;
	authorizedPrivilegedIntents: number;
	ownerIds: string[];
}

export const DISCORD_INTENT_BITS: Record<string, number> = {
	Guilds: 1 << 0,
	GuildMembers: 1 << 1, // Privileged
	GuildModeration: 1 << 2,
	GuildExpressions: 1 << 3,
	GuildIntegrations: 1 << 4,
	GuildWebhooks: 1 << 5,
	GuildInvites: 1 << 6,
	GuildVoiceStates: 1 << 7,
	GuildPresences: 1 << 8, // Privileged
	GuildMessages: 1 << 9,
	GuildMessageReactions: 1 << 10,
	GuildMessageTyping: 1 << 11,
	DirectMessages: 1 << 12,
	DirectMessageReactions: 1 << 13,
	DirectMessageTyping: 1 << 14,
	MessageContent: 1 << 15, // Privileged
	GuildScheduledEvents: 1 << 16,
	AutoModerationConfiguration: 1 << 20,
	AutoModerationExecution: 1 << 21,
	GuildMessagePolls: 1 << 24,
	DirectMessagePolls: 1 << 25,
};

export const PRIVILEGED_INTENT_BITS: Record<string, number> = {
	GuildMembers: 1 << 1,
	GuildPresences: 1 << 8,
	MessageContent: 1 << 15,
};

export const ALL_KNOWN_INTENTS_MASK = Object.values(DISCORD_INTENT_BITS).reduce(
	(acc, bit) => acc | bit,
	0,
);

export const ALL_PRIVILEGED_INTENTS_MASK = Object.values(
	PRIVILEGED_INTENT_BITS,
).reduce((acc, bit) => acc | bit, 0);

/**
 * Kyoka Quest minimal REST-only intents (0) and unprivileged prefix intents (Guilds | GuildMessages | DirectMessages).
 */
export const REQUIRED_KYOKA_QUEST_INTENTS = 0;

export const BASE_BOT_PREFIX_INTENTS =
	DISCORD_INTENT_BITS.Guilds |
	DISCORD_INTENT_BITS.GuildMessages |
	DISCORD_INTENT_BITS.DirectMessages;

/**
 * Select valid Bot Gateway intents: always enables unprivileged prefix/DM/mention intents,
 * and adds MessageContent / GuildPresences ONLY when authorized on the Discord application.
 */
export function selectBotGatewayIntents(authorizedPrivilegedMask: number): number {
	let intents = BASE_BOT_PREFIX_INTENTS;
	if ((authorizedPrivilegedMask & PRIVILEGED_INTENT_BITS.MessageContent) !== 0) {
		intents |= PRIVILEGED_INTENT_BITS.MessageContent;
	}
	if ((authorizedPrivilegedMask & PRIVILEGED_INTENT_BITS.GuildPresences) !== 0) {
		intents |= PRIVILEGED_INTENT_BITS.GuildPresences;
	}
	return intents;
}

export interface IntentValidationResult {
	valid: boolean;
	sanitizedIntents: number;
	requestedNames: string[];
	invalidBits: number[];
	unauthorizedPrivileged: string[];
	errors: string[];
}

export function decodeIntentNames(bitmask: number): string[] {
	if (!Number.isInteger(bitmask) || bitmask < 0) return [];
	const names: string[] = [];
	for (const [name, bit] of Object.entries(DISCORD_INTENT_BITS)) {
		if ((bitmask & bit) === bit) {
			names.push(name);
		}
	}
	return names;
}

/**
 * Validate requested Gateway intents against Discord API v10 supported & privileged bits.
 */
export function validateGatewayIntents(
	rawIntents: unknown,
	authorizedPrivilegedMask = 0,
): IntentValidationResult {
	const errors: string[] = [];
	if (
		typeof rawIntents !== 'number' ||
		!Number.isInteger(rawIntents) ||
		rawIntents < 0 ||
		rawIntents > 0x7fffffff
	) {
		errors.push(
			`Invalid Gateway intents value (${String(rawIntents)}): must be a non-negative 31-bit integer bitfield.`,
		);
		return {
			valid: false,
			sanitizedIntents: REQUIRED_KYOKA_QUEST_INTENTS,
			requestedNames: [],
			invalidBits: [-1],
			unauthorizedPrivileged: [],
			errors,
		};
	}

	const unknownMask = rawIntents & ~ALL_KNOWN_INTENTS_MASK;
	const invalidBits: number[] = [];
	if (unknownMask !== 0) {
		for (let bit = 0; bit < 31; bit++) {
			if ((unknownMask & (1 << bit)) !== 0) {
				invalidBits.push(bit);
			}
		}
		errors.push(
			`Unsupported Discord Gateway intent bit(s) requested: bit(s) [${invalidBits.join(', ')}] (causes Close Code 4013: Used invalid intents).`,
		);
	}

	const unauthorizedPrivileged: string[] = [];
	for (const [name, bit] of Object.entries(PRIVILEGED_INTENT_BITS)) {
		if ((rawIntents & bit) !== 0 && (authorizedPrivilegedMask & bit) === 0) {
			unauthorizedPrivileged.push(name);
		}
	}
	if (unauthorizedPrivileged.length > 0) {
		errors.push(
			`Unauthorized Privileged Gateway Intent(s): ${unauthorizedPrivileged.join(', ')} (enable in Discord Developer Portal or omit to avoid Close Code 4014).`,
		);
	}

	const sanitizedIntents =
		rawIntents & ALL_KNOWN_INTENTS_MASK & (~ALL_PRIVILEGED_INTENTS_MASK | authorizedPrivilegedMask);

	return {
		valid: errors.length === 0,
		sanitizedIntents,
		requestedNames: decodeIntentNames(rawIntents & ALL_KNOWN_INTENTS_MASK),
		invalidBits,
		unauthorizedPrivileged,
		errors,
	};
}

/**
 * Compute authorized privileged intent bits from Discord ApplicationFlags bitmask.
 * ApplicationFlags:
 * - GatewayPresence (1<<12), GatewayPresenceLimited (1<<13)
 * - GatewayGuildMembers (1<<14), GatewayGuildMembersLimited (1<<15)
 * - GatewayMessageContent (1<<18), GatewayMessageContentLimited (1<<19)
 */
export function privilegedMaskFromAppFlags(flags: number): number {
	if (!Number.isFinite(flags) || flags <= 0) return 0;
	let mask = 0;
	if ((flags & ((1 << 12) | (1 << 13))) !== 0) {
		mask |= PRIVILEGED_INTENT_BITS.GuildPresences;
	}
	if ((flags & ((1 << 14) | (1 << 15))) !== 0) {
		mask |= PRIVILEGED_INTENT_BITS.GuildMembers;
	}
	if ((flags & ((1 << 18) | (1 << 19))) !== 0) {
		mask |= PRIVILEGED_INTENT_BITS.MessageContent;
	}
	return mask;
}

/**
 * Build exact Discord Gateway Identify.d payload matching token type:
 * - Bot tokens REQUIRE numeric `intents` and standard bot properties (never capabilities: 0).
 * - User tokens use `capabilities: 0` + desktop properties without `intents`.
 */
export function buildIdentifyData(
	rawData: Record<string, any>,
	mode: DiscordAccountMode,
	validatedIntents: number,
): Record<string, any> {
	if (mode === 'bot') {
		return {
			token: rawData.token,
			intents: validatedIntents,
			properties: {
				os: process.platform,
				browser: 'Kyoka Quest',
				device: 'Kyoka Quest',
			},
			compress: Boolean(rawData.compress),
			...(rawData.shard ? { shard: rawData.shard } : {}),
			...(rawData.presence ? { presence: rawData.presence } : {}),
		};
	}

	return {
		token: rawData.token,
		properties: {
			...Constants.Properties,
			is_fast_connect: false,
			gateway_connect_reasons: 'AppSkeleton',
		},
		capabilities: 0,
		presence: rawData.presence,
		compress: rawData.compress,
		client_state: {
			guild_versions: {},
		},
	};
}

/**
 * Probe Discord REST /users/@me cleanly on startup to distinguish Bot tokens vs User tokens
 * and validate authorized intents before attempting WebSocket Gateway Identify.
 */
export function sanitizeDiscordToken(raw: string): string {
	let t = String(raw || '').trim();
	// Strip surrounding quotes or backticks from DevTools copy-paste
	t = t.replace(/^["'`]+|["'`]+$/g, '').trim();
	t = t.replace(/^(?:Bot|Bearer)\s+/i, '').trim();
	t = t.replace(/[\r\n\s]+/g, '');
	return t;
}

export async function detectDiscordAccount(
	token: string,
	fetchImpl: typeof fetch = fetch,
): Promise<DiscordAccountInfo> {
	const clean = sanitizeDiscordToken(token);

	// 1. Check Bot Application token first
	const botRes = await fetchImpl('https://discord.com/api/v10/users/@me', {
		headers: {
			Authorization: `Bot ${clean}`,
			'User-Agent': 'KyokaQuest (https://github.com/ruthupavangoud2009-cmd/Kyoka-quest, 1.2.0)',
		},
	});
	if (botRes.ok) {
		const user = (await botRes.json()) as any;
		let authPrivMask = 0;
		const ownerSet = new Set<string>();
		try {
			const appRes = await fetchImpl('https://discord.com/api/v10/applications/@me', {
				headers: {
					Authorization: `Bot ${clean}`,
					'User-Agent': 'KyokaQuest (https://github.com/ruthupavangoud2009-cmd/Kyoka-quest, 1.2.0)',
				},
			});
			if (appRes.ok) {
				const app = (await appRes.json()) as any;
				authPrivMask = privilegedMaskFromAppFlags(Number(app?.flags || 0));
				if (app?.owner?.id) ownerSet.add(String(app.owner.id));
				if (app?.team?.owner_user_id) ownerSet.add(String(app.team.owner_user_id));
				if (Array.isArray(app?.team?.members)) {
					for (const member of app.team.members) {
						if (member?.user?.id) ownerSet.add(String(member.user.id));
					}
				}
			}
		} catch {
			// Ignore optional /applications/@me error
		}
		return {
			mode: 'bot',
			userId: String(user.id),
			username: String(user.username || 'bot'),
			authorizedPrivilegedIntents: authPrivMask,
			ownerIds: Array.from(ownerSet),
		};
	}

function decodeUserIdFromToken(token: string): string | null {
	const firstPart = token.split('.')[0]?.trim();
	if (!firstPart) return null;
	try {
		const decoded = Buffer.from(firstPart, 'base64').toString('utf8').trim();
		return /^\d{15,22}$/.test(decoded) ? decoded : null;
	} catch {
		return null;
	}
}

function buildDesktopCheckHeaders(token: string): Record<string, string> {
	const props = Buffer.from(
		JSON.stringify({
			os: 'Windows',
			browser: 'Chrome',
			device: '',
			system_locale: 'en-US',
			browser_user_agent:
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
			browser_version: '134.0.0.0',
			os_version: '10',
			release_channel: 'stable',
			client_build_number: 522553,
		}),
	).toString('base64');
	return {
		Authorization: token,
		'User-Agent':
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
		'X-Super-Properties': props,
		Origin: 'https://discord.com',
		Referer: 'https://discord.com/channels/@me',
	};
}

	// 2. Check User session token (use Discord Desktop headers to avoid Cloudflare WAF 403 on datacenter IPs)
	const userRes = await fetchImpl('https://discord.com/api/v10/users/@me', {
		headers: buildDesktopCheckHeaders(clean),
	});
	if (userRes.ok) {
		const user = (await userRes.json()) as any;
		const userId = String(user.id);
		return {
			mode: user?.bot ? 'bot' : 'user',
			userId,
			username: String(user.username || 'user'),
			authorizedPrivilegedIntents: 0,
			ownerIds: user?.bot ? [] : [userId],
		};
	}

	if (botRes.status === 401 && userRes.status === 401) {
		throw new Error('Discord rejected TOKEN with HTTP 401 Unauthorized. Verify TOKEN in environment variables.');
	}

	// Cloudflare / Discord REST WAF sometimes returns 403 to datacenter IPs on /users/@me
	// even though Gateway WebSocket connects fine. Fall back to user mode using decoded token ID.
	if (botRes.status === 401 && userRes.status === 403) {
		const decodedId = decodeUserIdFromToken(clean);
		return {
			mode: 'user',
			userId: decodedId || '0',
			username: 'user',
			authorizedPrivilegedIntents: 0,
			ownerIds: decodedId ? [decodedId] : [],
		};
	}

	throw new Error(
		`Unable to verify Discord account before Gateway connect (bot HTTP ${botRes.status}, user HTTP ${userRes.status}).`,
	);
}
