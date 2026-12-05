import type { Client } from '@discordjs/core';
import {
	type CommandInvocation,
	type CommandResponder,
	type CommandRuntimeContext,
	type ReplyPayload,
	dispatchCommand,
	isBotOwner,
} from './commands';
import { normalizeOnlineStatus, normalizeRpcMode } from './rpc';

export interface ParsedPrefixTokens {
	command: string;
	positional: string[];
	kv: Record<string, string>;
	rawTail: string;
}

/**
 * Split command line arguments preserving double/single quoted phrases and key=value flags.
 */
export function tokenizePrefixArgs(body: string): ParsedPrefixTokens | null {
	const trimmed = body.trim();
	if (!trimmed) return null;

	const tokens: string[] = [];
	const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
	let match: RegExpExecArray | null;
	let firstTokenEnd = 0;
	while ((match = re.exec(trimmed)) !== null) {
		if (tokens.length === 0) firstTokenEnd = re.lastIndex;
		tokens.push(match[1] ?? match[2] ?? match[3]);
	}
	if (tokens.length === 0) return null;

	const command = tokens[0].toLowerCase();
	const rawTail = trimmed.slice(firstTokenEnd).trim();
	const positional: string[] = [];
	const kv: Record<string, string> = {};

	for (const tok of tokens.slice(1)) {
		const eqIdx = tok.indexOf('=');
		if (eqIdx > 0) {
			const k = tok.slice(0, eqIdx).trim().toLowerCase();
			let v = tok.slice(eqIdx + 1).trim();
			if (
				(v.startsWith('"') && v.endsWith('"')) ||
				(v.startsWith("'") && v.endsWith("'"))
			) {
				v = v.slice(1, -1);
			}
			kv[k] = v;
		} else {
			positional.push(tok);
		}
	}

	return { command, positional, kv, rawTail };
}

function buildArgsForCommand(
	parsed: ParsedPrefixTokens,
): { commandName: string; args: Record<string, any> } {
	const { command, positional, kv, rawTail } = parsed;
	const args: Record<string, any> = { ...kv };

	// Owner top-level shortcuts (?prefix !, ?interval 10, ?runall, ?botadmin add @user, ?ban @user, etc.)
	if (
		[
			'prefix',
			'interval',
			'autoclaim',
			'excluded',
			'runall',
			'sync',
			'say',
			'dbclear',
			'backup',
			'gate',
			'gatetext',
			'gatescope',
			'botadmin',
			'coowner',
			'ban',
			'unban',
			'skip',
			'unskip',
			'accounts',
			'checkuser',
			'logchannel',
		].includes(command)
	) {
		return {
			commandName: 'owner',
			args: {
				action: command,
				value: command === 'say' ? (rawTail || undefined) : positional[0],
				extra: positional[1],
			},
		};
	}

	if (command === 'profile' || command === 'whoami') {
		return { commandName: 'profile', args: { target: positional[0] } };
	}
	if (command === 'leaderboard' || command === 'top') {
		return { commandName: 'top', args };
	}

	switch (command) {
		case 'help':
		case 'h':
		case 'menu':
			if (positional[0] && !args.command) args.command = positional[0];
			return { commandName: 'help', args };
		case 'hca':
		case 'allcmds':
		case 'cmds':
		case 'commands':
			return { commandName: 'hca', args };
		case 'quests':
		case 'q':
		case 'list':
			for (const p of positional) {
				if (['all', 'excluded', 'true'].includes(p.toLowerCase())) {
					args.include_excluded = true;
				} else if (/^\d+$/.test(p)) {
					args.page = parseInt(p, 10);
				}
			}
			return { commandName: 'quests', args };
		case 'run':
		case 'start':
			if (positional[0]) {
				const first = positional[0].toLowerCase();
				if (first === 'all' || first === 'excluded') {
					args.include_excluded = true;
				} else {
					args.quest = rawTail;
				}
			}
			return { commandName: 'run', args };
		case 'claim':
		case 'redeem':
			return { commandName: 'claim', args };
		case 'countdown':
		case 'cd':
		case 'progress':
			if (positional[0] && /^\d+$/.test(positional[0])) {
				args.page = parseInt(positional[0], 10);
			}
			return { commandName: 'countdown', args };
		case 'stats':
		case 'history':
			if (positional[0] && /^\d+$/.test(positional[0])) {
				args.page = parseInt(positional[0], 10);
			}
			return { commandName: 'stats', args };
		case 'quest-info':
		case 'questinfo':
		case 'qi':
			if (!args.query && rawTail) args.query = rawTail;
			return { commandName: 'quest-info', args };
		case 'set-token':
		case 'settoken':
		case 'link':
			if (!args.token && positional[0]) args.token = positional[0];
			return { commandName: 'link', args };
		case 'remove-token':
		case 'removetoken':
		case 'deltoken':
		case 'unlink':
			return { commandName: 'unlink', args };
		case 'rpc':
		case 'status': {
			if (command === 'status') {
				args.target = 'bot';
				if (positional[0]) {
					if (normalizeOnlineStatus(positional[0])) {
						args.status = positional[0];
						args.mode = 'custom';
					} else {
						args.mode = 'custom';
						args.state = rawTail;
					}
				}
				return { commandName: 'rpc', args };
			}
			if (positional.length > 0) {
				const first = positional[0].toLowerCase();
				if (first === 'preset' && positional[1]) {
					args.preset = positional[1];
				} else if (first === 'desktop' || first === 'ipc') {
					args.action = 'desktop';
				} else if (first === 'off' || first === 'clear' || first === 'stop') {
					args.mode = 'off';
				} else if (first === 'status' && positional[1]) {
					args.status = positional[1];
				} else if (normalizeRpcMode(first)) {
					args.mode = first;
					if (first === 'twitch' && positional[1]) {
						args.name = positional[1];
						if (positional[2]) args.url = positional[2];
						if (positional[3]) args.details = positional[3];
					} else {
						if (positional[1] && !args.name) args.name = positional[1];
						if (positional[2] && !args.details) args.details = positional[2];
						if (positional[3] && !args.state) args.state = positional[3];
					}
				} else {
					// Support direct preset shorthand e.g. `k!rpc gta6_troll` or `k!rpc minecraft`
					args.preset = positional[0];
				}
			}
			return { commandName: 'rpc', args };
		}
		case 'vc':
		case 'joinvc':
		case 'leavevc':
		case 'streamvc': {
			if (command === 'leavevc') {
				args.action = 'leave';
				return { commandName: 'vc', args };
			}
			if (command === 'streamvc') {
				args.action = 'stream';
				args.stream = true;
			}
			const first = positional[0]?.toLowerCase();
			if (first === 'leave' || first === 'off' || first === 'disconnect' || first === 'stop') {
				args.action = 'leave';
				return { commandName: 'vc', args };
			}
			if (first === 'status' || first === 'info') {
				args.action = 'status';
				return { commandName: 'vc', args };
			}
			if (first === 'stream') {
				args.action = 'stream';
				args.stream = positional[1] ? positional[1].toLowerCase() !== 'off' : true;
				return { commandName: 'vc', args };
			}
			const ids = positional.filter((p) => /^\d{16,22}$/.test(p));
			if (ids.length >= 2) {
				args.guild_id = ids[0];
				args.channel_id = ids[1];
			} else if (ids.length === 1) {
				args.channel_id = ids[0];
			}
			const flags = positional.map((p) => p.toLowerCase());
			if (flags.includes('stream') || flags.includes('live')) args.stream = true;
			if (flags.includes('mute')) args.mute = true;
			if (flags.includes('deaf') || flags.includes('deafen')) args.deaf = true;
			if (flags.includes('video') || flags.includes('cam')) args.video = true;
			return { commandName: 'vc', args };
		}
		case 'owner':
		case 'admin':
			if (!args.action && positional[0]) args.action = positional[0];
			if (!args.value && positional[1]) {
				args.value =
					args.action === 'say'
						? positional.slice(1).join(' ')
						: positional[1];
			}
			if (!args.extra && positional[2]) args.extra = positional[2];
			return { commandName: 'owner', args };
		case 'buy':
		case 'shop':
		case 'store':
			if (positional[0]) args.plan = positional[0];
			return { commandName: 'buy', args };
		case 'redeem':
		case 'key':
			if (!args.key && positional[0]) args.key = positional[0];
			return { commandName: 'redeem', args };
		case 'deposit':
		case 'dep':
			return { commandName: 'deposit', args };
		case 'balance':
		case 'bal':
		case 'wallet':
			return { commandName: 'balance', args };
		case 'transfer':
			if (!args.to_address && positional[0]) args.to_address = positional[0];
			if (!args.amount && positional[1]) args.amount = positional[1];
			return { commandName: 'transfer', args };
		case 'genkeys':
		case 'genkey':
			if (!args.plan && positional[0]) args.plan = positional[0];
			if (!args.count && positional[1] && /^\d+$/.test(positional[1])) {
				args.count = parseInt(positional[1], 10);
			}
			return { commandName: 'genkeys', args };
		case 'panel':
		case 'pannel': {
			for (const p of positional) {
				if (/^<#\d+>$/.test(p) || /^\d{16,22}$/.test(p)) {
					args.channel = p;
				} else if (!args.type) {
					args.type = p.toLowerCase();
				}
			}
			if (!args.type) args.type = 'hub';
			return { commandName: 'panel', args };
		}
		case 'keygate':
		case 'keysystem':
			if (!args.mode && positional[0]) args.mode = positional[0];
			return { commandName: 'keygate', args };
		case 'offsecurity':
		case 'onsecurity':
			args.mode = command === 'onsecurity' ? 'on' : (positional[0] || 'off');
			return { commandName: 'offsecurity', args };
		case 'setlimit':
		case 'limit':
			if (!args.limit && positional[0] && /^\d+$/.test(positional[0])) {
				args.limit = parseInt(positional[0], 10);
			}
			return { commandName: 'setlimit', args };
		case 'freeforall':
		case 'ffa':
			if (!args.duration && positional[0]) {
				args.duration = rawTail || positional[0];
			}
			return { commandName: 'freeforall', args };
		case 'freeaccess24':
		case 'freeaccess':
			if (!args.tag && positional[0]) args.tag = rawTail || positional[0];
			return { commandName: 'freeaccess24', args };
		case 'myacconline':
		case 'keepalive':
		case 'stayonline':
			if (!args.duration && positional[0]) args.duration = positional[0];
			if (!args.status && positional[1]) args.status = positional[1];
			return { commandName: 'myacconline', args };
		case 'badges':
			if (!args.user && positional[0]) args.user = positional[0];
			return { commandName: 'badges', args };
		case 'setfreerequirment':
		case 'setfreerequirement':
			if (!args.tag && positional[0]) args.tag = rawTail || positional[0];
			return { commandName: 'setfreerequirment', args };
		case 'allowserver':
		case 'addserver': {
			const first = positional[0]?.toLowerCase();
			if (first === 'remove' || first === 'list' || first === 'add') {
				args.action = first;
				if (positional[1]) args.server_id = positional[1];
			} else if (positional[0]) {
				args.action = 'add';
				args.server_id = positional[0];
			} else {
				args.action = 'list';
			}
			return { commandName: 'allowserver', args };
		}
		case 'addreseller':
		case 'reseller': {
			const first = positional[0]?.toLowerCase();
			if (first === 'add' || first === 'remove' || first === 'list') {
				args.action = first;
				if (positional[1]) args.user = positional[1];
			} else if (positional[0]) {
				args.action = 'add';
				args.user = positional[0];
			} else {
				args.action = 'list';
			}
			return { commandName: 'addreseller', args };
		}
		case 'ltc':
			if (!args.address && positional[0]) args.address = positional[0];
			return { commandName: 'ltc', args };
		case 'resellerpannel':
		case 'resellerpanel': {
			for (const tok of [ ...positional, ...Object.entries(kv).map(([k, v]) => `${k}:${v}`) ]) {
				const idx = tok.indexOf(':');
				if (idx > 0) {
					const k = tok.slice(0, idx).toLowerCase();
					const v = tok.slice(idx + 1).replace(/\$/g, '').trim();
					if (k === '1m' || k === 'month' || k === '30d') args.price_1m = parseFloat(v);
					else if (k === '7days' || k === '7d' || k === '1w' || k === 'week') args.price_7d = parseFloat(v);
					else if (k === 'freeaccess24' || k === 'free' || k === 'tag') args.free_tag = v;
					else if (k === 'ltc' || k === 'addy') args.ltc_address = v;
				} else if (/^<#\d+>$/.test(tok) || /^\d{16,22}$/.test(tok)) {
					args.channel = tok;
				}
			}
			return { commandName: 'resellerpannel', args };
		}
		case 'ownerrpc':
		case 'kyokarpc':
			if (!args.status && positional[0]) args.status = positional[0].toLowerCase();
			return { commandName: 'ownerrpc', args };
		case 'botinfo':
		case 'about':
			return { commandName: 'botinfo', args };
		case 'badgemax':
		case 'badgesmax':
		case 'hypesquad':
		case 'badge': {
			const first = positional[0]?.toLowerCase();
			if (first === '100' || first === 'free') args.batch = '100';
			else if (first === '500') args.batch = '500';
			else if (first === '1000' || first === 'max') args.batch = '1000';
			else if (first && /^\d+$/.test(first)) args.games = Math.max(1, Math.min(1500, parseInt(first, 10)));
			else if (['bravery', 'brilliance', 'balance', 'leave'].includes(first || '')) {
				args.hypesquad = first;
			}
			return { commandName: 'badgemax', args };
		}
		case 'setbadgelimit': {
			for (const tok of [...positional, ...Object.entries(kv).map(([k, v]) => `${k}:${v}`)]) {
				const idx = tok.indexOf(':');
				if (idx > 0) {
					const k = tok.slice(0, idx).toLowerCase();
					const v = parseFloat(tok.slice(idx + 1).replace(/\$/g, '').trim());
					if (Number.isFinite(v)) {
						if (k === 'free_games' || k === 'free') args.free_games = v;
						else if (k === 'daily_limit' || k === 'daily') args.daily_limit = v;
						else if (k === 'batch_500' || k === '500') args.batch_500 = v;
						else if (k === 'batch_1000' || k === '1000') args.batch_1000 = v;
					}
				}
			}
			return { commandName: 'setbadgelimit', args };
		}
		case 'botlogs':
		case 'logs':
			if (!args.limit && positional[0]) args.limit = Number(positional[0]) || 15;
			return { commandName: 'botlogs', args };
		case 'setlogschannel':
		case 'setlogchannel':
			if (!args.channel && positional[0]) args.channel = positional[0];
			return { commandName: 'setlogschannel', args };
		default:
			return { commandName: command, args };
	}
}

function makeMessageResponder(
	client: Pick<Client, 'api'>,
	message: any,
	supportsComponents: boolean,
): CommandResponder {
	const channelId = String(message.channel_id);
	const messageId = String(message.id);
	let lastSentId: string | null = null;

	const sendClean = async (payload: ReplyPayload): Promise<void> => {
		const body: Record<string, any> = {
			...(payload.content !== undefined ? { content: payload.content } : {}),
			...(payload.embeds !== undefined ? { embeds: payload.embeds } : {}),
			...(supportsComponents && payload.components !== undefined
				? { components: payload.components }
				: {}),
			...(payload.files !== undefined ? { files: payload.files } : {}),
			...(payload.flags !== undefined ? { flags: payload.flags } : {}),
		};
		if (message?.guild_id) {
			body.message_reference = {
				message_id: messageId,
				fail_if_not_exists: false,
			};
		}
		const sent = (await (client.api as any).channels.createMessage(
			channelId,
			body,
		)) as any;
		if (sent?.id) lastSentId = String(sent.id);
	};

	return {
		reply: sendClean,
		updateOrReply: sendClean,
		defer: async () => {
			try {
				await (client.api as any).channels.showTyping(channelId);
			} catch {
				// Ignore typing permission error
			}
		},
		editReply: async (payload) => {
			if (lastSentId) {
				await (client.api as any).channels.editMessage(channelId, lastSentId, {
					...(payload.content !== undefined ? { content: payload.content } : {}),
					...(payload.embeds !== undefined ? { embeds: payload.embeds } : {}),
					...(supportsComponents && payload.components !== undefined
						? { components: payload.components }
						: {}),
					...(payload.files !== undefined ? { files: payload.files } : {}),
					...(payload.flags !== undefined ? { flags: payload.flags } : {}),
				});
			} else {
				await sendClean(payload);
			}
		},
		followUp: sendClean,
	};
}

/**
 * Parse and execute prefix commands (`k!help`, `@Kyoka Quest run`, etc.) on MESSAGE_CREATE.
 */
export async function handlePrefixMessage(
	client: Pick<Client, 'api'>,
	message: any,
	context: CommandRuntimeContext,
	botUserId: string,
): Promise<boolean> {
	if (!message || !message.channel_id) return false;
	const authorId = String(message.author?.id || '');
	if (!authorId) return false;

	// Ignore bots in Bot mode; in User selfbot mode restrict strictly to owner/self
	if (message.author?.bot) return false;
	if (
		context.accountMode === 'user' &&
		authorId !== botUserId &&
		!isBotOwner(authorId, context)
	) {
		return false;
	}

	const rawContent = String(message.content || '').trim();
	if (!rawContent) return false;

	const prefix = context.db.getPrefix();
	let afterPrefix: string | null = null;

	if (rawContent.toLowerCase().startsWith(prefix.toLowerCase())) {
		afterPrefix = rawContent.slice(prefix.length);
	} else {
		const mentionPrefix = `<@${botUserId}>`;
		const nickMentionPrefix = `<@!${botUserId}>`;
		if (rawContent.startsWith(mentionPrefix)) {
			afterPrefix = rawContent.slice(mentionPrefix.length);
		} else if (rawContent.startsWith(nickMentionPrefix)) {
			afterPrefix = rawContent.slice(nickMentionPrefix.length);
		}
	}

	if (afterPrefix === null) return false;
	const parsed = tokenizePrefixArgs(afterPrefix);
	if (!parsed) return false;

	const { commandName, args } = buildArgsForCommand(parsed);
	const inDm = !message.guild_id;

	// Protect user tokens pasted in public server channels
	if ((commandName === 'set-token' || commandName === 'link') && !inDm) {
		try {
			await (client.api as any).channels.deleteMessage(
				String(message.channel_id),
				String(message.id),
			);
		} catch {
			// Ignore if missing Manage Messages
		}
		await (client.api as any).channels.createMessage(String(message.channel_id), {
			content: `⚠️ Never post your Discord token in public channels! Deleted/ignored for safety — use \`/link\` or \`/set-token\` (invisible ephemeral reply), or DM me \`${prefix}link <token>\`.`,
		});
		return true;
	}

	const supportsComponents = context.accountMode === 'bot';
	const responder = makeMessageResponder(client, message, supportsComponents);
	const invocation: CommandInvocation = {
		source: 'prefix',
		commandName,
		caller: {
			id: authorId,
			username: String(message.author?.username || 'user'),
			permissions: null,
		},
		channelId: String(message.channel_id),
		guildId: message.guild_id ? String(message.guild_id) : null,
		inDm,
		supportsComponents,
		args,
	};

	try {
		await dispatchCommand(invocation, responder, context, client);
	} catch (err: any) {
		console.error(
			`[Kyoka Quest] Prefix command ${prefix}${commandName} error:`,
			err?.message || err,
		);
		await responder.reply({
			content: `Command error: ${err?.message || 'Unexpected error'}`,
		});
	}
	return true;
}
