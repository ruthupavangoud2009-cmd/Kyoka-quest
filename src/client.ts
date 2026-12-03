import { Client, APIGatewayBotInfo, WebhooksAPI } from '@discordjs/core';
import { RequestInit } from 'undici';
import { REST, DefaultRestOptions, ResponseLike } from '@discordjs/rest';
import {
	WebSocketManager,
	WebSocketShard,
	WebSocketShardEvents,
} from '@discordjs/ws';
import {
	GatewaySendPayload,
	GatewayOpcodes,
	PresenceUpdateStatus,
	ActivityType,
} from 'discord-api-types/v10';
import { QuestManager } from './questManager';
import { AllQuestsResponse } from './interface';
import { Utils } from './utils';
import {
	type DiscordAccountMode,
	REQUIRED_KYOKA_QUEST_INTENTS,
	buildIdentifyData,
	validateGatewayIntents,
} from './intents';

const tokenModeRegistry = new Map<string, { mode: DiscordAccountMode; intents: number }>();

async function makeBotOrUserRequest(
	mode: DiscordAccountMode,
	url: string,
	init: RequestInit,
): Promise<ResponseLike> {
	if (mode === 'user' && init.headers) {
		init.headers = Utils.makeHeaders(init.headers as any);
	}
	return DefaultRestOptions.makeRequest(url, init);
}

const originalSend = WebSocketShard.prototype.send;
WebSocketShard.prototype.send = async function (payload: GatewaySendPayload) {
	if (payload.op === GatewayOpcodes.Identify) {
		const d = payload.d as any;
		const lookupToken =
			typeof d?.token === 'string' ? d.token.trim().replace(/^Bot\s+/i, '') : '';
		const cfg = tokenModeRegistry.get(lookupToken) || {
			mode: 'user' as DiscordAccountMode,
			intents: REQUIRED_KYOKA_QUEST_INTENTS,
		};
		payload.d = buildIdentifyData(d, cfg.mode, cfg.intents) as any;
	}
	return originalSend.call(this, payload);
};

export interface ClientQuestOptions {
	mode?: DiscordAccountMode;
	authorizedPrivilegedIntents?: number;
	requestedIntents?: number;
}

export class ClientQuest extends Client {
	public questManager: QuestManager | null = null;
	public websocketManager: WebSocketManager;
	public readonly accountMode: DiscordAccountMode;
	public readonly validatedIntents: number;
	public webhook = new WebhooksAPI(new REST());
	#webhookId: string | null = null;
	#webhookToken: string | null = null;

	constructor(token: string, options: ClientQuestOptions = {}) {
		const cleanToken = typeof token === 'string' ? token.trim().replace(/^Bot\s+/i, '') : '';
		if (!cleanToken) {
			throw new Error('Token is required to initialize the client.');
		}

		const mode: DiscordAccountMode = options.mode ?? 'user';
		const rawIntents = options.requestedIntents ?? REQUIRED_KYOKA_QUEST_INTENTS;
		const validation = validateGatewayIntents(
			rawIntents,
			options.authorizedPrivilegedIntents ?? 0,
		);

		if (!validation.valid) {
			throw new Error(
				`[Kyoka Quest] Startup intent validation failed:\n- ${validation.errors.join('\n- ')}`,
			);
		}

		console.log(
			`[Kyoka Quest] Gateway Intent Check: mode=${mode} | intents=${validation.sanitizedIntents} (${validation.requestedNames.length ? validation.requestedNames.join(', ') : 'none/minimal — no privileged intents'})`,
		);

		tokenModeRegistry.set(cleanToken, {
			mode,
			intents: validation.sanitizedIntents,
		});

		const rest = new REST({
			version: '10',
			makeRequest: (url, init) => makeBotOrUserRequest(mode, url, init),
		}).setToken(cleanToken);

		rest.on('rateLimited', (info: any) => {
			console.warn(
				`\n[RateLimit]\n` +
					`  -> Route: ${info.method} ${info.route}\n` +
					`  -> Scope: ${info.scope}${info.global ? ' (Global)' : ''}\n` +
					`  -> Limit: ${info.limit} requests\n` +
					`  -> Retry after: ${info.retryAfter}ms (${(info.retryAfter / 1000).toFixed(2)}s)\n`,
			);
		});

		const gateway = new WebSocketManager({
			token: cleanToken,
			intents: validation.sanitizedIntents,
			rest,
			readyTimeout: 120_000,
			...(mode === 'bot'
				? {
						initialPresence: {
							status: PresenceUpdateStatus.Online,
							since: null,
							activities: [
								{
									name: 'Kyoka Quest • 24/7',
									type: ActivityType.Watching,
								},
							],
							afk: false,
						},
					}
				: {}),
		});

		if (mode === 'user') {
			gateway.fetchGatewayInformation = (
				force?: boolean,
			): Promise<APIGatewayBotInfo> => {
				return Promise.resolve({
					url: 'wss://gateway.discord.gg',
					shards: 1,
					session_start_limit: {
						total: 1000,
						remaining: 1000,
						reset_after: 14400000,
						max_concurrency: 1,
					},
				});
			};
		}

		super({ rest, gateway });
		this.accountMode = mode;
		this.validatedIntents = validation.sanitizedIntents;
		this.websocketManager = gateway;
		gateway.on(WebSocketShardEvents.Error, (err: any) => {
			console.error(
				'[Kyoka Quest] Gateway Error:',
				err?.error?.message || err?.message || err,
			);
		});
	}

	connect() {
		const prep =
			this.accountMode === 'user'
				? [Utils.updateLatestBuildVersion(), this.setupWebhook()]
				: [this.setupWebhook()];
		return Promise.allSettled(prep).then(() =>
			this.websocketManager.connect(),
		);
	}

	destroy() {
		return this.websocketManager.destroy();
	}

	setupWebhook() {
		return Utils.extractWebhookInfo().then((info) => {
			if (info) {
				this.#webhookId = info.id;
				this.#webhookToken = info.token;
				console.log('Webhook setup complete.');
			}
		});
	}

	fetchQuests(fetchExcludedQuests = false) {
		return this.rest
			.get('/quests/@me')
			.then((response) =>
				QuestManager.fromResponse(
					this,
					response as AllQuestsResponse,
					fetchExcludedQuests,
				),
			)
			.then((manager) => {
				this.questManager = manager;
				return manager;
			});
	}

	sendWebhookMessage(content: string) {
		if (this.#webhookId && this.#webhookToken) {
			this.webhook
				.execute(this.#webhookId, this.#webhookToken, {
					content,
				})
				.catch(() => {});
		}
	}

	emitQuestCompleted(questId: string) {
		return this.sendWebhookMessage(
			`[Quest Completed!](https://discord.com/quests/${questId})`,
		);
	}
}
