// ev-simulator.js — Pack EV calculator and pack opening simulator

const RARITY_LABELS = {
  // Pokemon SV
  hyper_rare:                   'Hyper Rare',
  special_illustration_rare:    'Special Illustration Rare',
  illustration_rare:            'Illustration Rare',
  ultra_rare:                   'Ultra Rare',
  double_rare:                  'Double Rare',
  // Pokemon older
  secret_rare:                  'Secret Rare',
  rainbow_rare:                 'Rainbow Rare',
  gold_rare:                    'Gold Rare',
  full_art:                     'Full Art',
  // One Piece
  leader:                       'Leader',
  super_rare:                   'Super Rare',
  rare:                         'Rare',
  // Riftbound
  alt_art:                      'Alt Art',
  legendary:                    'Legendary',
  epic:                         'Epic',
  holo_rare:                    'Holo Rare',
};

const RARITY_BADGE = {
  hyper_rare:                   'warning',
  special_illustration_rare:    'danger',
  illustration_rare:            'primary',
  ultra_rare:                   'info',
  double_rare:                  'success',
  secret_rare:                  'warning',
  rainbow_rare:                 'danger',
  gold_rare:                    'warning',
  full_art:                     'primary',
  leader:                       'danger',
  super_rare:                   'primary',
  rare:                         'success',
  alt_art:                      'warning',
  legendary:                    'danger',
  epic:                         'primary',
  holo_rare:                    'success',
};

const GAME_LABELS = {
  pokemon:   'Pokemon',
  'one-piece': 'One Piece',
  riftbound: 'Riftbound',
};

// ── State ──────────────────────────────────────────────────────────────────
let allPullRates = [];
let pricedCards = [];   // single cards with price attached
let priceDate = '';

// Per selected set
let activePullRates = [];     // [{rarity, pull_rate_per_pack}]
let activeCardPool = new Map(); // rarity -> [{name, card_number, price}]
let totalHitRate = 0;

// ── Init ───────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const [pullRates, allCards, latestPrices] = await Promise.all([
      loadJsonData('data/set-pull-rates.json'),
      loadJsonData('data/single-cards.json'),
      loadJsonData('data/tcgplayer-latest-prices.json'),
    ]);

    allPullRates = pullRates;

    // Latest price date
    if (latestPrices.length > 0) {
      priceDate = latestPrices[0].date;
      document.getElementById('priceDate').textContent = `Prices as of ${priceDate}`;
    }

    // Build price lookup: tcgplayer_id -> market_price
    const priceMap = new Map(
      latestPrices
        .filter(p => p.market_price != null)
        .map(p => [p.tcgplayer_id, p.market_price])
    );

    // Join cards with prices
    pricedCards = allCards
      .filter(c => c.tcgplayer_id && priceMap.has(c.tcgplayer_id))
      .map(c => ({ ...c, price: priceMap.get(c.tcgplayer_id) }));

    buildGameSelector();
    document.getElementById('loadingState').classList.add('d-none');

  } catch (err) {
    document.getElementById('loadingState').classList.add('d-none');
    const el = document.getElementById('errorState');
    el.textContent = `Failed to load data: ${err.message}`;
    el.classList.remove('d-none');
  }
});

// ── Selectors ──────────────────────────────────────────────────────────────
function buildGameSelector() {
  // Find games that have both pull rate data AND priced cards
  const setsWithPullRates = new Set(allPullRates.map(r => r.set_code));
  const setsWithPrices = new Set(pricedCards.map(c => c.set_code));
  const validSets = [...setsWithPullRates].filter(s => setsWithPrices.has(s));

  // Build game -> [{set_code, set_name, era}] map
  const gameMap = new Map();
  for (const r of allPullRates) {
    if (!validSets.includes(r.set_code)) continue;
    // Infer game from set_code prefix
    const game = inferGame(r.set_code);
    if (!gameMap.has(game)) gameMap.set(game, new Map());
    gameMap.get(game).set(r.set_code, { set_code: r.set_code, set_name: r.set_name, era: r.era });
  }

  const gameSelect = document.getElementById('gameSelect');
  gameSelect.innerHTML = '<option value="">Select game...</option>';
  for (const [game, sets] of gameMap) {
    const opt = document.createElement('option');
    opt.value = game;
    opt.textContent = GAME_LABELS[game] || game;
    gameSelect.appendChild(opt);
  }

  // Store for use in set selector
  gameSelect._gameMap = gameMap;

  gameSelect.addEventListener('change', () => {
    const game = gameSelect.value;
    const setSelect = document.getElementById('setSelect');
    setSelect.innerHTML = '<option value="">Select set...</option>';
    setSelect.disabled = !game;

    if (!game) return;
    const sets = gameMap.get(game) || new Map();

    // Group by era
    const byEra = new Map();
    for (const [setCode, meta] of sets) {
      if (!byEra.has(meta.era)) byEra.set(meta.era, []);
      byEra.get(meta.era).push({ setCode, ...meta });
    }

    for (const [era, eraSets] of byEra) {
      const group = document.createElement('optgroup');
      group.label = era;
      for (const s of eraSets.sort((a, b) => a.setCode.localeCompare(b.setCode))) {
        const opt = document.createElement('option');
        opt.value = s.setCode;
        opt.textContent = s.set_name;
        group.appendChild(opt);
      }
      setSelect.appendChild(group);
    }

    // Clear results
    clearResults();
  });

  document.getElementById('setSelect').addEventListener('change', e => {
    const setCode = e.target.value;
    if (setCode) loadSet(setCode);
    else clearResults();
  });
}

function inferGame(setCode) {
  if (setCode.startsWith('op') || setCode.startsWith('eb') || setCode.startsWith('prb') || setCode.startsWith('st')) return 'one-piece';
  if (setCode.startsWith('rb')) return 'riftbound';
  return 'pokemon';
}

// ── Load set ───────────────────────────────────────────────────────────────
function loadSet(setCode) {
  clearResults();

  // Pull rates for this set, sorted rarest first (lowest pull_rate_per_pack)
  activePullRates = allPullRates
    .filter(r => r.set_code === setCode)
    .sort((a, b) => a.pull_rate_per_pack - b.pull_rate_per_pack);

  if (activePullRates.length === 0) return;

  // Cards for this set that have prices, grouped by rarity
  const setCards = pricedCards.filter(c => c.set_code === setCode);
  activeCardPool = new Map();
  for (const card of setCards) {
    if (!activeCardPool.has(card.rarity)) activeCardPool.set(card.rarity, []);
    activeCardPool.get(card.rarity).push(card);
  }

  totalHitRate = activePullRates.reduce((s, r) => s + r.pull_rate_per_pack, 0);
  totalHitRate = Math.min(totalHitRate, 1);

  renderEV();
  document.getElementById('evContent').classList.remove('d-none');
  document.getElementById('btn1Pack').addEventListener('click', openOnePack, { once: false });
  document.getElementById('btnMultiPack').addEventListener('click', openMultiPack);
  document.getElementById('btnReset').addEventListener('click', resetSimulator);
}

function clearResults() {
  document.getElementById('evContent').classList.add('d-none');
  document.getElementById('singlePackResult').classList.add('d-none');
  document.getElementById('multiPackResult').classList.add('d-none');
  document.getElementById('btnReset').classList.add('d-none');
  // Remove event listeners by cloning
  ['btn1Pack', 'btnMultiPack', 'btnReset'].forEach(id => {
    const el = document.getElementById(id);
    el.replaceWith(el.cloneNode(true));
  });
}

// ── EV Calculation ─────────────────────────────────────────────────────────
function renderEV() {
  let totalEV = 0;
  let totalTracked = 0;
  const rows = [];

  for (const rr of activePullRates) {
    const pool = activeCardPool.get(rr.rarity) || [];
    const prices = pool.map(c => c.price);
    const avgPrice = prices.length > 0 ? prices.reduce((a, b) => a + b, 0) / prices.length : 0;
    const evContrib = rr.pull_rate_per_pack * avgPrice;
    totalEV += evContrib;
    totalTracked += pool.length;
    rows.push({ rarity: rr.rarity, pullRate: rr.pull_rate_per_pack, tracked: pool.length, avgPrice, evContrib });
  }

  // Summary
  document.getElementById('summaryEV').textContent = fmt$(totalEV);
  document.getElementById('summaryHitRate').textContent = fmtPct(totalHitRate);
  document.getElementById('summaryCards').textContent = totalTracked;

  // Breakdown table
  const tbody = document.getElementById('evBreakdownBody');
  tbody.innerHTML = rows.map(r => `
    <tr>
      <td><span class="badge bg-${RARITY_BADGE[r.rarity] || 'secondary'}">${RARITY_LABELS[r.rarity] || r.rarity}</span></td>
      <td class="text-end">${fmtPct(r.pullRate)}</td>
      <td class="text-end">${r.tracked}</td>
      <td class="text-end">${r.avgPrice > 0 ? fmt$(r.avgPrice) : '—'}</td>
      <td class="text-end ${r.evContrib > 0 ? 'text-success' : 'text-muted'}">${fmt$(r.evContrib)}</td>
    </tr>
  `).join('');

  document.getElementById('evBreakdownFoot').innerHTML = `
    <tr>
      <td colspan="4" class="text-end">Total Pack EV</td>
      <td class="text-end text-success">${fmt$(totalEV)}</td>
    </tr>
  `;
}

// ── Simulator ──────────────────────────────────────────────────────────────
function simulatePack() {
  const roll = Math.random() * 1; // [0, 1)
  let cumulative = 0;

  for (const rr of activePullRates) {
    cumulative += rr.pull_rate_per_pack;
    if (roll < cumulative) {
      const pool = activeCardPool.get(rr.rarity) || [];
      if (pool.length === 0) return { rarity: rr.rarity, card: null, value: 0 };
      const card = pool[Math.floor(Math.random() * pool.length)];
      return { rarity: rr.rarity, card, value: card.price };
    }
  }

  return { rarity: null, card: null, value: 0 }; // no notable hit
}

function openOnePack() {
  const result = simulatePack();
  const el = document.getElementById('singlePackResult');
  const content = document.getElementById('singlePackContent');

  if (result.card) {
    const badge = RARITY_BADGE[result.rarity] || 'secondary';
    const label = RARITY_LABELS[result.rarity] || result.rarity;
    content.innerHTML = `
      <div class="d-flex align-items-center gap-3">
        <span class="badge bg-${badge} fs-6">${label}</span>
        <span class="fw-semibold">${result.card.name}</span>
        <span class="text-muted small">${result.card.card_number}</span>
        <span class="ms-auto fw-bold text-success fs-5">${fmt$(result.value)}</span>
      </div>
    `;
  } else {
    content.innerHTML = `<span class="text-muted"><i class="bi bi-x-circle me-2"></i>No notable pull</span>`;
  }

  el.classList.remove('d-none');
  document.getElementById('multiPackResult').classList.add('d-none');
  document.getElementById('btnReset').classList.remove('d-none');

  // Re-attach listener
  const btn = document.getElementById('btn1Pack');
  btn.onclick = openOnePack;
}

function openMultiPack() {
  const n = parseInt(document.getElementById('multiPackCount').value, 10);
  if (!n || n < 2 || n > 10000) return;

  const results = Array.from({ length: n }, () => simulatePack());
  const hits = results.filter(r => r.card !== null);
  const totalValue = results.reduce((s, r) => s + r.value, 0);
  const bestHit = hits.reduce((best, r) => (r.value > (best?.value ?? 0) ? r : best), null);

  // Rarity hit counts
  const rarityCounts = new Map();
  for (const r of hits) {
    rarityCounts.set(r.rarity, (rarityCounts.get(r.rarity) || 0) + 1);
  }

  document.getElementById('multiPackTitle').textContent = `${n.toLocaleString()} Packs Opened`;
  document.getElementById('mpTotalValue').textContent = fmt$(totalValue);
  document.getElementById('mpAvgPack').textContent = fmt$(totalValue / n);
  document.getElementById('mpHitRate').textContent = `${fmtPct(hits.length / n)} (${hits.length}/${n})`;
  document.getElementById('mpBestPull').textContent = bestHit ? fmt$(bestHit.value) : '—';

  // Rarity hit badges
  const rarityHitsEl = document.getElementById('mpRarityHits');
  rarityHitsEl.innerHTML = [...rarityCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([rarity, count]) => {
      const badge = RARITY_BADGE[rarity] || 'secondary';
      const label = RARITY_LABELS[rarity] || rarity;
      return `<span class="badge bg-${badge}">${label}: ${count}</span>`;
    }).join('');

  // Card list (show individual hits if n ≤ 50, otherwise top 10)
  const cardListEl = document.getElementById('mpCardList');
  if (hits.length === 0) {
    cardListEl.innerHTML = '<p class="text-muted small">No notable pulls.</p>';
  } else if (n <= 50) {
    cardListEl.innerHTML = `
      <div class="fw-semibold small mb-1">All Hits</div>
      <ul class="list-unstyled small mb-0">
        ${hits.sort((a, b) => b.value - a.value).map(r => `
          <li class="d-flex gap-2 py-1 border-bottom">
            <span class="badge bg-${RARITY_BADGE[r.rarity] || 'secondary'}">${RARITY_LABELS[r.rarity] || r.rarity}</span>
            <span>${r.card.name}</span>
            <span class="text-muted">${r.card.card_number}</span>
            <span class="ms-auto text-success fw-semibold">${fmt$(r.value)}</span>
          </li>
        `).join('')}
      </ul>
    `;
  } else {
    const top10 = hits.sort((a, b) => b.value - a.value).slice(0, 10);
    cardListEl.innerHTML = `
      <div class="fw-semibold small mb-1">Top 10 Pulls</div>
      <ul class="list-unstyled small mb-0">
        ${top10.map(r => `
          <li class="d-flex gap-2 py-1 border-bottom">
            <span class="badge bg-${RARITY_BADGE[r.rarity] || 'secondary'}">${RARITY_LABELS[r.rarity] || r.rarity}</span>
            <span>${r.card.name}</span>
            <span class="text-muted">${r.card.card_number}</span>
            <span class="ms-auto text-success fw-semibold">${fmt$(r.value)}</span>
          </li>
        `).join('')}
      </ul>
    `;
  }

  document.getElementById('singlePackResult').classList.add('d-none');
  document.getElementById('multiPackResult').classList.remove('d-none');
  document.getElementById('btnReset').classList.remove('d-none');

  // Re-attach listeners
  document.getElementById('btn1Pack').onclick = openOnePack;
  document.getElementById('btnMultiPack').onclick = openMultiPack;
  document.getElementById('btnReset').onclick = resetSimulator;
}

function resetSimulator() {
  document.getElementById('singlePackResult').classList.add('d-none');
  document.getElementById('multiPackResult').classList.add('d-none');
  document.getElementById('btnReset').classList.add('d-none');
}

// ── Helpers ────────────────────────────────────────────────────────────────
const fmt$ = v => v != null ? `$${v.toFixed(2)}` : '—';
const fmtPct = v => v != null ? `${(v * 100).toFixed(1)}%` : '—';
