import { ClientQuest } from './client';
import type { KyokaDatabase } from './database';
import { detectDiscordAccount } from './intents';
import { type ActiveQuestProgress, extractQuestDetails } from './questCatalog';
import type { ServerRuntimeStatus } from './server';
import { Utils } from './utils';

const BOT_NAME = 'Kyoka Quest';
const inFlightUserRuns = new Set<string>();

export interface QuestScanResult {
	userId: string;
	username: string;
	totalQuests: number;
	validQuests: ActiveQuestProgress[];
	claimableQuests: ActiveQuestProgress[];
	completedQuests: ActiveQuestProgress[];
}

export interface QuestCycleOutcome {
	questsFound: number;
	questsCompleted: number;
	questsFailed: number;
	summary: string;
	details: ActiveQuestProgress[];
}

async function createRestOnlyUserClient(userToken: string): Promise<{
	client: ClientQuest;
	userId: string;
	username: string;
}> {
	const account = await detectDiscordAccount(userToken);
	if (account.mode !== 'user') {
		throw new Error(
			'This token belongs to a Discord Bot application. Discord Quests (/quests/@me) require a User account token (or use /script in Discord Desktop/Browser).',
		);
	}
	const client = new ClientQuest(userToken, {
		mode: 'user',
		authorizedPrivilegedIntents: 0,
		requestedIntents: 0,
	});
	await Promise.allSettled([Utils.updateLatestBuildVersion(), client.setupWebhook()]);
	return { client, userId: account.userId, username: account.username };
}

export function isUserRunActive(userId: string): boolean {
	return inFlightUserRuns.has(userId);
}

/**
 * Fetch available Discord quests for a User token via REST without opening another Gateway WS.
 */
export async function scanQuestsForUserToken(
	userToken: string,
	db: KyokaDatabase,
	includeExcluded = false,
): Promise<QuestScanResult> {
	const { client, userId, username } = await createRestOnlyUserClient(userToken);
	await client.fetchQuests(includeExcluded);
	const manager = client.questManager!;

	const allQuests = manager.list();
	const valid = manager.filterQuestsValidToDo();
	const claimable = manager.filterQuestsValidToRedeem();
	const completed = manager.getCompleted();

	for (const q of allQuests) {
		const info = extractQuestDetails(q);
		db.upsertQuest({
			quest_id: q.id,
			quest_name: info.name,
			app_name: info.applicationName,
			task_types: [info.taskType],
			status: q.isCompleted() ? 'completed' : 'pending',
			enrolled_at: q.userStatus?.enrolled_at || null,
			completed_at: q.userStatus?.completed_at || null,
		});
	}

	return {
		userId,
		username,
		totalQuests: allQuests.length,
		validQuests: valid.map(extractQuestDetails),
		claimableQuests: claimable.map(extractQuestDetails),
		completedQuests: completed.map(extractQuestDetails),
	};
}

/**
 * Execute all valid Discord quests on an initialized User ClientQuest and sync live countdowns & DB.
 */
export async function executeQuestsOnUserClient(
	client: ClientQuest,
	db: KyokaDatabase,
	runtime: ServerRuntimeStatus,
	accountLabel?: string,
): Promise<QuestCycleOutcome> {
	const cycleId = db.startCycleLog();
	runtime.status = 'running_cycle';
	runtime.lastError = null;

	let questsFound = 0;
	let questsCompleted = 0;
	let questsFailed = 0;
	let summary = 'No valid quests available.';
	let activeList: ActiveQuestProgress[] = [];

	try {
		runtime.currentTask = accountLabel
			? `Fetching quests for @${accountLabel}...`
			: 'Fetching available Discord quests...';

		await client.fetchQuests(false);
		const questsValid = client.questManager!.filterQuestsValidToDo();
		questsFound = questsValid.length;
		console.log(
			`[${BOT_NAME}] Found ${questsValid.length} valid quest(s)${accountLabel ? ` for @${accountLabel}` : ''}.`,
		);

		activeList = questsValid.map((q) => {
			const detail = extractQuestDetails(q);
			detail.status = detail.status === 'Unsupported' ? 'Unsupported' : 'Running';
			db.upsertQuest({
				quest_id: q.id,
				quest_name: detail.name,
				app_name: detail.applicationName,
				task_types: [detail.taskType],
				status: 'in_progress',
				enrolled_at: q.userStatus?.enrolled_at || new Date().toISOString(),
				incrementAttempt: true,
			});
			return detail;
		});
		runtime.activeQuests = activeList;

		runtime.currentTask =
			questsValid.length > 0
				? `Completing ${questsValid.length} active quest(s)...`
				: 'Online 24/7 • Monitoring quests';

		const results = await Promise.allSettled(
			questsValid.map((quest, idx) =>
				client.questManager!
					.doingQuest(quest, ({ doneSeconds, totalSeconds, completed }) => {
						const snap = activeList[idx];
						if (!snap) return;
						snap.doneSeconds = Math.min(totalSeconds, Math.max(0, Math.floor(doneSeconds)));
						snap.totalSeconds = Math.max(1, Math.floor(totalSeconds));
						snap.remainingSeconds = completed
							? 0
							: Math.max(0, snap.totalSeconds - snap.doneSeconds);
						snap.status = completed ? 'Done' : 'Running';
						snap.updatedAt = new Date().toISOString();
					})
					.then(() => quest),
			),
		);

		for (let i = 0; i < results.length; i++) {
			const q = questsValid[i];
			const r = results[i];
			const snap = activeList[i];
			const taskTypes = snap ? [snap.taskType] : [];
			if (r.status === 'fulfilled' && q.isCompleted()) {
				questsCompleted++;
				if (snap) {
					snap.doneSeconds = snap.totalSeconds;
					snap.remainingSeconds = 0;
					snap.status = 'Done';
					snap.updatedAt = new Date().toISOString();
				}
				db.upsertQuest({
					quest_id: q.id,
					quest_name: snap?.name || q.config.messages.quest_name,
					app_name: snap?.applicationName || q.config.application.name,
					task_types: taskTypes,
					status: 'completed',
					completed_at: q.userStatus?.completed_at || new Date().toISOString(),
					last_error: null,
				});
			} else if (r.status === 'rejected') {
				questsFailed++;
				if (snap) {
					snap.status = 'Failed';
					snap.updatedAt = new Date().toISOString();
				}
				db.upsertQuest({
					quest_id: q.id,
					quest_name: snap?.name || q.config.messages.quest_name,
					app_name: snap?.applicationName || q.config.application.name,
					task_types: taskTypes,
					status: 'failed',
					last_error: String(r.reason?.message || r.reason || 'Unknown error'),
				});
			} else {
				db.upsertQuest({
					quest_id: q.id,
					quest_name: snap?.name || q.config.messages.quest_name,
					app_name: snap?.applicationName || q.config.application.name,
					task_types: taskTypes,
					status: q.isCompleted() ? 'completed' : 'pending',
					completed_at: q.userStatus?.completed_at || null,
				});
				if (q.isCompleted()) questsCompleted++;
			}
		}

		summary = `Found ${questsFound}, completed ${questsCompleted}, failed ${questsFailed}.`;
		if (questsCompleted > 0) {
			client.sendWebhookMessage(
				`⚡ **${BOT_NAME}** completed **${questsCompleted}** quest(s)! (Total all-time: **${db.getStats().total_quests_completed + questsCompleted}**)`,
			);
		}
		console.log(`[${BOT_NAME}] Cycle complete (${summary}).`);

		db.finishCycleLog(cycleId, {
			quests_found: questsFound,
			quests_completed: questsCompleted,
			quests_failed: questsFailed,
			status: 'completed',
			summary,
		});
		await db.syncToCloud();
		return {
			questsFound,
			questsCompleted,
			questsFailed,
			summary,
			details: activeList,
		};
	} catch (err: any) {
		const message = err instanceof Error ? err.message : String(err);
		runtime.lastError = message;
		console.error(`[${BOT_NAME}] Quest cycle error:`, message);
		db.finishCycleLog(cycleId, {
			quests_found: questsFound,
			quests_completed: questsCompleted,
			quests_failed: questsFailed,
			status: 'error',
			summary: message,
		});
		await db.syncToCloud();
		return {
			questsFound,
			questsCompleted,
			questsFailed,
			summary: `Error: ${message}`,
			details: activeList,
		};
	}
}

/**
 * Execute quests for a user token via REST-only session while guarding against duplicate concurrent runs.
 */
export async function executeQuestsForUserToken(
	userToken: string,
	db: KyokaDatabase,
	runtime: ServerRuntimeStatus,
): Promise<QuestCycleOutcome & { userId: string; username: string }> {
	const { client, userId, username } = await createRestOnlyUserClient(userToken);
	if (inFlightUserRuns.has(userId)) {
		throw new Error(
			`A quest run is already in progress for @${username}. Use /countdown to view live progress.`,
		);
	}
	inFlightUserRuns.add(userId);
	try {
		const outcome = await executeQuestsOnUserClient(client, db, runtime, username);
		return { ...outcome, userId, username };
	} finally {
		inFlightUserRuns.delete(userId);
	}
}
