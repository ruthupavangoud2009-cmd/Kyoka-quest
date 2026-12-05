import type { KyokaDatabase } from './database';

export interface BadgeMaxSettings {
	freeGamesLimit: number;
	freeDailyRuns: number;
	premiumDailyRuns: number;
	batch500Usd: number;
	batch1000Usd: number;
}

export interface DetectableGame {
	id: string;
	name: string;
}

export interface ActivityLogEntry {
	id: string;
	userId: string;
	username?: string;
	action: string;
	status: 'ok' | 'fail';
	detail: string;
	createdAt: string;
}

export const DEFAULT_BADGE_SETTINGS: BadgeMaxSettings = {
	freeGamesLimit: 100,
	freeDailyRuns: 2,
	premiumDailyRuns: 20,
	batch500Usd: 0.25,
	batch1000Usd: 0.5,
};

const FALLBACK_DETECTABLE_GAMES: DetectableGame[] = [
	{ id: '356875570916753438', name: 'League of Legends' },
	{ id: '1402418491272986635', name: 'Minecraft' },
	{ id: '700136079562375258', name: 'VALORANT' },
	{ id: '1445160676522856458', name: 'Grand Theft Auto VI' },
	{ id: '438122941302046720', name: 'Fortnite' },
	{ id: '363445589247131668', name: 'Roblox' },
	{ id: '401518684763586560', name: 'Counter-Strike 2' },
	{ id: '1124354865383546950', name: 'Apex Legends' },
	{ id: '451550535720501248', name: 'Dota 2' },
	{ id: '530196305138417685', name: 'Terraria' },
];

let cachedGames: { fetchedAt: number; games: DetectableGame[] } | null = null;

/**
 * Fetch Discord's detectable games catalog (cached 30 minutes) with safe offline fallback.
 */
export async function fetchDetectableGames(
	limit: number,
	fetchImpl: typeof fetch = fetch,
): Promise<DetectableGame[]> {
	const now = Date.now();
	if (cachedGames && now - cachedGames.fetchedAt < 30 * 60_000 && cachedGames.games.length > 0) {
		return cachedGames.games.slice(0, limit);
	}
	try {
		const res = await fetchImpl('https://cdn.discordapp.com/detectables/games.json');
		if (res.ok) {
			const data = (await res.json()) as any[];
			if (Array.isArray(data) && data.length > 0) {
				const parsed: DetectableGame[] = [];
				for (const item of data) {
					if (item?.id && item?.name) {
						parsed.push({ id: String(item.id), name: String(item.name) });
					}
					if (parsed.length >= 1500) break;
				}
				if (parsed.length > 0) {
					cachedGames = { fetchedAt: now, games: parsed };
					return parsed.slice(0, limit);
				}
			}
		}
	} catch {
		// Fall back to built-in detectable games list
	}
	return FALLBACK_DETECTABLE_GAMES.slice(0, Math.min(limit, FALLBACK_DETECTABLE_GAMES.length));
}

/**
 * Change or leave Discord HypeSquad House (`1` = Bravery, `2` = Brilliance, `3` = Balance, `0` = Leave).
 */
export async function setDiscordHypeSquadHouse(
	userToken: string,
	houseId: 0 | 1 | 2 | 3,
	fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; label: string; error?: string }> {
	const clean = userToken.trim().replace(/^Bot\s+/i, '');
	const labels: Record<number, string> = {
		0: 'Left HypeSquad',
		1: '💜 HypeSquad Bravery',
		2: '❤️ HypeSquad Brilliance',
		3: '💚 HypeSquad Balance',
	};
	const headers: Record<string, string> = {
		Authorization: clean,
		'Content-Type': 'application/json',
		'User-Agent':
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
		Origin: 'https://discord.com',
		Referer: 'https://discord.com/channels/@me',
	};
	try {
		const res = await fetchImpl('https://discord.com/api/v9/hypesquad/online', {
			method: houseId === 0 ? 'DELETE' : 'POST',
			headers,
			...(houseId === 0 ? {} : { body: JSON.stringify({ house_id: houseId }) }),
		});
		if (res.ok || res.status === 204) {
			return { ok: true, label: labels[houseId] };
		}
		return {
			ok: false,
			label: labels[houseId],
			error: `Discord returned HTTP ${res.status}`,
		};
	} catch (err: any) {
		return {
			ok: false,
			label: labels[houseId],
			error: err?.message || String(err),
		};
	}
}

/**
 * Cycle detectable game presences in batches across the user's Gateway session.
 */
export async function runGameBadgeBatch(params: {
	games: DetectableGame[];
	sendActivities: (activities: { name: string; type: 0; application_id: string; timestamps: { start: number } }[]) => Promise<void>;
	batchSize?: number;
	delayMs?: number;
}): Promise<{ processed: number }> {
	const batchSize = Math.max(1, Math.min(5, params.batchSize ?? 5));
	const delayMs = Math.max(0, params.delayMs ?? 1200);
	let processed = 0;
	for (let i = 0; i < params.games.length; i += batchSize) {
		const chunk = params.games.slice(i, i + batchSize);
		const now = Date.now();
		await params.sendActivities(
			chunk.map((g) => ({
				name: g.name,
				type: 0,
				application_id: g.id,
				timestamps: { start: now },
			})),
		);
		processed += chunk.length;
		if (delayMs > 0 && i + batchSize < params.games.length) {
			await new Promise((r) => setTimeout(r, delayMs));
		}
	}
	return { processed };
}

export function getBadgeSettingsFromDb(db: KyokaDatabase): BadgeMaxSettings {
	return db.getBadgeMaxSettings();
}
