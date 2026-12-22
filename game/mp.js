// Joueurs du salon : positions (envoi / réception), fantômes 3D avec nom, repères d'écran (direction + distance),
// repères sur la minicarte, liste des joueurs et « rejoindre » (téléportation près d'un joueur).
//
// Flux : le menu (hub.js) possède Firebase. Il me donne la liste des joueurs par l'évènement « hub-room »
// (avec leurs dernières positions) et j'envoie la mienne par « hub-pos ». Rien d'autre ne passe par ici.
import { sv, el, clamp, TAU, angDiff, toScreen, emit, topAt } from './util.js';
import { SUITS } from './suit.js';

const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const COLORS = ['#3dfcff', '#ff4df0', '#ffd34a', '#7dff6a', '#ff8a4a', '#a58bff'];
const CIV = {   // tenue d'origine : on reprend les couleurs des deux personnages du jeu
  rook: { skin: '#8d5a3c', hair: '#2a1b16', top: '#d23a4a', legs: '#273357', acc: '#ffd24a' },
  kai: { skin: '#c58c6a', hair: '#33261f', top: '#d6447f', legs: '#2b2f3a', acc: '#9fb2ff' },
};
const SKIN_NAME = { rook: 'Rook', kai: 'Kai' };
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;

let enabled = true;                // faux en mode histoire (solo)
let room = null;                   // { code, uid }
const peers = new Map();           // uid -> joueur distant
let colorIdx = 0, ui = null, last = 0, sendAt = 0, layoutAt = 0, joinIdx = 0, announced = false;
let G = null;                      // géométries partagées des fantômes
let markWarned = false;

/* ---------------------------------------------------------------- données --------------------------------- */
const labelOf = q => (SKIN_NAME[q.skin] || 'Joueur') + (q.suit && q.suit !== 'none' && SUITS[q.suit] ? ' · ' + SUITS[q.suit].name : '');
const bootReady = () => { const s = sv(); return !!(s && s.ctl && s.scene && s.camera && s.T); };

/** Position courante du joueur local (utilisée par le menu pour le battement de cœur du salon). */
function snapshot() {
  if (!bootReady()) return {};
  const s = sv(), p = s.ctl.position, v = s.ctl.velocity, act = s.eng && s.eng.act;
  const mode = (act && act.mode) || 'air', a = mode === 'swing' && act.anchor ? act.anchor : null;
  return { px: r1(p.x), py: r1(p.y), pz: r1(p.z), vx: r1(v.x), vy: r1(v.y), vz: r1(v.z), yaw: r2(s.ctl.yaw), mode, wa: a ? [r1(a.x), r1(a.y), r1(a.z)] : null };
}

function newPeer(uid) {
  return {
    uid, name: 'Joueur', skin: 'rook', suit: 'none', present: false, was: null, color: COLORS[colorIdx++ % COLORS.length],
    has: false, pt: 0, recv: 0, sx: 0, sy: 0, sz: 0, vx: 0, vy: 0, vz: 0, yaw: 0, mode: 'air', wa: null,
    pos: null, fyaw: 0, phase: 0, time: 0, a: null, ghost: null, pin: null, dirty: true, dist: 0,
  };
}

function onRoom(d) {
  if (!d) return;
  const was = room;
  room = d.code ? { code: d.code, uid: d.uid } : null;
  if (!room) { for (const q of peers.values()) dispose(q); peers.clear(); announced = false; repaint(); return; }
  if (!was || was.code !== room.code) { for (const q of peers.values()) dispose(q); peers.clear(); announced = false; joinIdx = 0; }
  const now = performance.now(), ids = new Set(), joined = [], left = [];
  for (const p of d.players || []) {
    if (p.uid === d.uid) continue;
    ids.add(p.uid);
    let q = peers.get(p.uid);
    if (!q) { q = newPeer(p.uid); peers.set(p.uid, q); }
    q.name = String(p.name || 'Joueur').slice(0, 24);
    if (q.skin !== p.skin || q.suit !== p.suit) { q.skin = p.skin; q.suit = p.suit; q.dirty = true; }
    const pres = !!p.present;
    if (announced && !q.was && pres) joined.push(q.name);
    if (announced && q.was === true && !pres) left.push(q.name);
    q.was = pres; q.present = pres;
    if (typeof p.px === 'number' && p.pt && p.pt !== q.pt) {          // nouvel échantillon de position
      q.pt = p.pt; q.recv = now;
      q.sx = p.px; q.sy = p.py; q.sz = p.pz; q.vx = p.vx || 0; q.vy = p.vy || 0; q.vz = p.vz || 0;
      q.yaw = p.yaw || 0; q.mode = p.mode || 'air'; q.wa = Array.isArray(p.wa) && p.wa.length === 3 ? p.wa : null;
      q.has = true;
    }
  }
  for (const [uid, q] of peers) if (!ids.has(uid)) {
    if (announced && q.present) left.push(q.name);
    dispose(q); peers.delete(uid);
  }
  if (!announced) {
    announced = true;
    const here = [...peers.values()].filter(q => q.present).map(q => q.name);
    if (enabled) emit('toast', { text: here.length ? 'Salon ' + room.code + ' : ' + here.join(', ') : 'Salon ' + room.code + ' : tu es seul pour l\'instant', kind: 'info' });
  } else if (enabled) {
    for (const n of joined) emit('toast', { text: '👋 ' + n + ' a rejoint le salon', kind: 'good' });
    for (const n of left) emit('toast', { text: n + ' a quitté le salon', kind: 'info' });
  }
  repaint();
}
addEventListener('hub-room', e => onRoom(e.detail));
addEventListener('hub-goto', e => goTo(e.detail && e.detail.uid));
if (window.__hubRoom) onRoom(window.__hubRoom);

const here = () => [...peers.values()].filter(q => q.present && q.has);
function distTo(uid) {
  const q = peers.get(uid), s = sv();
  if (!q || !q.has || !q.pos || !s || !s.ctl) return null;
  const p = s.ctl.position;
  return Math.hypot(q.pos.x - p.x, q.pos.y - p.y, q.pos.z - p.z);
}

/* ------------------------------------------------------------- fantômes 3D ------------------------------- */
function geoms(T) {
  if (G) return G;
  G = {
    torso: new T.Capsule(0.15, 0.3, 4, 10), head: new T.Sphere(0.115, 14, 10), arm: new T.Capsule(0.05, 0.44, 3, 8), hand: new T.Sphere(0.062, 8, 6),
    thigh: new T.Capsule(0.082, 0.33, 3, 8), shin: new T.Capsule(0.066, 0.33, 3, 8), foot: new T.Box(0.11, 0.07, 0.25),
    lens: new T.Sphere(0.04, 8, 6), hair: new T.Sphere(0.125, 10, 7), emblem: new T.Box(0.1, 0.13, 0.012),
    pillar: new T.Cyl(0.3, 0.3, 1, 10, 1, true), strand: new T.Cyl(0.02, 0.02, 1, 5, 1),
  };
  return G;
}

function palette(q) {
  const civ = CIV[q.skin] || CIV.rook, def = SUITS[q.suit];
  if (def && def.pal) {
    const p = def.pal;
    return { suit: true, head: p.head, torso: p.torso, arms: p.arms, hands: p.hands, legs: p.legs, feet: p.feet, lens: p.lens, emblem: p.emblem, glow: p.glow || 0, web: p.web };
  }
  return { suit: false, head: civ.skin, torso: civ.top, arms: civ.top, hands: civ.skin, legs: civ.legs, feet: civ.acc, lens: civ.acc, emblem: civ.acc, glow: 0, hair: civ.hair };
}

function buildGhost(q) {
  const s = sv(), T = s.T, g = geoms(T), pal = palette(q), mats = [];
  const mat = (c, e = 0) => { const m = new T.Std({ color: c, roughness: 0.55, metalness: 0.12, emissive: c, emissiveIntensity: e }); mats.push(m); return m; };
  const mesh = (geo, m, x = 0, y = 0, z = 0, parent) => { const o = new T.Mesh(geo, m); o.position.set(x, y, z); parent && parent.add(o); return o; };
  const glow = pal.glow * 0.2, gc = pal.suit ? pal.web : null;   // le halo reprend la couleur des toiles du costume
  const mg = c => { const m = mat(c, glow); if (gc && glow) m.emissive.set(gc); return m; };
  const mHead = mg(pal.head), mTorso = mg(pal.torso), mArms = mg(pal.arms), mHands = mg(pal.hands), mLegs = mg(pal.legs), mFeet = mg(pal.feet);
  const mLens = new T.Basic({ color: pal.lens }); mats.push(mLens);
  const mEmb = new T.Basic({ color: pal.emblem }); mats.push(mEmb);
  const root = new T.Group(), body = new T.Group();
  body.position.y = 0.85; root.add(body);
  const torso = mesh(g.torso, mTorso, 0, 0.3, 0, body); torso.scale.set(1.15, 1, 0.68);
  if (pal.suit) mesh(g.emblem, mEmb, 0, 0.36, 0.105, body);
  const head = mesh(g.head, mHead, 0, 0.75, 0.01, body);
  if (pal.suit) { for (const sx of [-1, 1]) { const l = mesh(g.lens, mLens, sx * 0.05, 0.02, 0.092, head); l.scale.set(1.25, 0.75, 0.35); l.rotation.z = -sx * 0.32; } }
  else { const h = mesh(g.hair, mat(pal.hair), 0, 0.045, -0.012, head); h.scale.set(1, 0.9, 1.02); }
  const mkArm = sx => {
    const piv = new T.Group(); piv.position.set(sx * 0.22, 0.54, 0); body.add(piv);
    mesh(g.arm, mArms, 0, -0.25, 0, piv); mesh(g.hand, mHands, 0, -0.53, 0, piv);
    return piv;
  };
  const mkLeg = sx => {
    const piv = new T.Group(); piv.position.set(sx * 0.09, 0, 0); body.add(piv);
    mesh(g.thigh, mLegs, 0, -0.2, 0, piv);
    const knee = new T.Group(); knee.position.set(0, -0.4, 0); piv.add(knee);
    mesh(g.shin, mLegs, 0, -0.19, 0, knee); mesh(g.foot, mFeet, 0, -0.4, 0.05, knee);
    return { piv, knee };
  };
  const armL = mkArm(1), armR = mkArm(-1), legL = mkLeg(1), legR = mkLeg(-1);   // gauche du personnage = +x quand il regarde +z
  // colonne de lumière : repère de loin
  const mPil = new T.Basic({ color: q.color, transparent: true, opacity: 0, depthWrite: false }); mPil.side = 2; mats.push(mPil);
  const pillar = mesh(g.pillar, mPil, 0, 110, 0, root); pillar.scale.set(1, 220, 1); pillar.frustumCulled = false;
  // toile du joueur distant quand il se balance
  const mStr = new T.Basic({ color: 0xe8f6ff }); mats.push(mStr);
  const strand = new T.Mesh(g.strand, mStr); strand.visible = false; strand.frustumCulled = false;
  root.frustumCulled = false;
  s.scene.add(root); s.scene.add(strand);
  return { root, body, armL, armR, legL, legR, pillar, mPil, strand, mats };
}

function disposeGhost(q) {
  const G2 = q.ghost; if (!G2) return;
  const s = sv();
  try { s.scene.remove(G2.root); s.scene.remove(G2.strand); } catch {}
  for (const m of G2.mats) { try { m.dispose(); } catch {} }
  q.ghost = null;
}
function dispose(q) { disposeGhost(q); q.pin && q.pin.remove(); q.pin = null; }

const _v = () => new (sv().T.V3)();
let tmpA, tmpB, tmpQ, DOWN, UP;
function tmp() { if (!tmpA) { const T = sv().T; tmpA = new T.V3(); tmpB = new T.V3(); tmpQ = new T.Quat(); DOWN = new T.V3(0, -1, 0); UP = new T.V3(0, 1, 0); } }

function animate(q, dt, spd) {
  const G2 = q.ghost, m = q.mode, t = q.time, a = q.a;
  let lean = 0, aLx = 0, aRx = 0, aLz = 0.1, aRz = -0.1, lLx = 0, lRx = 0, kL = 0, kR = 0, web = null;
  if (m === 'swing') {
    lean = 0.5; lLx = 0.55; lRx = 0.2; kL = 0.9; kR = 0.5; aLz = 0.35; aRz = -0.35; aLx = 0.5; aRx = 0.5;
    if (q.wa) web = q.wa;
  } else if (m === 'ground' || m === 'land' || m === 'vault') {
    if (spd > 1.2) {
      const A = clamp(spd / 7, 0.3, 1.1), s = Math.sin(q.phase);
      lLx = -s * 0.95 * A; lRx = s * 0.95 * A; kL = Math.max(0, s) * 1.1 * A; kR = Math.max(0, -s) * 1.1 * A;
      aLx = s * 0.85 * A; aRx = -s * 0.85 * A; lean = 0.14 + 0.12 * A;
    } else { aLx = aRx = 0.04 * Math.sin(t * 2.2); }
  } else if (m === 'wall') {
    lean = 0.1; aLx = aRx = -1.3; lLx = -0.5; lRx = 0.3; kL = 1.0; kR = 0.4;
  } else if (m === 'swim') {
    lean = 1.1; aLx = aRx = -2.4; lLx = Math.sin(t * 8) * 0.4; lRx = -lLx;
  } else {   // air, jump
    const f = Math.sin(t * 7) * 0.08;
    lean = clamp(q.vy / -50, -0.1, 0.25); aLz = 1.15 + f; aRz = -1.15 - f; lLx = -0.3; lRx = 0.35; kL = 0.55; kR = 0.7;
  }
  const k = 1 - Math.exp(-dt * 12), sm = (key, v) => { a[key] += (v - a[key]) * k; return a[key]; };
  G2.body.rotation.x = sm('lean', lean);
  G2.armL.rotation.set(sm('aLx', aLx), 0, sm('aLz', aLz)); G2.armR.rotation.set(sm('aRx', aRx), 0, sm('aRz', aRz));
  G2.legL.piv.rotation.x = sm('lLx', lLx); G2.legR.piv.rotation.x = sm('lRx', lRx);
  G2.legL.knee.rotation.x = sm('kL', kL); G2.legR.knee.rotation.x = sm('kR', kR);
  // bras tendu vers le point d'accroche + toile visible
  if (web) {
    tmp();
    const T = sv().T;
    G2.root.updateMatrixWorld(true);
    const useL = ((web[0] - q.pos.x) * Math.cos(q.fyaw) - (web[2] - q.pos.z) * Math.sin(q.fyaw)) > 0;   // composante locale +x = gauche
    const piv = useL ? G2.armL : G2.armR;
    piv.getWorldPosition(tmpA);
    tmpB.set(web[0] - tmpA.x, web[1] - tmpA.y, web[2] - tmpA.z);
    const L = tmpB.length() || 1;
    tmpB.divideScalar(L);
    // direction dans le repère local du pivot (parent = body, déjà incliné et orienté)
    piv.parent.getWorldQuaternion(tmpQ); tmpQ.invert(); tmpB.applyQuaternion(tmpQ);
    piv.quaternion.setFromUnitVectors(DOWN, tmpB);
    // main = bout du bras ; la toile va de la main au point d'accroche
    G2.root.updateMatrixWorld(true);
    tmpB.set(0, -0.56, 0); piv.localToWorld(tmpB);
    const dx = web[0] - tmpB.x, dy = web[1] - tmpB.y, dz = web[2] - tmpB.z, len = Math.hypot(dx, dy, dz) || 1;
    G2.strand.visible = len > 0.5 && len < 200;
    G2.strand.position.set(tmpB.x + dx / 2, tmpB.y + dy / 2, tmpB.z + dz / 2);
    G2.strand.scale.set(1, len, 1);
    tmpA.set(dx / len, dy / len, dz / len);
    G2.strand.quaternion.setFromUnitVectors(UP, tmpA);
  } else G2.strand.visible = false;
}

function updatePeer(q, dt, now, p) {
  const s = sv();
  if (!q.has) return;
  if (!q.pos) { q.pos = _v(); q.pos.set(q.sx, q.sy, q.sz); q.fyaw = q.yaw; q.a = { lean: 0, aLx: 0, aRx: 0, aLz: 0.1, aRz: -0.1, lLx: 0, lRx: 0, kL: 0, kR: 0 }; }
  const age = Math.min(2.2, (now - q.recv) / 1000);
  const tx = q.sx + q.vx * age, ty = q.sy + q.vy * age, tz = q.sz + q.vz * age;
  const err = Math.hypot(tx - q.pos.x, ty - q.pos.y, tz - q.pos.z);
  if (err > 80) q.pos.set(tx, ty, tz);
  else { const k = 1 - Math.exp(-dt * 6); q.pos.x += (tx - q.pos.x) * k; q.pos.y += (ty - q.pos.y) * k; q.pos.z += (tz - q.pos.z) * k; }
  q.fyaw += angDiff(q.fyaw, q.yaw) * (1 - Math.exp(-dt * 8));
  q.dist = Math.hypot(q.pos.x - p.x, q.pos.y - p.y, q.pos.z - p.z);
  q.stale = now - q.recv > 20000;
  // fantôme
  const show = enabled && q.present && q.dist < 1100;
  if (show && (!q.ghost || q.dirty)) { disposeGhost(q); q.ghost = buildGhost(q); q.dirty = false; }
  if (!q.ghost) return;
  q.ghost.root.visible = show;
  if (!show) { q.ghost.strand.visible = false; return; }
  const spd = Math.hypot(q.vx, q.vz);
  q.time += dt; q.phase += dt * clamp(spd, 0, 14) * 1.2;
  q.ghost.root.position.copy(q.pos); q.ghost.root.rotation.y = q.fyaw;
  q.ghost.mPil.opacity = clamp((q.dist - 35) / 120, 0, 1) * 0.3 * (q.stale ? 0.4 : 1);
  animate(q, dt, spd);
}

/* ---------------------------------------------------- repères d'écran + interface -------------------------- */
function initUi() {
  const root = el('div', { id: 'sv-mp' });
  const count = el('b', { text: '1' });
  const chip = el('button', { class: 'sv-plchip', type: 'button', title: touch ? 'Joueurs du salon' : 'Joueurs du salon (J : rejoindre)' }, '👥 ', count);
  const code = el('code'), list = el('ul');
  const panel = el('div', { class: 'sv-plpanel' },
    el('header', {}, el('b', { text: 'Salon' }), code, el('button', { class: 'x', type: 'button', text: '×', onclick: e => { e.stopPropagation(); setPanel(false); } })),
    list, el('p', { class: 'tip', text: touch ? 'Touche « Aller » pour te téléporter près d\'un joueur.' : 'Touche J : te téléporter près du joueur le plus proche (appuis répétés = joueur suivant).' }));
  chip.addEventListener('click', e => { e.stopPropagation(); setPanel(); });
  panel.addEventListener('pointerdown', e => e.stopPropagation());
  root.append(chip, panel);
  document.body.append(root);
  ui = { root, chip, count, panel, code, list, open: false, pins: new Map() };
}
function setPanel(v) { if (!ui) return; ui.open = v === undefined ? !ui.open : v; ui.panel.classList.toggle('on', ui.open); if (ui.open) repaint(); }

function pinFor(q) {
  if (q.pin) return q.pin;
  q.pin = el('div', { class: 'sv-fr' }, el('i'), el('div', { class: 'nm' }, el('b'), el('small')));
  q.pin.style.setProperty('--c', q.color); ui.root.append(q.pin);
  return q.pin;
}
const fmtD = d => d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1) + ' km';

function repaint() {
  if (!ui) return;
  const all = [...peers.values()].filter(q => q.present);
  ui.count.textContent = String(all.length + 1);
  ui.code.textContent = room ? room.code : '';
  ui.list.textContent = '';
  if (!all.length) ui.list.append(el('li', { class: 'empty', text: 'Personne d\'autre pour l\'instant. Donne le code ' + (room ? room.code : '') + ' à tes amis.' }));
  for (const q of all.sort((a, b) => (a.dist || 1e9) - (b.dist || 1e9))) {
    const li = el('li', {}, el('i', { style: 'background:' + q.color }), el('span', { class: 'n', text: q.name }), el('em', { text: labelOf(q) }),
      el('small', { text: q.has ? fmtD(q.dist || 0) + (q.stale ? ' · inactif' : '') : 'position inconnue' }));
    const go = el('button', { type: 'button', text: 'Aller', onclick: e => { e.stopPropagation(); goTo(q.uid); setPanel(false); } });
    go.disabled = !q.has; li.append(go); ui.list.append(li);
  }
}

function placeChip() {
  const coins = document.querySelector('.sv-coins');
  if (!coins) return;
  const r = coins.getBoundingClientRect();
  if (!r.width) return;
  ui.chip.style.left = Math.round(r.right + 8) + 'px'; ui.chip.style.top = Math.round(r.top) + 'px';
  const tp = document.querySelector('.sv-top'), tr = tp && tp.getBoundingClientRect();
  topRect = tr && tr.width ? { l: tr.left, r: tr.right, b: tr.bottom } : null;
  ui.panel.style.left = Math.round(Math.min(r.left, innerWidth - 300)) + 'px'; ui.panel.style.top = Math.round(r.bottom + 8) + 'px';
}

const MX = 34;
function updatePins(play) {
  const W2 = innerWidth, H2 = innerHeight, myTop = 96, myBot = touch ? 190 : 70, sc = {};
  for (const q of peers.values()) {
    if (!(play && enabled && q.present && q.has && q.pos)) { if (q.pin) q.pin.style.display = 'none'; continue; }
    const node = pinFor(q), head = tmpA2(q.pos.x, q.pos.y + 2.15, q.pos.z);
    toScreen(head, sc);
    let x = sc.x, y = sc.y, off = !sc.front || x < MX || x > W2 - MX || y < myTop || y > H2 - myBot;
    const plate = !off && q.dist < 600;
    if (!sc.front) { x = W2 - x; y = H2 - y; }
    let ang = 0;
    if (!plate) {
      const cx = W2 / 2, cy = H2 / 2, dx = x - cx, dy = y - cy;
      const kx = (W2 / 2 - MX) / Math.abs(dx || 1e-3), ky = (dy > 0 ? (H2 / 2 - myBot) : (H2 / 2 - myTop)) / Math.abs(dy || 1e-3), kk = Math.min(kx, ky, 1e6);
      if (off) { x = cx + dx * kk; y = cy + dy * kk; }
      ang = Math.atan2(dy, dx) * 180 / Math.PI;
      if (!off) { x = clamp(x, MX, W2 - MX); y = clamp(y, myTop, H2 - myBot); }
      if (topRect && x > topRect.l - 36 && x < topRect.r + 36 && y < topRect.b + 22) y = topRect.b + 22;   // sous la carte de mission
    }
    node.style.display = 'flex';
    node.classList.toggle('off', off); node.classList.toggle('plate', plate); node.classList.toggle('stale', !!q.stale);
    node.style.transform = plate ? `translate(${x}px,${y}px) translate(-50%,-100%)` : `translate(${x}px,${y}px) translate(-50%,-50%)`;
    node.children[0].style.transform = off ? `rotate(${ang}deg)` : 'none';
    const nm = node.children[1];
    nm.children[0].textContent = q.name; nm.children[1].textContent = fmtD(q.dist) + (q.stale ? ' · inactif' : '');
  }
}
let topRect = null;
let _hv; function tmpA2(x, y, z) { if (!_hv) _hv = new (sv().T.V3)(); return _hv.set(x, y, z); }

/** Dessin sur la minicarte du jeu (appelé par le jeu : voir tools/patch_game.py, « minimap-hook »). */
function drawMarks(a, k, I, x, S, R, l) {
  if (!enabled || !room) return;
  const placed = [], labels = [];                      // etiquettes deja posees (evite que les noms se chevauchent)
  for (const q of [...peers.values()].sort((m, n) => m.dist - n.dist)) {   // le plus proche est servi en premier
    if (!q.present || !q.has || !q.pos) continue;
    let U = k(q.pos.x, q.pos.z) - x, V = I(q.pos.x, q.pos.z) - x;
    const r = 5.2 * l, P = Math.hypot(U, V) || 1, edge = P > S - r;
    if (edge) { U *= (S - r) / P; V *= (S - r) / P; }
    a.save();
    a.globalAlpha = q.stale ? 0.55 : 1; a.fillStyle = q.color; a.strokeStyle = '#0b0a18'; a.lineWidth = 2 * l; a.lineJoin = 'round';
    a.beginPath();
    if (edge) {
      const w = Math.atan2(V, U), K = r * 1.55;
      a.moveTo(x + U + Math.cos(w) * K, x + V + Math.sin(w) * K);
      a.lineTo(x + U + Math.cos(w + 2.35) * K, x + V + Math.sin(w + 2.35) * K);
      a.lineTo(x + U + Math.cos(w - 2.35) * K, x + V + Math.sin(w - 2.35) * K);
      a.closePath();
    } else a.arc(x + U, x + V, r, 0, TAU);
    a.stroke(); a.fill();
    const name = q.name.length > 8 ? q.name.slice(0, 7) + '…' : q.name;
    a.font = `800 ${9.5 * l}px Barlow,system-ui,sans-serif`; a.textAlign = 'center'; a.textBaseline = 'middle';
    a.lineWidth = 3 * l; a.strokeStyle = 'rgba(11,10,24,.92)'; a.fillStyle = '#fff';
    // Etiquette : sous le point (ou vers le centre pour une fleche de bord). On essaie plusieurs places, on garde la premiere
    // qui ne chevauche pas un autre nom, et on la ramene toujours dans le canevas pour qu'elle ne soit jamais coupee.
    const W2 = 2 * x, hw = a.measureText(name).width / 2 + 2 * l, hh = 6.5 * l, dx = x + U, dy = x + V;
    const spots = edge
      ? (() => { const ix = dx - U / P * 14 * l, iy = dy - V / P * 14 * l; return [[ix, iy], [ix, iy + 2 * hh], [ix, iy - 2 * hh]]; })()
      : [[dx, dy + r + 7.5 * l], [dx, dy - r - 7.5 * l], [dx + r + 2 * l + hw, dy], [dx - r - 2 * l - hw, dy]];
    let tx = 0, ty = 0, ok = false;
    for (let i = 0; i < spots.length && !ok; i++) {
      tx = Math.max(hw, Math.min(W2 - hw, spots[i][0])); ty = Math.max(hh, Math.min(W2 - hh, spots[i][1]));
      ok = !placed.some(o => Math.abs(tx - o.x) < hw + o.hw && Math.abs(ty - o.y) < hh + o.hh);
    }
    if (!ok) { tx = Math.max(hw, Math.min(W2 - hw, spots[0][0])); ty = Math.max(hh, Math.min(W2 - hh, spots[0][1])); }
    placed.push({ x: tx, y: ty, hw, hh });
    labels.push([name, tx, ty, q.stale ? 0.55 : 1]);
    a.restore();
  }
  // Les noms sont dessines apres tous les points (du plus loin au plus proche) pour rester lisibles par-dessus.
  if (labels.length) {
    a.save(); a.font = `800 ${9.5 * l}px Barlow,system-ui,sans-serif`; a.textAlign = 'center'; a.textBaseline = 'middle';
    a.lineWidth = 3 * l; a.lineJoin = 'round'; a.strokeStyle = 'rgba(11,10,24,.92)'; a.fillStyle = '#fff';
    for (let i = labels.length - 1; i >= 0; i--) { const L = labels[i]; a.globalAlpha = L[3]; a.strokeText(L[0], L[1], L[2]); a.fillText(L[0], L[1], L[2]); }
    a.restore();
  }
}

/* ---------------------------------------------------------- rejoindre ----------------------------------- */
function goTo(uid) {
  const s = sv(), q = peers.get(uid);
  if (!bootReady() || !q || !q.has || !q.pos) { emit('toast', { text: 'Position du joueur inconnue pour l\'instant', kind: 'warn' }); return false; }
  tmp();
  const T = s.T, { ctl } = s, f = { x: q.pos.x, y: q.pos.y, z: q.pos.z };
  // S'il se balance haut au-dessus de la rue, on se pose sur la surface juste en dessous (sinon on tomberait de 30 m).
  if (q.mode !== 'ground' && q.mode !== 'land' && q.mode !== 'wall' && q.mode !== 'vault') {
    let top = null; try { top = topAt(f.x, f.z); } catch {}
    if (top !== null && f.y - top > 6) f.y = top;
  }
  const fv = new T.V3(f.x, f.y + 1.2, f.z);
  const offs = [[3.2, 0], [-3.2, 0], [0, 3.2], [0, -3.2], [2.4, 2.4], [-2.4, 2.4], [2.4, -2.4], [-2.4, -2.4]];
  let spot = null;
  for (const [ox, oz] of offs) {
    const c = new T.V3(f.x + ox, f.y + 0.6, f.z + oz);
    let free = true; try { free = !ctl.geo.occluded(fv, c); } catch {}
    if (free) { spot = c; break; }
  }
  if (!spot) spot = new T.V3(f.x, f.y + 0.4, f.z);
  const yaw = Math.atan2(f.x - spot.x, f.z - spot.z);
  try { ctl.reset(spot, yaw); } catch (e) { console.error(e); return false; }
  emit('toast', { text: '→ ' + q.name + ' (' + fmtD(q.dist) + ')', kind: 'good' });
  return true;
}
function joinNext() {
  if (!room) return;
  const list = here().sort((a, b) => a.dist - b.dist);
  if (!list.length) return emit('toast', { text: 'Personne d\'autre dans le salon ' + room.code, kind: 'info' });
  const far = list.filter(q => q.dist > 12);
  if (!far.length) return emit('toast', { text: 'Tu es déjà avec tout le monde', kind: 'info' });
  goTo(far[joinIdx++ % far.length].uid);
}
addEventListener('keydown', e => {
  if (e.code !== 'KeyJ' || e.repeat || !enabled || !room || !window.__svPlaying?.() || e.target?.matches?.('input,textarea,select')) return;
  e.preventDefault(); joinNext();
});

/* ---------------------------------------------------------------- boucle -------------------------------- */
function sendPos(now) {
  if (!room || !enabled || document.hidden || !bootReady()) return;
  const s = sv(), v = s.ctl.velocity, speed = Math.hypot(v.x, v.y, v.z);
  const others = here().length > 0 || [...peers.values()].some(q => q.present);
  const every = !others ? 8000 : speed > 3 ? 1200 : 4000;   // économise le quota gratuit Firebase
  if (now - sendAt < every) return;
  sendAt = now;
  window.dispatchEvent(new CustomEvent('hub-pos', { detail: snapshot() }));
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!bootReady()) return;
  if (!ui) { initUi(); sv().mapMarks = (...A) => { try { drawMarks(...A); } catch (e) { if (!markWarned) { markWarned = true; console.warn('[mp] minimap', e); } } };   // jamais casser la boucle du jeu
    sv().mapWanted = () => !!(enabled && room); repaint(); }
  const dt = Math.min(0.1, Math.max(0, (now - (last || now)) / 1000)); last = now;
  const play = !!window.__svPlaying?.();
  const visible = !!(enabled && room && play);
  ui.root.classList.toggle('on', visible);
  const p = sv().ctl.position;
  for (const q of peers.values()) updatePeer(q, dt, now, p);
  if (visible) {
    updatePins(true);
    if (now - layoutAt > 400) { layoutAt = now; placeChip(); if (ui.open) repaint(); }
  } else updatePins(false);
  sendPos(now);
}
requestAnimationFrame(frame);

/** Mode histoire : solo, sans fantômes ni envoi de position. */
function solo(on) {
  enabled = !on;
  if (on) { for (const q of peers.values()) { if (q.ghost) { q.ghost.root.visible = false; q.ghost.strand.visible = false; } } if (ui) ui.root.classList.remove('on'); }
}

const api = { snapshot, distTo, goTo, solo, peers: () => [...peers.values()], list: here };
window.__mp = api;
export default api;
