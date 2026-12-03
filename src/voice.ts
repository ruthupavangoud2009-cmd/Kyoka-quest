export interface VcConfig {
	enabled: boolean;
	guildId: string;
	channelId: string;
	selfMute: boolean;
	selfDeaf: boolean;
	selfVideo: boolean;
	stream: boolean;
	updatedAt: string;
}

export function defaultVcConfig(): VcConfig {
	return {
		enabled: false,
		guildId: '',
		channelId: '',
		selfMute: false,
		selfDeaf: false,
		selfVideo: false,
		stream: false,
		updatedAt: new Date().toISOString(),
	};
}

/**
 * Sends Discord Gateway Voice State Update (op 4) and optionally Stream Create (op 18)
 * on a User Gateway WebSocket so the linked account stays in VC / Live Streaming.
 */
export async function applyGatewayVoiceState(
	websocketManager: any,
	config: VcConfig,
): Promise<void> {
	if (!websocketManager || typeof websocketManager.send !== 'function') {
		throw new Error('Gateway websocketManager is unavailable for Voice State update.');
	}
	if (!config.guildId) {
		throw new Error('Missing guildId for Voice State update.');
	}

	if (!config.enabled || !config.channelId) {
		await websocketManager.send(0, {
			op: 4,
			d: {
				guild_id: config.guildId,
				channel_id: null,
				self_mute: false,
				self_deaf: false,
				self_video: false,
			},
		});
		return;
	}

	await websocketManager.send(0, {
		op: 4,
		d: {
			guild_id: config.guildId,
			channel_id: config.channelId,
			self_mute: Boolean(config.selfMute),
			self_deaf: Boolean(config.selfDeaf),
			self_video: Boolean(config.selfVideo),
		},
	});

	if (config.stream) {
		await new Promise((resolve) => setTimeout(resolve, 900));
		await websocketManager.send(0, {
			op: 18,
			d: {
				type: 'guild',
				guild_id: config.guildId,
				channel_id: config.channelId,
				preferred_region: null,
			},
		});
	}
}

export function describeVcConfig(cfg: VcConfig | null): string {
	if (!cfg || !cfg.enabled || !cfg.channelId) return 'Disconnected';
	const flags = [
		cfg.stream ? '🔴 Live Stream' : '🔊 Connected',
		cfg.selfMute ? 'Muted' : 'Unmuted',
		cfg.selfDeaf ? 'Deafened' : 'Undeafened',
		cfg.selfVideo ? 'Camera On' : null,
	]
		.filter(Boolean)
		.join(' • ');
	return `<#${cfg.channelId}> (${flags})`;
}
