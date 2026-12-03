import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Quest } from './quest';

/** Promo quests known to be uncompletable via API (from Auto-Quest-Discord). */
export const IGNORED_PROMO_QUEST_IDS = new Set<string>(['1412491570820812933']);

/** Known Discord quest metadata & fallback durations merged from Auto-Quest-Discord. */
export const QUEST_DB: Record<string, { name: string; duration: number }> = {
	'1432436088508780675': { name: 'R.E.P.O. Monster', duration: 900 },
	'1436125144404725770': { name: 'Download Comet Browser', duration: 900 },
	'1439764528715010058': { name: 'New Season Ahsarah', duration: 900 },
	'1440059727005614090': { name: 'Opera GX', duration: 42 },
	'1418350811687419914': { name: 'The Power of Nitro', duration: 24 },
	'1425677992721514516': { name: 'Battlefield 6 Launch', duration: 900 },
	'1432424574561026070': { name: 'Dance with a Demon', duration: 900 },
	'1435391191834165398': { name: 'ABI Red Drops Fest', duration: 900 },
	'1437518140476100638': { name: 'Marvel Rivals S5.0', duration: 900 },
	'1431027486506094623': { name: 'Amazon Luna', duration: 29 },
	'1428083229587669155': { name: 'Bloons TD 6 Dart Monkey', duration: 900 },
	'1428459919212019874': { name: 'Crimson Desert', duration: 29 },
	'1435016951251603496': { name: 'Courtroom Chaos', duration: 75 },
	'1421275302923079721': { name: 'Space Marine 2 Free Demo', duration: 900 },
	'1435012985872715946': { name: 'Anno 117', duration: 158 },
	'1432205768106705070': { name: 'Battlefield REDSEC', duration: 900 },
	'1435367355759726642': { name: 'King of Meat Sale', duration: 29 },
	'1436481141711442101': { name: 'Where Winds Meet Launch', duration: 900 },
	'1430279721777762495': { name: 'PvZ Replanted', duration: 900 },
	'1432798014786764871': { name: 'Honkai: Star Rail', duration: 900 },
	'1410358070831480904': { name: 'Mobile Orbs Intro', duration: 31 },
	'1428139680477614150': { name: 'ARC Raiders', duration: 91 },
	'1432410015721062480': { name: 'ARC Raiders', duration: 900 },
	'1427820398283722833': { name: 'Painkiller', duration: 99 },
	'1427811805065121875': { name: 'Battlefield 6 on PS5 Video', duration: 29 },
	'1435777559475257428': { name: 'Amazon', duration: 29 },
	'1422714633357103315': { name: 'Monopoly at McD\u2019s', duration: 96 },
	'1435324548827451605': { name: 'GO Wild Area 2025', duration: 29 },
	'1437537235133005914': { name: 'Call of Duty: Black Ops 7', duration: 900 },
	'1438202046804136028': { name: 'Microsoft Edge - Your AI Browser', duration: 29 },
	'1428092429030129755': { name: 'Chainsaw Man \u2013 The Movie: Reze Arc', duration: 61 },
	'1434969640194539610': { name: 'Dinkum on Switch', duration: 89 },
	'1438642430571315290': { name: 'Alloyed Collective Gupdoption', duration: 900 },
	'1433219183411462265': { name: 'Palworld Collab', duration: 900 },
	'1435003145339273317': { name: 'The Running Man', duration: 148 },
	'1433542422268350574': { name: 'Firefox', duration: 19 },
	'1430258734113755247': { name: 'Jurassic World Rebirth', duration: 29 },
	'1432770475590684784': { name: 'Fortnite Discord', duration: 900 },
	'1438303745166409840': { name: 'EVE Online Video', duration: 89 },
	'1425291943302398073': { name: 'Discord Halloween 2025', duration: 22 },
	'1427829905323724922': { name: 'Bugonia', duration: 114 },
};

export interface ActiveQuestProgress {
	questId: string;
	name: string;
	applicationName: string;
	taskType: string;
	reward: string;
	totalSeconds: number;
	doneSeconds: number;
	remainingSeconds: number;
	status: 'Pending' | 'Running' | 'Done' | 'Failed' | 'Unsupported';
	updatedAt: string;
}

const KNOWN_TASK_PRIORITY = [
	'WATCH_VIDEO',
	'WATCH_VIDEO_ON_MOBILE',
	'PLAY_ON_DESKTOP',
	'PLAY_ON_XBOX',
	'PLAY_ON_PLAYSTATION',
	'PLAY_ACTIVITY',
	'ACHIEVEMENT_IN_ACTIVITY',
	'STREAM_ON_DESKTOP',
];

export function formatDuration(seconds: number): string {
	const clean = Math.max(0, Math.floor(seconds));
	if (clean <= 0) return 'DONE';
	const hours = Math.floor(clean / 3600);
	const minutes = Math.floor((clean % 3600) / 60);
	const secs = clean % 60;
	return `${hours > 0 ? `${hours}h ` : ''}${minutes}m ${secs}s`;
}

export function renderProgressBar(done: number, total: number, width = 10): string {
	const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
	const filled = Math.round(ratio * width);
	const empty = Math.max(0, width - filled);
	const pct = Math.round(ratio * 100);
	return `[${'█'.repeat(filled)}${'░'.repeat(empty)}] ${pct}%`;
}

export function extractQuestDetails(quest: Quest): ActiveQuestProgress {
	const questId = quest.id || quest.config?.id || 'unknown';
	const known = QUEST_DB[questId];
	const name =
		quest.config?.messages?.quest_name?.trim() ||
		known?.name ||
		questId.toString().replace(/[_-]+/g, ' ');
	const applicationName = quest.config?.application?.name || 'Discord Quest';

	const tasks =
		quest.config?.task_config_v2?.tasks ||
		(quest.config as any)?.task_config?.tasks ||
		{};
	const availableTaskTypes = Object.keys(tasks);
	const taskType =
		KNOWN_TASK_PRIORITY.find((t) => tasks[t] != null) ||
		availableTaskTypes[0] ||
		'UNKNOWN';

	const totalSeconds = Math.max(
		1,
		Number(tasks[taskType]?.target ?? known?.duration ?? 900),
	);
	const doneSeconds = Math.min(
		totalSeconds,
		Math.max(0, Math.floor(Number(quest.userStatus?.progress?.[taskType]?.value ?? 0))),
	);
	const completed = quest.isCompleted();
	const remainingSeconds = completed ? 0 : Math.max(0, totalSeconds - doneSeconds);

	let reward = 'Discord Reward';
	const rewards = quest.config?.rewards_config?.rewards;
	if (Array.isArray(rewards) && rewards.length > 0) {
		if (rewards[0]?.messages?.name) {
			reward = rewards[0].messages.name;
		} else if (rewards[0]?.orb_quantity) {
			reward = `${rewards[0].orb_quantity} Orbs`;
		}
	}

	return {
		questId,
		name,
		applicationName,
		taskType,
		reward,
		totalSeconds,
		doneSeconds: completed ? totalSeconds : doneSeconds,
		remainingSeconds,
		status: completed
			? 'Done'
			: taskType === 'STREAM_ON_DESKTOP'
				? 'Unsupported'
				: 'Pending',
		updatedAt: new Date().toISOString(),
	};
}

/**
 * Load the Auto-Quest-Discord browser/desktop DevTools script (`code.js`).
 */
export function getAutoQuestScript(): string {
	const candidates = [
		path.join(process.cwd(), 'code.js'),
		typeof __dirname === 'string' ? path.resolve(__dirname, '..', 'code.js') : '',
	].filter(Boolean);

	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) {
			return fs.readFileSync(candidate, 'utf8');
		}
	}

	throw new Error('code.js script asset could not be found in Kyoka Quest root.');
}
