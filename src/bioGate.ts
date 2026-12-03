export type GateMatchScope = 'both' | 'status' | 'bio';

export interface StatusGateConfig {
	enabled: boolean;
	requiredText: string;
	matchScope: GateMatchScope;
	caseSensitive: boolean;
	updatedAt?: string;
}

export interface ProfileSnapshot {
	customStatus: string | null;
	bio: string | null;
	fetchedAt: number;
}

export interface EligibilityResult {
	allowed: boolean;
	reason: string;
	matchedIn?: 'status' | 'bio' | 'disabled' | 'privileged_role';
	customStatus: string | null;
	bio: string | null;
}

export function defaultStatusGateConfig(): StatusGateConfig {
	const reqText = (process.env.REQUIRED_STATUS_TEXT || '').trim();
	const envEnabled =
		(process.env.STATUS_GATE_ENABLED || '').trim().toLowerCase() === 'true';
	return {
		enabled: envEnabled && Boolean(reqText),
		requiredText: reqText,
		matchScope: 'both',
		caseSensitive: false,
	};
}

/**
 * In-memory cache fed by Discord Gateway GUILD_CREATE / PRESENCE_UPDATE and REST profile probes.
 */
export class UserStatusBioStore {
	private readonly presenceCustomStatus = new Map<string, string>();
	private readonly presenceActivities = new Map<string, string[]>();
	private readonly bioCache = new Map<string, { bio: string | null; fetchedAt: number }>();
	private readonly bioTtlMs = 60_000;

	/** Record Custom Status (activity type 4) and activity text from Gateway presence events. */
	ingestPresence(presence: any): void {
		const userId = presence?.user?.id ? String(presence.user.id) : '';
		if (!userId) return;

		const activities = Array.isArray(presence?.activities)
			? presence.activities
			: [];
		const custom = activities.find((a: any) => a?.type === 4);
		const customText = custom?.state ? String(custom.state).trim() : '';

		if (customText) {
			this.presenceCustomStatus.set(userId, customText);
		} else {
			this.presenceCustomStatus.delete(userId);
		}

		const texts: string[] = [];
		for (const act of activities) {
			if (act?.state) texts.push(String(act.state));
			if (act?.details) texts.push(String(act.details));
			if (act?.name && act?.type !== 4) texts.push(String(act.name));
		}
		if (texts.length > 0) {
			this.presenceActivities.set(userId, texts);
		} else {
			this.presenceActivities.delete(userId);
		}
	}

	ingestGuildCreate(guild: any): void {
		const presences = Array.isArray(guild?.presences) ? guild.presences : [];
		for (const p of presences) {
			this.ingestPresence(p);
		}
	}

	getCachedCustomStatus(userId: string): string | null {
		const custom = this.presenceCustomStatus.get(userId);
		if (custom) return custom;
		const extras = this.presenceActivities.get(userId);
		return extras && extras.length ? extras.join(' | ') : null;
	}

	setCachedBio(userId: string, bio: string | null): void {
		this.bioCache.set(userId, { bio, fetchedAt: Date.now() });
	}

	/**
	 * Fetch user bio via Discord REST: uses optional USER_TOKEN (/users/{id}/profile) when available
	 * for full Discord "About Me" bios, plus falls back cleanly to Bot REST (/users/{id}).
	 */
	async getUserBio(
		userId: string,
		options: {
			botToken?: string;
			userToken?: string;
			fetchImpl?: typeof fetch;
			forceRefresh?: boolean;
		} = {},
	): Promise<string | null> {
		const cached = this.bioCache.get(userId);
		if (!options.forceRefresh && cached && Date.now() - cached.fetchedAt < this.bioTtlMs) {
			return cached.bio;
		}

		const fetchImpl = options.fetchImpl ?? fetch;

		if (options.userToken) {
			const cleanUser = options.userToken.trim().replace(/^Bot\s+/i, '');
			try {
				const res = await fetchImpl(
					`https://discord.com/api/v10/users/${encodeURIComponent(userId)}/profile`,
					{
						headers: {
							Authorization: cleanUser,
							'User-Agent': 'KyokaQuest/1.2.0',
						},
					},
				);
				if (res.ok) {
					const data = (await res.json()) as any;
					const bio =
						data?.user_profile?.bio ??
						data?.user?.bio ??
						data?.bio ??
						null;
					const normalized = typeof bio === 'string' && bio.trim() ? bio.trim() : null;
					this.setCachedBio(userId, normalized);
					return normalized;
				}
			} catch {
				// Fall through to bot endpoint
			}
		}

		if (options.botToken) {
			const cleanBot = options.botToken.trim().replace(/^Bot\s+/i, '');
			try {
				const res = await fetchImpl(
					`https://discord.com/api/v10/users/${encodeURIComponent(userId)}`,
					{
						headers: {
							Authorization: `Bot ${cleanBot}`,
							'User-Agent': 'KyokaQuest (https://github.com/ruthupavangoud2009-cmd/Kyoka-quest, 1.2.0)',
						},
					},
				);
				if (res.ok) {
					const data = (await res.json()) as any;
					const bio = data?.bio ?? null;
					const normalized = typeof bio === 'string' && bio.trim() ? bio.trim() : null;
					this.setCachedBio(userId, normalized);
					return normalized;
				}
			} catch {
				// Ignore transient REST error
			}
		}

		return cached?.bio ?? null;
	}

	async checkEligibility(
		userId: string,
		config: StatusGateConfig,
		options: {
			isOwnerOrAdmin?: boolean;
			botToken?: string;
			userToken?: string;
			fetchImpl?: typeof fetch;
			forceRefreshBio?: boolean;
		} = {},
	): Promise<EligibilityResult> {
		if (!config.enabled || !config.requiredText.trim()) {
			return {
				allowed: true,
				reason: 'Bio/status verification gate is disabled.',
				matchedIn: 'disabled',
				customStatus: this.getCachedCustomStatus(userId),
				bio: null,
			};
		}

		if (options.isOwnerOrAdmin) {
			return {
				allowed: true,
				reason: 'Owner / Bot Admin bypasses status/bio gate.',
				matchedIn: 'privileged_role',
				customStatus: this.getCachedCustomStatus(userId),
				bio: null,
			};
		}

		const needle = config.caseSensitive
			? config.requiredText.trim()
			: config.requiredText.trim().toLowerCase();

		const matches = (haystack: string | null): boolean => {
			if (!haystack) return false;
			const normalized = config.caseSensitive ? haystack : haystack.toLowerCase();
			return normalized.includes(needle);
		};

		const customStatus = this.getCachedCustomStatus(userId);
		if (
			(config.matchScope === 'both' || config.matchScope === 'status') &&
			matches(customStatus)
		) {
			return {
				allowed: true,
				reason: `Matched "${config.requiredText}" in Discord status.`,
				matchedIn: 'status',
				customStatus,
				bio: null,
			};
		}

		let bio: string | null = null;
		if (config.matchScope === 'both' || config.matchScope === 'bio') {
			bio = await this.getUserBio(userId, {
				botToken: options.botToken,
				userToken: options.userToken,
				fetchImpl: options.fetchImpl,
				forceRefresh: options.forceRefreshBio,
			});
			if (matches(bio)) {
				return {
					allowed: true,
					reason: `Matched "${config.requiredText}" in Discord bio.`,
					matchedIn: 'bio',
					customStatus,
					bio,
				};
			}
		}

		return {
			allowed: false,
			reason: `To use Kyoka Quest, add \`${config.requiredText}\` to your Discord ${
				config.matchScope === 'status'
					? 'Custom Status'
					: config.matchScope === 'bio'
						? 'About Me Bio'
						: 'Custom Status or About Me Bio'
			}.`,
			customStatus,
			bio,
		};
	}
}
