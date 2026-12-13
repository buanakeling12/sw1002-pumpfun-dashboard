import { filterTokens, detectAlerts, formatUsd } from '/core.mjs';

const $ = (id) => document.getElementById(id);
const watchlist = new Set(JSON.parse(localStorage.getItem('watchlist') || '[]'));
let prevTokens = null;
let timer = null;
let ws = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function filters() {
  return {
    query: $('q').value,
    minMarketCapUsd: Number($('minMcap').value || 0),
    minVolumeH1Usd: Number($('minVol').value || 0),
    minBondingPct: Number($('minBonding').value || 0),
    onlyMigrated: $('onlyMigrated').checked,
    watchlistOnly: $('watchOnly').checked,
    watchlist: [...watchlist],
  };
}

function pushFeed(id, html) {
  const ul = $(id);
  const li = document.createElement('li');
  li.innerHTML = html;
  ul.prepend(li);
  while (ul.children.length > 40) ul.lastChild.remove();
}

function render(tokens) {
  const shown = filterTokens(tokens, filters());
  $('grid').innerHTML = shown.map((t) => `
    <article class="card">
      <button class="star" data-mint="${esc(t.mint)}" title="Toggle watchlist">${watchlist.has(t.mint) ? '★' : '☆'}</button>
      <h3>${esc(t.symbol)} <span class="badge ${t.migrated ? 'migrated' : ''}">${t.migrated ? 'PumpSwap · migrated' : 'bonding curve'}</span></h3>
      <div>${esc(t.name)}</div>
      <div class="mint">${esc(t.mint)}</div>
      <dl>
        <dt>Market cap</dt><dd>${formatUsd(t.marketCapUsd)}</dd>
        <dt>Price</dt><dd>${formatUsd(t.priceUsd)}</dd>
        <dt>Volume 5m / 1h</dt><dd>${formatUsd(t.volume.m5)} / ${formatUsd(t.volume.h1)}</dd>
        <dt>Buys / sells 1h</dt><dd><span class="up">${t.txns.h1.buys}</span> / <span class="down">${t.txns.h1.sells}</span></dd>
        <dt>Change 1h</dt><dd class="${(t.priceChange.h1 || 0) >= 0 ? 'up' : 'down'}">${t.priceChange.h1 == null ? '—' : t.priceChange.h1.toFixed(1) + '%'}</dd>
        <dt>PumpSwap liquidity</dt><dd>${formatUsd(t.liquidityUsd)}</dd>
      </dl>
      <div>Bonding curve ≈ ${t.bondingProgressPct.toFixed(1)}%</div>
      <div class="bar"><div style="width:${t.bondingProgressPct.toFixed(1)}%"></div></div>
      <p><a href="${esc(t.pumpUrl)}" target="_blank" rel="noreferrer">pump.fun</a> · <a href="${esc(t.url)}" target="_blank" rel="noreferrer">DexScreener</a></p>
    </article>`).join('') || '<p>No tokens match the current filters.</p>';

  document.querySelectorAll('button.star').forEach((b) => b.addEventListener('click', () => {
    watchlist.has(b.dataset.mint) ? watchlist.delete(b.dataset.mint) : watchlist.add(b.dataset.mint);
    localStorage.setItem('watchlist', JSON.stringify([...watchlist]));
    refresh(false);
  }));

  const liq = tokens.filter((t) => t.migrated).sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  $('liquidity').innerHTML = liq.length
    ? liq.map((t) => `<li><strong>${esc(t.symbol)}</strong> liquidity ${formatUsd(t.liquidityUsd)} · mcap ${formatUsd(t.marketCapUsd)}</li>`).join('')
    : '<li>No migrated PumpSwap pairs in the current feed.</li>';
}

async function refresh(checkAlerts = true) {
  try {
    const res = await fetch('/api/feed');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.status);
    $('status').textContent = `${data.count} tokens · ${data.migrated} migrated · updated ${new Date(data.generatedAt).toLocaleTimeString()}`;
    if (checkAlerts && prevTokens) {
      const { alerts, flow } = detectAlerts(prevTokens, data.tokens, {
        marketCapAlertUsd: Number($('alertMcap').value || 50000),
        volumeSpikeMultiplier: Number($('spikeX').value || 3),
      });
      alerts.forEach((a) => pushFeed('alerts', `⚠ ${esc(a.message)}`));
      flow.forEach((f) => pushFeed('flow', `<strong>${esc(f.symbol)}</strong> <span class="up">+${f.buys} buys</span> <span class="down">+${f.sells} sells</span> (1h window delta)`));
    }
    prevTokens = data.tokens;
    render(data.tokens);
  } catch (err) {
    $('status').textContent = `Feed error: ${err.message} (retrying)`;
  }
}

function schedule() {
  clearInterval(timer);
  timer = setInterval(refresh, Math.max(5, Number($('refreshS').value || 10)) * 1000);
}

// Optional real-time stream: PumpPortal public WebSocket, browser-direct.
// If it cannot connect, polling above remains the source of truth.
$('wsToggle').addEventListener('change', (e) => {
  if (e.target.checked) {
    ws = new WebSocket('wss://pumpportal.fun/api/data');
    ws.onopen = () => {
      ws.send(JSON.stringify({ method: 'subscribeNewToken' }));
      ws.send(JSON.stringify({ method: 'subscribeMigration' }));
      pushFeed('alerts', 'PumpPortal WS connected (new tokens + migrations)');
    };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.txType === 'create') pushFeed('flow', `🆕 <strong>${esc(m.symbol || '?')}</strong> launched ${esc(m.mint || '')}`);
        else if (m.txType === 'migrate' || m.method === 'subscribeMigration') pushFeed('alerts', `🚀 Migration: ${esc(m.mint || JSON.stringify(m).slice(0, 120))}`);
      } catch { /* ignore non-JSON frames */ }
    };
    ws.onerror = () => pushFeed('alerts', 'PumpPortal WS failed to connect — polling feed still active');
  } else {
    ws?.close(); ws = null;
  }
});

document.querySelectorAll('.controls input').forEach((el) => el.addEventListener('input', () => { schedule(); if (prevTokens) render(prevTokens); }));
refresh();
schedule();
