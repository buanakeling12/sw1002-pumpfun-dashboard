import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bondingProgress, isPumpMint, isMigrated, normalizePair, dedupeByMint, filterTokens, detectAlerts, formatUsd } from '../lib/core.mjs';

const pair = (over = {}) => ({
  chainId: 'solana', dexId: 'pumpfun', pairAddress: 'Pair111',
  baseToken: { address: 'AbcPumpMint111111111111111111111111pump', name: 'Test', symbol: 'TEST' },
  priceUsd: '0.0001', marketCap: 34500,
  volume: { m5: 500, h1: 5000, h6: 9000, h24: 12000 },
  txns: { m5: { buys: 10, sells: 4 }, h1: { buys: 100, sells: 40 } },
  priceChange: { m5: 5, h1: -2, h24: 50 },
  pairCreatedAt: 1700000000000, url: 'https://dexscreener.com/solana/x',
  ...over,
});

test('bondingProgress estimates and clamps', () => {
  assert.equal(bondingProgress(0), 0);
  assert.equal(bondingProgress(null), 0);
  assert.ok(Math.abs(bondingProgress(34500) - 50) < 0.01);
  assert.equal(bondingProgress(10_000_000), 100);
});

test('isPumpMint / isMigrated', () => {
  assert.equal(isPumpMint('xyzpump'), true);
  assert.equal(isPumpMint('xyzPUMP'), true);
  assert.equal(isPumpMint('xyz'), false);
  assert.equal(isMigrated({ dexId: 'pumpswap' }), true);
  assert.equal(isMigrated({ dexId: 'pumpfun' }), false);
});

test('normalizePair maps mcap, volume, txns, bonding', () => {
  const t = normalizePair(pair());
  assert.equal(t.symbol, 'TEST');
  assert.equal(t.marketCapUsd, 34500);
  assert.equal(t.volume.h1, 5000);
  assert.equal(t.txns.h1.buys, 100);
  assert.ok(Math.abs(t.bondingProgressPct - 50) < 0.01);
  assert.equal(t.migrated, false);
  assert.equal(normalizePair({ chainId: 'base' }), null);
});

test('migrated pair is 100% bonding with liquidity', () => {
  const t = normalizePair(pair({ dexId: 'pumpswap', liquidity: { usd: 42000 } }));
  assert.equal(t.migrated, true);
  assert.equal(t.bondingProgressPct, 100);
  assert.equal(t.liquidityUsd, 42000);
});

test('dedupeByMint keeps strongest pair', () => {
  const a = normalizePair(pair());
  const b = normalizePair(pair({ dexId: 'pumpswap', liquidity: { usd: 99999 } }));
  const out = dedupeByMint([a, b]);
  assert.equal(out.length, 1);
  assert.equal(out[0].dexId, 'pumpswap');
});

test('filterTokens applies query/mcap/migrated/watchlist', () => {
  const a = normalizePair(pair());
  const b = normalizePair(pair({ dexId: 'pumpswap', baseToken: { address: 'Other111pump', name: 'Other', symbol: 'OTH' }, marketCap: 200000 }));
  assert.equal(filterTokens([a, b], { onlyMigrated: true }).length, 1);
  assert.equal(filterTokens([a, b], { minMarketCapUsd: 100000 })[0].symbol, 'OTH');
  assert.equal(filterTokens([a, b], { query: 'test' }).length, 1);
  assert.equal(filterTokens([a, b], { watchlistOnly: true, watchlist: [a.mint] }).length, 1);
});

test('detectAlerts: migration, mcap cross, volume spike, flow', () => {
  const prev = [normalizePair(pair())];
  const next = [normalizePair(pair({
    dexId: 'pumpswap', marketCap: 80000,
    volume: { m5: 4000, h1: 9000, h6: 9000, h24: 12000 },
    txns: { m5: { buys: 30, sells: 9 }, h1: { buys: 130, sells: 55 } },
  }))];
  const { alerts, flow } = detectAlerts(prev, next, { marketCapAlertUsd: 50000, volumeSpikeMultiplier: 3 });
  assert.deepEqual(alerts.map((a) => a.type).sort(), ['market_cap', 'migration', 'volume_spike']);
  assert.equal(flow[0].buys, 30);
  assert.equal(flow[0].sells, 15);
});

test('detectAlerts: new token, no false spike on dust', () => {
  const { alerts } = detectAlerts([], [normalizePair(pair())], {});
  assert.equal(alerts[0].type, 'new_token');
  const prev = [normalizePair(pair({ volume: { m5: 10, h1: 10, h6: 10, h24: 10 } }))];
  const next = [normalizePair(pair({ volume: { m5: 100, h1: 100, h6: 100, h24: 100 } }))];
  assert.equal(detectAlerts(prev, next, {}).alerts.length, 0);
});

test('formatUsd', () => {
  assert.equal(formatUsd(null), '—');
  assert.equal(formatUsd(1500), '$1.5K');
  assert.equal(formatUsd(2_500_000), '$2.50M');
});
