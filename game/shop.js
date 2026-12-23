// Boutique (costumes, ameliorations, toiles) + entree dans le menu + essai de costume.
import { sv, el, on, emit } from './util.js';
import { state, commit } from './save.js';
import * as Cb from './combat.js';
import * as Suit from './suit.js';
import * as Ms from './missions.js';
import { sfx } from './sfx.js';

let overlay, body, coinsEl, tab = 'suits', trial = null, trialBar;

// ---------- apercu dessine (illustration du costume) ----------
function drawSuit(cv, id) {
  const S = Suit.SUITS[id], pal = S.pal || { head: '#8b6a58', torso: '#4f5870', arms: '#4f5870', hands: '#e0b48a', legs: '#2d3446', feet: '#1a1a20', web: '#000', lens: '#fff', emblem: '#000', webAmt: 0, glow: 0 };
  const dpr = 2, W = 120, H = 170; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#2a2358'); bg.addColorStop(1, '#0d0b1f'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  if (pal.glow > 0.5) { const r = g.createRadialGradient(60, 80, 10, 60, 80, 80); r.addColorStop(0, pal.web + '55'); r.addColorStop(1, 'transparent'); g.fillStyle = r; g.fillRect(0, 0, W, H); }
  const rr = (x, y, w, h, r, c) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = c; g.fill(); };
  const body = new Path2D();
  const parts = [
    [44, 80, 14, 54, 6, pal.legs], [62, 80, 14, 54, 6, pal.legs],           // jambes
    [43, 128, 16, 9, 4, pal.feet], [61, 128, 16, 9, 4, pal.feet],
    [41, 42, 38, 44, 10, pal.torso],                                         // torse
    [27, 44, 12, 42, 6, pal.arms], [81, 44, 12, 42, 6, pal.arms],           // bras
    [26, 84, 13, 11, 5, pal.hands], [81, 84, 13, 11, 5, pal.hands],
  ];
  for (const p of parts) { rr(p[0], p[1], p[2], p[3], p[4], p[5]); body.roundRect(p[0], p[1], p[2], p[3], p[4]); }
  g.beginPath(); g.ellipse(60, 28, 14, 17, 0, 0, 7); g.fillStyle = pal.head; g.fill(); body.ellipse(60, 28, 14, 17, 0, 0, 7);
  // toile
  g.save(); g.clip(body); g.strokeStyle = pal.web; g.globalAlpha = 0.25 + 0.6 * pal.webAmt; g.lineWidth = 0.9;
  for (const [cx, cy, n, R] of [[60, 60, 9, 60], [60, 24, 8, 30], [33, 64, 6, 30], [87, 64, 6, 30], [52, 108, 6, 40], [68, 108, 6, 40]]) {
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.stroke(); }
    for (let k = 1; k <= 4; k++) { g.beginPath(); g.arc(cx, cy, R * k / 4.4, 0, Math.PI * 2); g.stroke(); }
  }
  g.restore();
  // lentilles
  if (S.pal) { g.fillStyle = pal.lens; g.strokeStyle = '#06060a'; g.lineWidth = 1.4; for (const s of [-1, 1]) { g.save(); g.translate(60 + s * 6.5, 25); g.rotate(-s * 0.45); g.beginPath(); g.ellipse(0, 0, 6.2, 3.1, 0, 0, 7); g.fill(); g.stroke(); g.restore(); } }
  else { g.fillStyle = '#e0b48a'; g.beginPath(); g.ellipse(60, 30, 9, 11, 0, 0, 7); g.fill(); g.fillStyle = '#2a1a14'; g.beginPath(); g.ellipse(60, 20, 15, 9, 0, 0, 7); g.fill(); }
  // embleme
  if (S.pal) { g.strokeStyle = pal.emblem; g.fillStyle = pal.emblem; g.lineWidth = 1.2; g.beginPath(); g.ellipse(60, 58, 3.4, 7, 0, 0, 7); g.fill(); g.beginPath(); g.arc(60, 49, 2.3, 0, 7); g.fill();
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { const y = 53 + i * 3.6; g.beginPath(); g.moveTo(60 + s * 2, y); g.lineTo(60 + s * 12, y + (i - 1.5) * 3.6); g.stroke(); } }
  return cv;
}

// ---------- boutique ----------
const money = n => n.toLocaleString('fr-FR') + ' ◎';
function refreshCoins() { if (coinsEl) coinsEl.textContent = money(state().coins); const h = document.getElementById('sv-hub-coins'); if (h) h.textContent = money(state().coins); }

function suitsTab() {
  const s = state(), grid = el('div', { class: 'grid' });
  for (const id of Suit.SUIT_ORDER) {
    const S = Suit.SUITS[id], owned = s.suits.includes(id), eq = s.suit === id, tr = trial === id;
    const cv = drawSuit(el('canvas'), id);
    const b1 = el('button', { class: 'alt', text: 'Essayer', onclick: () => tryOn(id) });
    let b2;
    if (eq) b2 = el('button', { class: 'ok', text: 'Équipé ✓', disabled: '' });
    else if (owned) b2 = el('button', { text: 'Équiper', onclick: () => { s.suit = id; trial = null; commit(true); Suit.apply(id); window.dispatchEvent(new CustomEvent('hub-suit')); sfx('ui'); render(); } });
    else b2 = el('button', { class: 'buy' + (s.coins >= S.price ? '' : ' poor'), text: 'Acheter ' + money(S.price), onclick: () => buySuit(id) });
    grid.append(el('div', { class: 'item' + (eq ? ' on' : '') + (tr ? ' trial' : '') }, cv, el('b', { text: S.name }), el('p', { text: S.desc }), id === 'none' ? null : b1, b2));
  }
  return grid;
}
function upgradesTab() {
  const s = state(), grid = el('div', { class: 'list' });
  for (const k in Cb.UPGRADES) {
    const U = Cb.UPGRADES[k], lv = s.up[k], max = lv >= U.max, cost = U.costs[lv];
    const pips = el('div', { class: 'pips' }); for (let i = 0; i < U.max; i++) pips.append(el('i', { class: i < lv ? 'on' : '' }));
    const btn = max ? el('button', { class: 'ok', text: 'Niveau max', disabled: '' }) : el('button', { class: 'buy' + (s.coins >= cost ? '' : ' poor'), text: 'Améliorer ' + money(cost), onclick: () => buyUp(k) });
    const now = k !== 'range' ? null : el('p', { class: 'st', text: max ? `Portée actuelle : ${Cb.reachAt(lv)} m (maximum)` : `Portée actuelle : ${Cb.reachAt(lv)} m → niveau suivant : ${Cb.reachAt(lv + 1)} m` });
    grid.append(el('div', { class: 'row' }, el('span', { class: 'ic', text: U.icon }), el('div', { class: 'tx' }, el('b', { text: U.name + ' — niveau ' + lv + '/' + U.max }), el('p', { text: U.per }), now, pips), btn));
  }
  return grid;
}
function websTab() {
  const s = state(), grid = el('div', { class: 'list' });
  for (const id of Cb.WEB_ORDER) {
    const W = Cb.WEBS[id], owned = s.webs.includes(id), price = Cb.WEB_PRICES[id] || 0;
    const btn = owned ? el('button', { class: 'ok', text: s.web === id ? 'Active ✓' : 'Utiliser', onclick: s.web === id ? null : () => { Cb.setWeb(id); render(); } }) : el('button', { class: 'buy' + (s.coins >= price ? '' : ' poor'), text: 'Débloquer ' + money(price), onclick: () => buyWeb(id) });
    grid.append(el('div', { class: 'row' }, el('span', { class: 'dot', style: `background:${W.css};box-shadow:0 0 10px ${W.css}` }),
      el('div', { class: 'tx' }, el('b', { text: W.name + (owned ? '' : ' 🔒') }), el('p', { text: W.desc }), el('p', { class: 'st', text: `Énergie ${W.cost} · Dégâts ${W.dmg} · Touche ${W.key}` })), btn));
  }
  return grid;
}
function render() {
  refreshCoins(); body.innerHTML = '';
  overlay.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  body.append(tab === 'suits' ? suitsTab() : tab === 'up' ? upgradesTab() : websTab());
}
function buySuit(id) {
  const s = state(), S = Suit.SUITS[id];
  if (s.coins < S.price) { sfx('fail'); emit('toast', { text: 'Pas assez de crédits', kind: 'warn' }); return; }
  s.coins -= S.price; s.suits.push(id); s.suit = id; trial = null; commit(true); Suit.apply(id); window.dispatchEvent(new CustomEvent('hub-suit')); sfx('win');
  emit('toast', { text: `Costume ${S.name} acheté !`, kind: 'info' }); hideTrial(); render();
}
function buyUp(k) {
  const s = state(), U = Cb.UPGRADES[k], lv = s.up[k], cost = U.costs[lv];
  if (lv >= U.max) return;
  if (s.coins < cost) { sfx('fail'); emit('toast', { text: 'Pas assez de crédits', kind: 'warn' }); return; }
  s.coins -= cost; s.up[k]++; commit(true); sfx('win'); if (k === 'health') Cb.heal(20); Cb.refreshMax(); render();
}
function buyWeb(id) {
  const s = state(), price = Cb.WEB_PRICES[id];
  if (s.coins < price) { sfx('fail'); emit('toast', { text: 'Pas assez de crédits', kind: 'warn' }); return; }
  s.coins -= price; s.webs.push(id); s.web = id; commit(true); sfx('win'); emit('web-changed', { id }); render();
}

// ---------- essai ----------
function tryOn(id) {
  trial = id; Suit.apply(id); closeShop(true);
  showTrial(id);
}
function showTrial(id) {
  const S = Suit.SUITS[id], s = state(), owned = s.suits.includes(id);
  hideTrial();
  trialBar = el('div', { id: 'sv-trial' }, el('span', { text: 'Essai : ' + S.name }),
    owned ? null : el('button', { class: 'buy', text: 'Acheter ' + money(S.price), onclick: () => buySuit(id) }),
    el('button', { class: 'alt', text: 'Fin de l\'essai', onclick: endTrial }));
  document.body.append(trialBar);
}
function hideTrial() { trialBar?.remove(); trialBar = null; }
function endTrial() { trial = null; Suit.apply(state().suit); hideTrial(); }

// ---------- ouverture ----------
export function openShop() { overlay.classList.add('on'); render(); }
export function closeShop(silent) { overlay.classList.remove('on'); if (silent) { const hub = document.getElementById('hub'); if (hub && !hub.hidden) document.getElementById('hub-play')?.click(); } }

export function init() {
  coinsEl = el('b', { class: 'coins' });
  body = el('div', { class: 'body' });
  overlay = el('div', { id: 'sv-shop' }, el('div', { class: 'panel' },
    el('header', {}, el('h2', { text: 'BOUTIQUE' }), coinsEl, el('button', { class: 'x', text: '✕', onclick: () => closeShop() })),
    el('div', { class: 'tabs' }, ...[['suits', 'Costumes'], ['up', 'Améliorations'], ['webs', 'Toiles']].map(([t, l]) => el('button', { 'data-t': t, text: l, onclick: () => { tab = t; sfx('ui'); render(); } }))),
    body));
  overlay.addEventListener('click', e => { if (e.target === overlay) closeShop(); });
  document.body.append(overlay);
  addEventListener('keydown', e => { if (e.key === 'Escape' && overlay.classList.contains('on')) { e.stopPropagation(); closeShop(); } }, true);
  // entree dans le menu
  const card = document.querySelector('#hub .card'), after = document.querySelector('#hub .skins')?.closest('section');
  if (card && after) {
    const sec = el('section', { id: 'sv-hub-sec' }, el('h2', { text: 'Boutique & missions' }),
      el('div', { class: 'svh-row' }, el('span', { text: 'Crédits' }), el('b', { id: 'sv-hub-coins', text: '0 ◎' })),
      el('button', { class: 'alt', style: 'width:100%;margin:6px 0', text: '🛒 Costumes, améliorations, toiles', onclick: () => openShop() }),
      el('label', { class: 'svh-chk' }, el('input', { type: 'checkbox', id: 'sv-hub-missions' }), el('span', { text: 'Missions actives' })),
      el('p', { class: 'state', id: 'sv-hub-info' }));
    after.after(sec);
    const chk = sec.querySelector('#sv-hub-missions'); chk.checked = state().missionsOn;
    chk.addEventListener('change', () => { state().missionsOn = chk.checked; commit(true); if (!chk.checked) Ms.resetAll(); });
    paintHubInfo();
    setInterval(paintHubInfo, 1500);
  }
}
function paintHubInfo() {
  const s = state(), i = document.getElementById('sv-hub-info'), c = document.getElementById('sv-hub-coins');
  if (c) c.textContent = money(s.coins);
  if (i) i.textContent = `Missions réussies : ${s.total} · K.O. : ${s.kos}` + (s.best.race ? ` · Record course : ${s.best.race.toFixed(1)} s` : '');
}
export const trialId = () => trial;
