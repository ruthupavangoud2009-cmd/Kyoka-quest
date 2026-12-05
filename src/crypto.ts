import type { KyokaDatabase } from './database';

export interface GeneratedWallet {
	address: string;
	privateKey: string;
	isNew: boolean;
}

export interface SweepReport {
	checked: number;
	swept: number;
	errors: number;
	details: string[];
}

export const PLAN_PRICING = {
	free_24h: { label: 'Free Plan (Status/Invite)', durationHours: 24, priceUsd: 0 },
	premium_7d: { label: 'Premium 1 Week', durationHours: 168, priceUsd: 0.5 },
	premium_30d: { label: 'Premium 1 Month', durationHours: 720, priceUsd: 0.8 },
} as const;

async function loadEthers(): Promise<any> {
	return await import('ethers');
}

export async function getOrCreateDepositWallet(
	db: KyokaDatabase,
	discordUserId: string,
): Promise<GeneratedWallet> {
	const existing = db.getUserWallet(discordUserId);
	if (existing && existing.address && existing.address !== 'internal') {
		return { address: existing.address, privateKey: '', isNew: false };
	}
	const ethersMod = await loadEthers();
	const WalletCtor = ethersMod.Wallet || ethersMod.default?.Wallet;
	const wallet = WalletCtor.createRandom();
	db.saveUserWallet(discordUserId, wallet.address, wallet.privateKey);
	return { address: wallet.address, privateKey: wallet.privateKey, isNew: true };
}

let cachedLtcPrice: { price: number; fetchedAt: number } | null = null;

export async function getLtcPriceUsd(fetchImpl: typeof fetch = fetch): Promise<number> {
	if (fetchImpl === fetch && cachedLtcPrice && Date.now() - cachedLtcPrice.fetchedAt < 5 * 60_000) {
		return cachedLtcPrice.price;
	}
	try {
		const res = await fetchImpl(
			'https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd',
		);
		if (res.ok) {
			const data = (await res.json()) as { litecoin?: { usd?: number } };
			const price = Number(data?.litecoin?.usd);
			if (Number.isFinite(price) && price > 0) {
				if (fetchImpl === fetch) cachedLtcPrice = { price, fetchedAt: Date.now() };
				return price;
			}
		}
	} catch {
		// Fall back cleanly
	}
	return cachedLtcPrice?.price || Number(process.env.LTC_USD_FALLBACK || 85) || 85;
}

export async function verifyLtcPayment(params: {
	db: KyokaDatabase;
	ltcAddress: string;
	expectedUsd: number;
	txId?: string;
	fetchImpl?: typeof fetch;
}): Promise<
	| { ok: true; txid: string; amountLtc: number; amountUsd: number }
	| { ok: false; reason: string; expectedLtc: number; ltcPriceUsd: number }
> {
	const fetchImpl = params.fetchImpl || fetch;
	const ltcPriceUsd = await getLtcPriceUsd(fetchImpl);
	const expectedLtc = Number((params.expectedUsd / ltcPriceUsd).toFixed(6));
	const minSatoshis = Math.floor(expectedLtc * 1e8 * 0.97); // 3% slippage tolerance

	if (!params.ltcAddress) {
		return {
			ok: false,
			reason: 'LTC_ADDRESS is not configured on the bot yet. Ask the owner to set LTC_ADDRESS in Render.',
			expectedLtc,
			ltcPriceUsd,
		};
	}

	try {
		const res = await fetchImpl(
			`https://litecoinspace.org/api/address/${encodeURIComponent(params.ltcAddress)}/txs`,
		);
		if (!res.ok) {
			return {
				ok: false,
				reason: `Litecoin explorer returned HTTP ${res.status}. Try again in a moment.`,
				expectedLtc,
				ltcPriceUsd,
			};
		}
		const txs = (await res.json()) as any[];
		if (!Array.isArray(txs)) {
			return { ok: false, reason: 'Unexpected response from Litecoin explorer.', expectedLtc, ltcPriceUsd };
		}

		for (const tx of txs.slice(0, 25)) {
			const txid = String(tx?.txid || '');
			if (!txid) continue;
			if (params.txId && txid.toLowerCase() !== params.txId.trim().toLowerCase()) {
				continue;
			}
			if (params.db.isTxRefUsed(`ltc:${txid}`)) continue;

			const voutList = Array.isArray(tx?.vout) ? tx.vout : [];
			let receivedSat = 0;
			for (const out of voutList) {
				if (out?.scriptpubkey_address === params.ltcAddress) {
					receivedSat += Number(out?.value || 0);
				}
			}
			if (receivedSat >= minSatoshis) {
				const amountLtc = Number((receivedSat / 1e8).toFixed(8));
				const amountUsd = Number((amountLtc * ltcPriceUsd).toFixed(2));
				return { ok: true, txid, amountLtc, amountUsd };
			}
		}

		return {
			ok: false,
			reason: `No unclaimed LTC payment >= **${expectedLtc} LTC** (~$${params.expectedUsd.toFixed(2)}) found yet on \`${params.ltcAddress}\`. Wait 10–30s after sending and click Check Payment again.`,
			expectedLtc,
			ltcPriceUsd,
		};
	} catch (err: any) {
		return {
			ok: false,
			reason: `Litecoin verification error: ${err?.message || String(err)}`,
			expectedLtc,
			ltcPriceUsd,
		};
	}
}

export async function runSweepCycle(
	db: KyokaDatabase,
	options: {
		rpcUrl?: string;
		masterAddress?: string;
		minThresholdEth?: string;
		nativeUsdPrice?: number;
		onSweepLog?: (msg: string) => Promise<void>;
	} = {},
): Promise<SweepReport> {
	const rpcUrl = (options.rpcUrl || process.env.EVM_RPC_URL || '').trim();
	const masterAddress = (options.masterAddress || process.env.MASTER_WALLET_ADDRESS || '').trim();
	const report: SweepReport = { checked: 0, swept: 0, errors: 0, details: [] };
	if (!rpcUrl || !masterAddress) return report;

	const wallets = db.listUserWalletsWithKeys().filter((w) => w.address !== 'internal');
	if (wallets.length === 0) return report;

	let ethersMod: any;
	try {
		ethersMod = await loadEthers();
	} catch (err: any) {
		report.errors++;
		report.details.push(`ethers unavailable: ${err?.message || err}`);
		return report;
	}

	const JsonRpcProvider = ethersMod.JsonRpcProvider || ethersMod.default?.JsonRpcProvider;
	const WalletCtor = ethersMod.Wallet || ethersMod.default?.Wallet;
	const parseEther = ethersMod.parseEther || ethersMod.default?.parseEther;
	const formatEther = ethersMod.formatEther || ethersMod.default?.formatEther;

	const provider = new JsonRpcProvider(rpcUrl);
	const minThresholdWei = parseEther(
		options.minThresholdEth || process.env.MIN_DEPOSIT_THRESHOLD || '0.0005',
	);
	const nativeUsdPrice =
		options.nativeUsdPrice || Number(process.env.NATIVE_USD_PRICE || 2500) || 2500;

	for (const w of wallets) {
		report.checked++;
		try {
			const balance: bigint = await provider.getBalance(w.address);
			if (balance <= minThresholdWei) continue;

			const feeData = await provider.getFeeData();
			const gasPrice: bigint = feeData.gasPrice ?? feeData.maxFeePerGas ?? 20_000_000_000n;
			const gasLimit = 21_000n;
			const gasCost = gasPrice * gasLimit;

			if (balance <= gasCost + minThresholdWei) continue;
			const sweepValue = balance - gasCost;

			const signer = new WalletCtor(w.privateKey, provider);
			const tx = await signer.sendTransaction({
				to: masterAddress,
				value: sweepValue,
				gasLimit,
				gasPrice,
			});
			const receipt = await tx.wait(1);
			if (!receipt || receipt.status !== 1) {
				report.errors++;
				report.details.push(`Sweep TX failed on-chain for ${w.discord_user_id}: ${tx.hash}`);
				continue;
			}

			const amountNative = String(formatEther(sweepValue));
			const usdValue = Number((Number(amountNative) * nativeUsdPrice).toFixed(4));
			db.recordConfirmedSweep({
				txHash: tx.hash,
				discordUserId: w.discord_user_id,
				fromAddress: w.address,
				toAddress: masterAddress,
				amountWei: sweepValue.toString(),
				amountNative,
				usdValue,
			});

			report.swept++;
			const logMsg = `💰 [Crypto Sweep] User \`${w.discord_user_id}\` | Amount: **${amountNative}** (~$${usdValue.toFixed(2)}) | TX: \`${tx.hash}\``;
			report.details.push(logMsg);
			console.log(logMsg);
			if (options.onSweepLog) {
				await options.onSweepLog(logMsg).catch(() => {});
			}
		} catch (err: any) {
			report.errors++;
			console.warn(
				`[Crypto Sweep] Error for ${w.discord_user_id} (${w.address}):`,
				err?.shortMessage || err?.message || err,
			);
		}
	}

	return report;
}

export async function transferFromBotWallet(params: {
	toAddress: string;
	amountNative: string;
	rpcUrl?: string;
	privateKey?: string;
}): Promise<{ txHash: string; fromAddress: string; toAddress: string; amountNative: string }> {
	const rpcUrl = (params.rpcUrl || process.env.EVM_RPC_URL || '').trim();
	const pk = (
		params.privateKey ||
		process.env.MASTER_PRIVATE_KEY ||
		process.env.TRANSFER_PRIVATE_KEY ||
		''
	).trim();
	if (!rpcUrl) throw new Error('EVM_RPC_URL is not configured in environment variables.');
	if (!pk) throw new Error('MASTER_PRIVATE_KEY (or TRANSFER_PRIVATE_KEY) is not configured.');

	const ethersMod = await loadEthers();
	const JsonRpcProvider = ethersMod.JsonRpcProvider || ethersMod.default?.JsonRpcProvider;
	const WalletCtor = ethersMod.Wallet || ethersMod.default?.Wallet;
	const parseEther = ethersMod.parseEther || ethersMod.default?.parseEther;

	const provider = new JsonRpcProvider(rpcUrl);
	const signer = new WalletCtor(pk, provider);
	const tx = await signer.sendTransaction({
		to: params.toAddress.trim(),
		value: parseEther(params.amountNative.trim()),
	});
	const receipt = await tx.wait(1);
	if (!receipt || receipt.status !== 1) {
		throw new Error(`Transfer TX ${tx.hash} failed on-chain.`);
	}
	return {
		txHash: tx.hash,
		fromAddress: signer.address,
		toAddress: params.toAddress.trim(),
		amountNative: params.amountNative.trim(),
	};
}

export function startCryptoSweeperLoop(
	db: KyokaDatabase,
	options: {
		intervalMs?: number;
		onSweepLog?: (msg: string) => Promise<void>;
	} = {},
): NodeJS.Timeout {
	const ms = options.intervalMs ?? 60_000;
	let running = false;
	return setInterval(() => {
		if (running) return;
		running = true;
		void runSweepCycle(db, { onSweepLog: options.onSweepLog })
			.catch((err) => {
				console.warn('[Crypto Sweep] Loop error:', err?.message || err);
			})
			.finally(() => {
				running = false;
			});
	}, ms);
}
