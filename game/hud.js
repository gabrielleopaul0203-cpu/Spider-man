// Interface : vie/energie, objectif de mission, offre, balises directionnelles, toile active, boutons tactiles,
// retour visuel des degats, defaite, resultats, messages.
import { sv, el, on, clamp, toScreen } from './util.js';
import * as Cb from './combat.js';
import { state, flags } from './save.js';
import { sfx } from './sfx.js';

let root, ui = {}, pins = [], toastT = 0, lastCoins = -1, cache = {};
const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;

export function init(handlers) {
  root = el('div', { id: 'sv-hud' });
  ui.hpFill = el('i'); ui.hpTxt = el('span'); ui.enFill = el('i');
  ui.bars = el('div', { class: 'sv-bars' },
    el('div', { class: 'sv-hp' }, ui.hpFill, ui.hpTxt), el('div', { class: 'sv-en' }, ui.enFill));
  // carte de mission / offre
  ui.mIcon = el('b', { class: 'ic' }); ui.mTitle = el('b', { class: 'ttl' }); ui.mStars = el('span', { class: 'stars' });
  ui.mLine = el('div', { class: 'line' }); ui.mCount = el('span', { class: 'cnt' }); ui.mProg = el('i'); ui.mTime = el('span', { class: 'time' });
  ui.mReward = el('span', { class: 'rew' }); ui.mBrief = el('div', { class: 'brief' });
  ui.skip = el('button', { class: 'skip', type: 'button', text: 'Autre mission' });
  ui.skip.addEventListener('click', e => { e.stopPropagation(); handlers.skip(); });
  ui.mission = el('div', { class: 'sv-mission' },
    el('div', { class: 'head' }, ui.mIcon, ui.mTitle, ui.mStars, ui.mTime), ui.mLine, ui.mBrief,
    el('div', { class: 'prog' }, ui.mProg), el('div', { class: 'foot' }, ui.mCount, ui.mReward, ui.skip));
  ui.top = el('div', { class: 'sv-top' }, ui.bars, ui.mission);
  ui.coins = el('div', { class: 'sv-coins' }, el('b', { text: '◎' }), ui.coinN = el('span', { text: '0' }));
  // toile active
  ui.webDot = el('i'); ui.webName = el('b'); ui.webCost = el('em');
  ui.web = el('button', { class: 'sv-webchip', type: 'button', title: 'Changer de toile (1-4 / B)' }, ui.webDot, el('div', {}, ui.webName, ui.webCost),
    el('kbd', { text: touch ? '⟳' : '1-4' }));
  ui.web.addEventListener('click', e => { e.stopPropagation(); Cb.cycleWeb(1); });
  ui.hint = el('div', { class: 'sv-hint', html: '' }); ui.hint.innerHTML = '<kbd>Clic G</kbd> toile gauche · <kbd>Clic D</kbd> toile droite · <kbd>E</kbd> frapper (maintenu = enchaînement) · <kbd>G</kbd> tirer · <kbd>Espace</kbd> sauter · <kbd>K</kbd> autre mission';
  // tactile
  ui.touch = el('div', { class: 'sv-touch' });
  const btn = (cls, label, sub, down, up) => {
    const b = el('button', { class: 'tb ' + cls, type: 'button' }, el('b', { text: label }), el('small', { text: sub }));
    const d = e => { e.preventDefault(); b.classList.add('down'); down(); }, u = e => { e.preventDefault(); b.classList.remove('down'); up?.(); };
    b.addEventListener('pointerdown', d); b.addEventListener('pointerup', u); b.addEventListener('pointercancel', u); b.addEventListener('pointerleave', u);
    b.addEventListener('contextmenu', e => e.preventDefault());
    return b;
  };
  ui.tPunch = btn('punch', '👊', 'FRAPPE', () => { Cb.hold('x', true); Cb.punch(); }, () => Cb.hold('x', false));
  ui.tShoot = btn('shoot', '🕸', 'TIR', () => { Cb.hold('g', true); Cb.shootWeb(); }, () => Cb.hold('g', false));
  ui.tType = btn('type', '⟳', 'TYPE', () => Cb.cycleWeb(1));
  ui.touch.append(ui.tPunch, ui.tShoot, ui.tType);
  ui.vig = el('div', { id: 'sv-vig' });
  ui.def = el('div', { id: 'sv-defeat' }, el('b', { text: 'K.O.' }), el('span', { text: 'Tu reviens dans un instant…' }));
  ui.toasts = el('div', { class: 'sv-toasts' });
  ui.result = el('div', { id: 'sv-result' });
  ui.pins = [0, 1, 2].map(() => { const p = el('div', { class: 'sv-pin' }, el('i'), el('b'), el('span')); root.append(p); return p; });
  root.append(ui.top, ui.coins, ui.web, ui.touch, ui.vig, ui.def, ui.toasts, ui.result);
  if (!touch) root.append(ui.hint);
  root.classList.toggle('touch', touch);
  document.body.append(root);

  on('toast', e => toast(e.detail.text, e.detail.kind));
  on('player-hurt', e => { ui.vig.classList.remove('hit'); void ui.vig.offsetWidth; ui.vig.classList.add('hit'); ui.vig.style.setProperty('--k', clamp(e.detail.amount / 25, 0.35, 1)); });
  on('player-defeated', () => root.classList.add('defeated'));
  on('player-respawn', () => root.classList.remove('defeated'));
  on('web-changed', () => paintWeb());
  on('mission-end', e => showResult(e.detail));
  paintWeb();
  setTimeout(() => ui.hint.classList.add('fade'), 28000);
}

export function toast(text, kind = 'info') {
  const t = el('div', { class: 'sv-toast ' + kind, text }); ui.toasts.append(t);
  while (ui.toasts.children.length > 3) ui.toasts.firstChild.remove();
  setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3100);
}
function paintWeb() {
  const W = Cb.WEBS[state().web] || Cb.WEBS.normal;
  ui.webDot.style.background = W.css; ui.webDot.style.boxShadow = `0 0 10px ${W.css}`;
  ui.webName.textContent = W.short; ui.webCost.textContent = W.cost + ' ⚡';
  ui.tType.style.setProperty('--c', W.css); ui.tShoot.style.setProperty('--c', W.css);
  ui.tType.firstChild.textContent = '⟳'; ui.tType.lastChild.textContent = W.short;
}
function showResult(r) {
  ui.result.innerHTML = '';
  const card = el('div', { class: 'card ' + (r.ok ? 'win' : 'lose') },
    el('h2', { text: r.title }), el('p', { class: 'sub', text: r.sub + (r.why ? ' — ' + r.why : '') }),
    r.ok ? el('div', { class: 'rw' }, el('b', { text: '+' + (r.coins + r.bonus) + ' ◎' }), r.bonus ? el('small', { text: `dont bonus ${r.bonus}` }) : null) : null,
    ...r.lines.map(l => el('p', { class: 'ln', text: l })),
    r.next ? el('p', { class: 'nx', text: 'Prochaine mission : ' + r.next.def.icon + ' ' + r.next.def.name + ' (niveau ' + r.next.tier + ')' }) : null);
  ui.result.append(card); ui.result.classList.add('on');
  clearTimeout(showResult.t); showResult.t = setTimeout(() => ui.result.classList.remove('on'), 6200);
}
const fmt = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const stars = n => '★'.repeat(Math.min(5, Math.ceil(n / 1.6))) + '☆'.repeat(5 - Math.min(5, Math.ceil(n / 1.6)));
const set = (k, node, prop, v) => { if (cache[k] !== v) { cache[k] = v; node[prop] = v; } };

export function update(dt, info, playing) {
  root.classList.toggle('on', playing);
  if (!playing) { for (const p of ui.pins) p.style.display = 'none'; return; }
  const st = Cb.stats(), S = state(), P = Cb.P;
  const hp = clamp(P.hp / st.maxHp, 0, 1), en = clamp(P.en / st.maxEn, 0, 1);
  ui.hpFill.style.width = hp * 100 + '%'; ui.enFill.style.width = en * 100 + '%';
  ui.bars.classList.toggle('low', hp < 0.3);
  set('hp', ui.hpTxt, 'textContent', Math.ceil(P.hp) + ' / ' + st.maxHp);
  if (S.coins !== lastCoins) { lastCoins = S.coins; ui.coinN.textContent = S.coins; ui.coins.classList.remove('pop'); void ui.coins.offsetWidth; ui.coins.classList.add('pop'); }
  const W = Cb.WEBS[S.web] || Cb.WEBS.normal; ui.web.classList.toggle('poor', P.en < W.cost);
  // carte de mission
  const m = info, card = ui.mission;
  card.style.display = m && (S.missionsOn || flags.story) ? 'block' : 'none';
  if (m) {
    card.classList.toggle('offer', m.kind === 'offer'); card.style.setProperty('--c', m.css);
    set('ic', ui.mIcon, 'textContent', m.icon); set('tt', ui.mTitle, 'textContent', m.title); set('st', ui.mStars, 'textContent', m.story ? '' : stars(m.tier));
    set('rw', ui.mReward, 'textContent', m.reward ? '+' + m.reward + ' ◎' : '');
    if (m.kind === 'offer') {
      set('ln', ui.mLine, 'textContent', 'Va au marqueur · ' + Math.round(m.dist) + ' m'); set('br', ui.mBrief, 'textContent', m.brief);
      ui.mProg.parentNode.style.display = 'none'; ui.mTime.textContent = ''; ui.mCount.textContent = ''; ui.skip.style.display = '';
    } else {
      set('ln', ui.mLine, 'textContent', m.line); ui.mBrief.textContent = ''; cache.br = '';
      ui.mProg.parentNode.style.display = ''; ui.mProg.style.width = clamp(m.prog || 0, 0, 1) * 100 + '%';
      set('cn', ui.mCount, 'textContent', m.count || ''); ui.skip.style.display = 'none';
      if (m.time !== null && m.time !== undefined) { ui.mTime.textContent = fmt(m.time); ui.mTime.classList.toggle('warn', m.time < 15); } else ui.mTime.textContent = '';
    }
  }
  // balises directionnelles
  const p = sv().ctl.position, s = {};
  const list = m ? m.pins : [];
  for (let i = 0; i < ui.pins.length; i++) {
    const node = ui.pins[i], q = list[i];
    if (!q) { node.style.display = 'none'; continue; }
    const v = new (sv().T.V3)(q.x, q.y, q.z); toScreen(v, s);
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    const W2 = innerWidth, H2 = innerHeight, mx = 34, myTop = 96, myBot = touch ? 190 : 70;
    let x = s.x, y = s.y, off = !s.front || x < mx || x > W2 - mx || y < myTop || y > H2 - myBot;
    if (!s.front) { x = W2 - x; y = H2 - y; }
    let ang = 0;
    if (off) {
      const cx = W2 / 2, cy = H2 / 2, dx = x - cx, dy = y - cy;
      const kx = (W2 / 2 - mx) / Math.abs(dx || 1e-3), ky = (dy > 0 ? (H2 / 2 - myBot) : (H2 / 2 - myTop)) / Math.abs(dy || 1e-3), kk = Math.min(kx, ky);
      x = cx + dx * kk; y = cy + dy * kk; ang = Math.atan2(dy, dx) * 180 / Math.PI;
    }
    node.style.display = 'flex'; node.classList.toggle('off', off);
    node.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
    node.style.setProperty('--c', q.css || '#fff');
    node.children[0].style.transform = off ? `rotate(${ang}deg)` : 'none';
    node.children[1].textContent = q.icon || '•';
    node.children[2].textContent = q.dist ? Math.round(d) + ' m' : '';
  }
}
export const dispose = () => root?.remove();
