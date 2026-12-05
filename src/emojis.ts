export interface DiscordButtonEmoji {
	id?: string;
	name: string;
	animated?: boolean;
}

export type KyokaEmojiKey =
	| 'quest'
	| 'crown'
	| 'ltc'
	| 'vc'
	| 'rpc'
	| 'badge'
	| 'ticket'
	| 'key'
	| 'fire'
	| 'check'
	| 'store'
	| 'reseller'
	| 'star'
	| 'shield'
	| 'link'
	| 'unlink'
	| 'history'
	| 'claim'
	| 'timer'
	| 'stream'
	| 'mute'
	| 'deaf'
	| 'exit'
	| 'game'
	| 'wallet'
	| 'owner'
	| 'help'
	| 'dm'
	| 'server';

interface EmojiSpec {
	fallback: string;
	appNames: string[];
	envKey: string;
}

const EMOJI_SPECS: Record<KyokaEmojiKey, EmojiSpec> = {
	quest: { fallback: '🎯', appNames: ['kyoka_quest', 'quest'], envKey: 'EMOJI_QUEST' },
	crown: { fallback: '👑', appNames: ['kyoka_crown', 'crown', 'premium'], envKey: 'EMOJI_CROWN' },
	ltc: { fallback: '🪙', appNames: ['kyoka_ltc', 'ltc', 'litecoin'], envKey: 'EMOJI_LTC' },
	vc: { fallback: '🎙️', appNames: ['kyoka_vc', 'vc', 'voice'], envKey: 'EMOJI_VC' },
	rpc: { fallback: '🎮', appNames: ['kyoka_rpc', 'rpc'], envKey: 'EMOJI_RPC' },
	badge: { fallback: '🏅', appNames: ['kyoka_badge', 'badge', 'badges'], envKey: 'EMOJI_BADGE' },
	ticket: { fallback: '🎫', appNames: ['kyoka_ticket', 'ticket'], envKey: 'EMOJI_TICKET' },
	key: { fallback: '🔑', appNames: ['kyoka_key', 'key'], envKey: 'EMOJI_KEY' },
	fire: { fallback: '🔥', appNames: ['kyoka_fire', 'fire', 'rocket'], envKey: 'EMOJI_FIRE' },
	check: { fallback: '✅', appNames: ['kyoka_check', 'check', 'verify'], envKey: 'EMOJI_CHECK' },
	store: { fallback: '💎', appNames: ['kyoka_store', 'store', 'gem'], envKey: 'EMOJI_STORE' },
	reseller: { fallback: '🏪', appNames: ['kyoka_reseller', 'reseller'], envKey: 'EMOJI_RESELLER' },
	star: { fallback: '✨', appNames: ['kyoka_star', 'star', 'sparkle'], envKey: 'EMOJI_STAR' },
	shield: { fallback: '🛡️', appNames: ['kyoka_shield', 'shield'], envKey: 'EMOJI_SHIELD' },
	link: { fallback: '🔗', appNames: ['kyoka_link', 'link'], envKey: 'EMOJI_LINK' },
	unlink: { fallback: '🔓', appNames: ['kyoka_unlink', 'unlink'], envKey: 'EMOJI_UNLINK' },
	history: { fallback: '📜', appNames: ['kyoka_history', 'history'], envKey: 'EMOJI_HISTORY' },
	claim: { fallback: '🎁', appNames: ['kyoka_claim', 'claim', 'gift'], envKey: 'EMOJI_CLAIM' },
	timer: { fallback: '⏱️', appNames: ['kyoka_timer', 'timer', 'clock'], envKey: 'EMOJI_TIMER' },
	stream: { fallback: '🔴', appNames: ['kyoka_stream', 'stream', 'live'], envKey: 'EMOJI_STREAM' },
	mute: { fallback: '🔇', appNames: ['kyoka_mute', 'mute'], envKey: 'EMOJI_MUTE' },
	deaf: { fallback: '🎧', appNames: ['kyoka_deaf', 'deaf'], envKey: 'EMOJI_DEAF' },
	exit: { fallback: '🚪', appNames: ['kyoka_exit', 'exit', 'leave'], envKey: 'EMOJI_EXIT' },
	game: { fallback: '🕹️', appNames: ['kyoka_game', 'game'], envKey: 'EMOJI_GAME' },
	wallet: { fallback: '💳', appNames: ['kyoka_wallet', 'wallet'], envKey: 'EMOJI_WALLET' },
	owner: { fallback: '⚡', appNames: ['kyoka_owner', 'owner', 'bolt'], envKey: 'EMOJI_OWNER' },
	help: { fallback: '🧭', appNames: ['kyoka_help', 'help'], envKey: 'EMOJI_HELP' },
	dm: { fallback: '💬', appNames: ['kyoka_dm', 'dm'], envKey: 'EMOJI_DM' },
	server: { fallback: '🌐', appNames: ['kyoka_server', 'server', 'globe'], envKey: 'EMOJI_SERVER' },
};

const resolvedAppEmojis = new Map<string, DiscordButtonEmoji>();

function parseCustomEmojiString(raw: string): DiscordButtonEmoji | null {
	const trimmed = raw.trim();
	const match = /^<(a?):([A-Za-z0-9_]+):(\d+)>$/.exec(trimmed);
	if (match) {
		return {
			animated: match[1] === 'a',
			name: match[2],
			id: match[3],
		};
	}
	if (/^\d{15,25}$/.test(trimmed)) {
		return { name: 'kyoka', id: trimmed, animated: false };
	}
	return null;
}

/**
 * Auto-load custom/animated Discord Application Emojis (`GET /applications/{id}/emojis`)
 * so any emoji uploaded in the Discord Developer Portal is used automatically across all panels.
 */
export async function syncApplicationEmojis(
	rest: { get: (fullRoute: `/${string}`) => Promise<unknown> } | undefined,
	applicationId: string,
): Promise<number> {
	if (!rest?.get || !applicationId) return 0;
	try {
		const data = (await rest.get(`/applications/${applicationId}/emojis`)) as any;
		const items: any[] = Array.isArray(data?.items)
			? data.items
			: Array.isArray(data)
				? data
				: [];
		let count = 0;
		for (const item of items) {
			if (!item?.id || !item?.name) continue;
			const nameLower = String(item.name).toLowerCase();
			resolvedAppEmojis.set(nameLower, {
				id: String(item.id),
				name: String(item.name),
				animated: Boolean(item.animated),
			});
			count += 1;
		}
		if (count > 0) {
			console.log(`[Kyoka Emojis] Loaded ${count} custom/animated Application Emoji(s).`);
		}
		return count;
	} catch {
		return 0;
	}
}

export function getCustomEmoji(key: KyokaEmojiKey): DiscordButtonEmoji | null {
	const spec = EMOJI_SPECS[key];
	const envVal = process.env[spec.envKey];
	if (envVal) {
		const parsed = parseCustomEmojiString(envVal);
		if (parsed) return parsed;
	}
	for (const appName of spec.appNames) {
		const found = resolvedAppEmojis.get(appName.toLowerCase());
		if (found) return found;
	}
	return null;
}

/**
 * Returns a Discord button/select-menu `emoji` object (custom/animated if available, else Unicode).
 */
export function buttonEmoji(key: KyokaEmojiKey): DiscordButtonEmoji {
	const custom = getCustomEmoji(key);
	if (custom) return custom;
	return { name: EMOJI_SPECS[key].fallback };
}

/**
 * Returns inline emoji markup (`<a:name:id>`, `<:name:id>`, or Unicode fallback) for embeds/containers.
 */
export function inlineEmoji(key: KyokaEmojiKey): string {
	const custom = getCustomEmoji(key);
	if (custom?.id) {
		return `<${custom.animated ? 'a' : ''}:${custom.name}:${custom.id}>`;
	}
	return EMOJI_SPECS[key].fallback;
}
