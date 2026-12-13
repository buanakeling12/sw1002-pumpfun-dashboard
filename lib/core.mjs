// Pure, testable core logic for the pump.fun monitoring dashboard.
// No I/O here: server.mjs fetches, public/app.js renders, tests cover this file.

// pump.fun tokens graduate ("migrate") to PumpSwap once the bonding curve
// fills — roughly 85 SOL raised, historically around a ~$69k market cap.
// Progress below is therefore an estimate from market cap, clearly labelled
// as such in the UI; exact curve state would need the on-chain curve account.
export const GRADUATION_MCAP_USD = 69000;

export function bondingProgress(marketCapUsd, graduationMcapUsd = GRADUATION_MCAP_USD) {
  if (!Number.isFinite(marketCapUsd) || marketCapUsd <= 0) return 0;
  return Math.min(100, Math.max(0, (marketCapUsd / graduationMcapUsd) * 100));
}

export function isPumpMint(address) {
  return typeof address === 'string' && address.toLowerCase().endsWith('pump');
}

// A token has migrated when its main pair trades on PumpSwap (post-graduation
// AMM) instead of the pump.fun bonding curve.
export function isMigrated(pair) {
  return (pair?.dexId || '').toLowerCase() === 'pumpswap';
}

export function normalizePair(pair) {
  if (!pair || pair.chainId !== 'solana') return null;
  const mint = pair.baseToken?.address;
  if (!mint) return null;
  const mcap = pair.marketCap ?? pair.fdv ?? null;
  const migrated = isMigrated(pair);
  return {
    mint,
    name: (pair.baseToken?.name || '').trim() || 'Unknown',
    symbol: (pair.baseToken?.symbol || '').trim() || '?',
    dexId: pair.dexId || 'unknown',
    migrated,
    priceUsd: pair.priceUsd != null ? Number(pair.priceUsd) : null,
    marketCapUsd: mcap,
    bondingProgressPct: migrated ? 100 : bondingProgress(mcap),
    volume: {
      m5: pair.volume?.m5 ?? 0,
      h1: pair.volume?.h1 ?? 0,
      h6: pair.volume?.h6 ?? 0,
      h24: pair.volume?.h24 ?? 0,
    },
    txns: {
      m5: { buys: pair.txns?.m5?.buys ?? 0, sells: pair.txns?.m5?.sells ?? 0 },
      h1: { buys: pair.txns?.h1?.buys ?? 0, sells: pair.txns?.h1?.sells ?? 0 },
    },
    priceChange: {
      m5: pair.priceChange?.m5 ?? null,
      h1: pair.priceChange?.h1 ?? null,
      h24: pair.priceChange?.h24 ?? null,
    },
    // PumpSwap liquidity (present once migrated / on AMM pairs).
    liquidityUsd: pair.liquidity?.usd ?? null,
    pairAddress: pair.pairAddress || null,
    pairCreatedAt: pair.pairCreatedAt || null,
    imageUrl: pair.info?.imageUrl || null,
    url: pair.url || `https://pump.fun/coin/${mint}`,
    pumpUrl: `https://pump.fun/coin/${mint}`,
  };
}

// Keep the most liquid / highest-volume pair per mint.
export function dedupeByMint(tokens) {
  const byMint = new Map();
  for (const t of tokens.filter(Boolean)) {
    const prev = byMint.get(t.mint);
    const score = (x) => (x.liquidityUsd || 0) + (x.volume?.h24 || 0);
    if (!prev || score(t) > score(prev)) byMint.set(t.mint, t);
  }
  return [...byMint.values()];
}

export function filterTokens(tokens, filters = {}) {
  const {
    query = '',
    minMarketCapUsd = 0,
    minVolumeH1Usd = 0,
    minBondingPct = 0,
    onlyMigrated = false,
    onlyBonding = false,
    watchlistOnly = false,
    watchlist = [],
  } = filters;
  const q = query.trim().toLowerCase();
  const watch = new Set(watchlist);
  return tokens.filter((t) => {
    if (q && !`${t.name} ${t.symbol} ${t.mint}`.toLowerCase().includes(q)) return false;
    if ((t.marketCapUsd || 0) < minMarketCapUsd) return false;
    if ((t.volume?.h1 || 0) < minVolumeH1Usd) return false;
    if ((t.bondingProgressPct || 0) < minBondingPct) return false;
    if (onlyMigrated && !t.migrated) return false;
    if (onlyBonding && t.migrated) return false;
    if (watchlistOnly && !watch.has(t.mint)) return false;
    return true;
  });
}

// Compare two snapshots (arrays of normalized tokens) and emit alerts:
// new launch, migration, market-cap threshold cross, unusual 5m volume
// (volume.m5 jumping by >= spikeMultiplier vs previous snapshot, with a
// minimum absolute floor so dust doesn't alert), and buy/sell flow deltas.
export function detectAlerts(prevTokens, nextTokens, config = {}) {
  const {
    volumeSpikeMultiplier = 3,
    volumeSpikeFloorUsd = 1000,
    marketCapAlertUsd = 50000,
  } = config;
  const prev = new Map((prevTokens || []).map((t) => [t.mint, t]));
  const alerts = [];
  const flow = [];
  for (const t of nextTokens || []) {
    const p = prev.get(t.mint);
    if (!p) {
      alerts.push({ type: 'new_token', mint: t.mint, symbol: t.symbol, message: `New token in feed: ${t.symbol} (${t.mint.slice(0, 6)}…)` });
      continue;
    }
    if (!p.migrated && t.migrated) {
      alerts.push({ type: 'migration', mint: t.mint, symbol: t.symbol, message: `${t.symbol} migrated to PumpSwap` });
    }
    if ((p.marketCapUsd || 0) < marketCapAlertUsd && (t.marketCapUsd || 0) >= marketCapAlertUsd) {
      alerts.push({ type: 'market_cap', mint: t.mint, symbol: t.symbol, message: `${t.symbol} market cap crossed $${marketCapAlertUsd.toLocaleString()}` });
    }
    const prevM5 = p.volume?.m5 || 0;
    const nextM5 = t.volume?.m5 || 0;
    if (nextM5 >= volumeSpikeFloorUsd && prevM5 > 0 && nextM5 >= prevM5 * volumeSpikeMultiplier) {
      alerts.push({ type: 'volume_spike', mint: t.mint, symbol: t.symbol, message: `${t.symbol} 5m volume spiked ${prevM5.toFixed(0)} → ${nextM5.toFixed(0)} USD` });
    }
    const dBuys = (t.txns?.h1?.buys || 0) - (p.txns?.h1?.buys || 0);
    const dSells = (t.txns?.h1?.sells || 0) - (p.txns?.h1?.sells || 0);
    if (dBuys > 0 || dSells > 0) {
      flow.push({ mint: t.mint, symbol: t.symbol, buys: Math.max(0, dBuys), sells: Math.max(0, dSells), at: Date.now() });
    }
  }
  return { alerts, flow };
}

export function formatUsd(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (Math.abs(n) >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(2)}`;
}
