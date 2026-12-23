// Combat du joueur : vie, energie, corps-a-corps en enchainement (touche E), tirs de toile (4 types), degats recus,
// defaite et respawn, bonus des ameliorations, pose d'attaque appliquee au squelette.
import { sv, clamp, lerp, rand, TAU, angDiff, emit, on } from './util.js';
import * as fx from './fx.js';
import * as En from './enemies.js';
import { sfx } from './sfx.js';
import { state, commit } from './save.js';

export const WEBS = {
  normal:   { id: 'normal',   name: 'Toile classique',  short: 'CLASSIQUE', color: 0xeef4ff, css: '#eef4ff', cost: 8,  cd: 0.34, dmg: 6,  web: 3.4, key: 1, desc: 'Englue un ennemi pendant 3 s.' },
  electric: { id: 'electric', name: 'Toile électrique', short: 'ÉLECTRIQUE', color: 0x6fd6ff, css: '#6fd6ff', cost: 24, cd: 0.55, dmg: 12, stun: 3.2, chain: true, key: 2, desc: 'Étourdit 3 s et saute aux ennemis proches.' },
  impact:   { id: 'impact',   name: "Toile d'impact",   short: 'IMPACT',    color: 0xffa24a, css: '#ffa24a', cost: 20, cd: 0.7,  dmg: 14, knock: 34, radius: 4.6, key: 3, desc: 'Explosion qui repousse les ennemis.' },
  fast:     { id: 'fast',     name: 'Toile rapide',     short: 'RAPIDE',    color: 0xc4ff9a, css: '#c4ff9a', cost: 4,  cd: 0.12, dmg: 3,  slow: 1.6, stack: 3, key: 4, desc: 'Tir en rafale, ralentit et englue après 3 touches.' },
};
export const WEB_ORDER = ['normal', 'electric', 'impact', 'fast'];
export const REACH_BASE = 110, REACH_STEP = 20;          // portée d'accroche des toiles (m) : base + pas par niveau
export const reachAt = lv => REACH_BASE + REACH_STEP * Math.max(0, Math.min(4, lv | 0));
export const UPGRADES = {
  range:  { name: 'Portée des toiles',     icon: '🎯', max: 4, costs: [200, 400, 700, 1100], per: `+${REACH_STEP} m d'accroche par niveau (les deux mains)` },
  swing:  { name: 'Vitesse de balancement', icon: '🕸', max: 5, costs: [150, 300, 500, 800, 1200], per: '+3 % de vitesse de toile par niveau' },
  health: { name: 'Vie',                   icon: '❤', max: 5, costs: [120, 250, 420, 650, 950],   per: '+20 points de vie par niveau' },
  damage: { name: 'Dégâts',                icon: '👊', max: 5, costs: [140, 280, 480, 750, 1100], per: '+15 % de dégâts par niveau' },
  energy: { name: 'Énergie de toile',       icon: '⚡', max: 5, costs: [100, 220, 380, 600, 900],  per: '+15 énergie max et recharge plus rapide' },
};
export const WEB_PRICES = { electric: 400, impact: 600, fast: 300 };

export const P = { hp: 100, en: 100, defeated: 0, invuln: 0, lastHurt: 99, shotCd: 0, atkLock: 0, ok: true };
export const extraTargets = [];          // cibles non-ennemies (vehicule en fuite...) : {pos():V3, r, hit(web,dmg,type)}
let respawnProvider = null;
export const setRespawnProvider = f => { respawnProvider = f; };

export const stats = () => {
  const u = state().up;
  return { maxHp: 100 + 20 * u.health, dmg: 1 + 0.15 * u.damage, maxEn: 100 + 15 * u.energy, enRegen: 10 + 1.8 * u.energy, swing: 0.03 * u.swing, reach: reachAt(u.range) };
};

let T, bonesOf = null, held = { x: false, g: false }, atk = null, comboIdx = 0, comboT = 0, queued = false, avatar = null, bones = null, lastSafe = null, safeT = 0, frame = 0;

export function init() {
  T = sv().T; tmpInit(); const s = stats(); P.hp = s.maxHp; P.en = s.maxEn;
  En.setPlayerAPI({ hurt });
  sv().beforeRender = () => { for (const f of poseHooks) f(); poseAttack(); };
  addEventListener('keydown', onKey, true); addEventListener('keyup', onKeyUp, true);
  addEventListener('blur', () => { held.x = held.g = false; });
}
const typing = e => e.isComposing || e.target?.isContentEditable || e.target?.matches?.('textarea,input,select');
const blocked = () => { const s = sv(); return s.input?.paused || !isPlaying(); };
export const isPlaying = () => !!window.__svPlaying?.();

function onKey(e) {
  if (typing(e) || e.metaKey || e.altKey || e.ctrlKey) return;
  if (blocked()) return;
  const c = e.code;
  if (c === 'KeyE') { held.x = true; if (!e.repeat) punch(); e.preventDefault(); }
  else if (c === 'KeyG') { held.g = true; if (!e.repeat) shootWeb(); e.preventDefault(); }
  else if (c === 'KeyB') { if (!e.repeat) cycleWeb(1); e.preventDefault(); }
  else if (/^Digit[1-4]$/.test(c)) { setWeb(WEB_ORDER[+c.slice(5) - 1]); e.preventDefault(); }
}
function onKeyUp(e) { if (e.code === 'KeyE') held.x = false; if (e.code === 'KeyG') held.g = false; }
export const hold = (k, v) => { held[k] = v; };

export function setWeb(id) {
  const st = state();
  if (!WEBS[id]) return;
  if (!st.webs.includes(id)) { emit('toast', { text: `${WEBS[id].name} verrouillée — boutique du menu`, kind: 'warn' }); sfx('fail'); return; }
  if (st.web !== id) { st.web = id; commit(); sfx('ui'); emit('web-changed', { id }); }
}
export function cycleWeb(dir = 1) {
  const st = state(), owned = WEB_ORDER.filter(w => st.webs.includes(w));
  const i = owned.indexOf(st.web); setWeb(owned[(i + dir + owned.length) % owned.length]);
}

// ---------- pointeur / camera ----------
const _o = () => new T.V3(), _d = () => new T.V3();
export function aimRay() {
  const { camera } = sv(), o = _o(), d = _d();
  camera.getWorldPosition(o); camera.getWorldDirection(d); return { o, d };
}
function handPos() { const { ctl } = sv(); return new T.V3(ctl.position.x, ctl.position.y + 1.28, ctl.position.z); }
function faceDir() { const y = sv().ctl.yaw; return { x: Math.sin(y), z: Math.cos(y) }; }
function camDirXZ() { const { d } = aimRay(); const l = Math.hypot(d.x, d.z) || 1; return { x: d.x / l, z: d.z / l }; }

// ---------- corps-a-corps ----------
// Touche E : appui = un coup, appui maintenu (ou appuis repetes) = enchainement automatique.
// Chaque coup se tourne vers l'ennemi le plus proche (n'importe quelle direction a courte portee).
const COMBO = [
  { name: 'jab',      dur: 0.24, hit: 0.09, dmg: 13, knock: 2.2,  range: 4.4, stag: 0.20, col: 0xcfe9ff, slash: -0.3 },
  { name: 'cross',    dur: 0.26, hit: 0.10, dmg: 14, knock: 2.6,  range: 4.6, stag: 0.22, col: 0xcfe9ff, slash: 0.5 },
  { name: 'hook',     dur: 0.30, hit: 0.12, dmg: 15, knock: 4.0,  range: 4.3, stag: 0.30, col: 0xdff3ff, slash: -0.9, aoe: 1.7 },
  { name: 'knee',     dur: 0.30, hit: 0.11, dmg: 14, knock: 3.0,  range: 3.9, stag: 0.32, col: 0xffe9c0, slash: 0.9 },
  { name: 'kick',     dur: 0.40, hit: 0.16, dmg: 22, knock: 13,   range: 5.0, stag: 0.55, col: 0xffd9a0, slash: 0.25, aoe: 3.0, free: true },
  { name: 'uppercut', dur: 0.48, hit: 0.19, dmg: 28, knock: 17,   range: 4.6, stag: 0.75, col: 0xffc070, slash: 1.2, aoe: 2.4, free: true, finisher: true },
];
export function punch() {
  if (P.defeated || !P.ok) return;
  if (atk) { if (atk.t > atk.c.dur * 0.35) queued = true; return; }
  startAttack();
}
function startAttack() {
  const { ctl } = sv();
  if (comboT <= 0) comboIdx = 0;
  const idx = comboIdx % COMBO.length, c = COMBO[idx];
  const p = ctl.position, cam = camDirXZ(), fd = faceDir();
  const reach = c.range + 1;
  let tgt = En.nearestInCone(p.x, p.y + 0.9, p.z, cam.x, cam.z, reach, 0.2)
         || En.nearestInCone(p.x, p.y + 0.9, p.z, fd.x, fd.z, reach, 0.0)
         || En.nearestInCone(p.x, p.y + 0.9, p.z, fd.x, fd.z, 5.2, -1);   // ennemi tout proche, meme dans le dos
  let extra = null;
  if (!tgt) for (const x of extraTargets) { const q = x.pos(); if (Math.hypot(q.x - p.x, q.z - p.z) < c.range + x.r && Math.abs(q.y - p.y) < 6) extra = x; }
  let dir = cam;
  if (tgt) { const dx = tgt.x - p.x, dz = tgt.z - p.z, l = Math.hypot(dx, dz) || 1; dir = { x: dx / l, z: dz / l }; }
  else if (extra) { const q = extra.pos(), dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz) || 1; dir = { x: dx / l, z: dz / l }; }
  atk = { c, t: 0, did: false, tgt, extra, dir, i: idx };
  queued = false; comboT = 0.8;
  try { ctl.yaw = Math.atan2(dir.x, dir.z); } catch {}
  const grounded = ctl.action.mode === 'ground' || ctl.action.mode === 'run';
  const dist = tgt ? Math.hypot(tgt.x - p.x, tgt.z - p.z) : 99;
  // elan vers la cible (plus fort sur le dernier coup)
  const lunge = c.finisher ? 1.35 : 1;
  if (tgt && dist > 1.6) { const k = clamp((dist - 1.4) * 4.5, 0, 11) * lunge; ctl.velocity.x += dir.x * k * (grounded ? 1 : 0.6); ctl.velocity.z += dir.z * k * (grounded ? 1 : 0.6); }
  else if (!tgt && grounded) { ctl.velocity.x += dir.x * 2.5; ctl.velocity.z += dir.z * 2.5; }
  sfx('whoosh');
  comboIdx++;
}
function strike() {
  const { ctl } = sv(), a = atk, c = a.c, p = ctl.position, st = stats();
  const origin = new T.V3(p.x + a.dir.x * 0.9, p.y + (c.name === 'kick' || c.name === 'knee' ? 0.95 : 1.15), p.z + a.dir.z * 0.9);
  fx.slash(origin, Math.atan2(a.dir.x, a.dir.z), c.col, c.slash, c.finisher ? 2.5 : 1.9, c.finisher ? 0.28 : 0.2);
  let hits = 0;
  const big = !!c.free;
  const hitOne = (e, mult) => {
    const frozen = e.web > 0 || e.stun > 0;
    const dmg = c.dmg * st.dmg * mult * (frozen ? 1.5 : 1);
    const dx = e.x - p.x, dz = e.z - p.z, l = Math.hypot(dx, dz) || 1;
    En.hurt(e, dmg, { knock: c.knock * (e.type === 'brute' ? 0.45 : 1), dir: { x: dx / l, z: dz / l }, stag: c.stag });
    if (e.web > 0 && c.free) e.web = 0;     // un coup de pied / uppercut libere l'ennemi englue mais l'envoie valser
    fx.spark(new T.V3(e.x, e.y + 1.2 * e.t.scale, e.z), big ? 0xffb060 : 0xfff0c0, big ? 12 : 7, 8, 0.4, 0.13);
    fx.flash(new T.V3(e.x, e.y + 1.2 * e.t.scale, e.z), 0xffffff, big ? 1.4 : 0.9, 0.14);
    hits++;
  };
  const reach = c.range + 0.8;
  if (a.tgt && a.tgt.state !== 'dead' && Math.hypot(a.tgt.x - p.x, a.tgt.z - p.z) < reach) hitOne(a.tgt, 1);
  else {
    const t2 = En.nearestInCone(p.x, p.y + 0.9, p.z, a.dir.x, a.dir.z, reach, 0.35);
    if (t2) hitOne(t2, 1);
  }
  if (c.aoe) En.inRadius(p.x + a.dir.x * 1.5, p.y + 1, p.z + a.dir.z * 1.5, c.aoe, e => { if (e !== a.tgt) hitOne(e, 0.55); });
  if (a.extra || !hits) for (const x of extraTargets) { const q = x.pos(); if (Math.hypot(q.x - p.x, q.z - p.z) < c.range + x.r && Math.abs(q.y - p.y) < 6) { x.hit('melee', c.dmg * st.dmg, 'melee'); hits++; fx.spark(q, 0xffe0a0, 8, 7, 0.35, 0.13); } }
  if (hits) {
    sfx('punch', Math.min(a.i, 3)); navigator.vibrate?.(big ? 28 : 12); P.shotCd = Math.max(P.shotCd, 0.05);
    if (c.finisher) fx.ring(new T.V3(p.x + a.dir.x * 1.4, p.y + 0.2, p.z + a.dir.z * 1.4), 0xffc070, 3.2, 0.3, 0.3);
  }
}

// ---------- tirs de toile ----------
export function shootWeb() {
  if (P.defeated || !P.ok || P.shotCd > 0) return false;
  const W = WEBS[state().web] || WEBS.normal;
  if (P.en < W.cost) { if (P.en < 1 || !shootWeb.warned || performance.now() - shootWeb.warned > 900) { emit('toast', { text: 'Énergie de toile insuffisante', kind: 'warn' }); shootWeb.warned = performance.now(); } sfx('fail'); P.shotCd = 0.25; return false; }
  const { ctl } = sv(), st = stats(), { o, d } = aimRay();
  P.en -= W.cost; P.shotCd = W.cd;
  // collision monde le long du rayon
  const maxD = 95, end = o.clone().addScaledVector(d, maxD);
  const wd = ctl.geo.cast(o, end, 0.05, true);
  const assist = ('ontouchstart' in window ? 0.075 : 0.045);
  const he = En.rayEnemy(o, d, Math.min(wd, maxD), assist);
  let hx = he ? o.clone().addScaledVector(d, he.t) : o.clone().addScaledVector(d, Math.min(wd, maxD));
  let tx = null;
  if (!he) for (const x of extraTargets) {
    const q = x.pos().sub(o), tc = q.dot(d); if (tc < 1 || tc > wd) continue;
    if (q.lengthSq() - tc * tc < (x.r + tc * assist) ** 2) { tx = x; hx = o.clone().addScaledVector(d, tc); break; }
  }
  const from = handPos();
  fx.beam(from, hx, W.color, 0.16, 0.055);
  fx.flash(from, W.color, 0.5, 0.1);
  sfx(W.id === 'electric' ? 'zap' : 'web');
  const hurtFlag = { cls: 'web-' + W.id };
  if (he) applyWeb(he.e, W, hx, st, hurtFlag);
  else if (tx) { tx.hit('web', W.dmg * st.dmg, W.id); fx.spark(hx, W.color, 9, 6, 0.35, 0.11); if (W.id === 'impact') impactBlast(hx, W, st); }
  else {
    fx.spark(hx, W.color, 5, 4, 0.3, 0.09); fx.ring(hx, W.color, 1.2, 0.25, 0.2);
    if (W.id === 'impact') impactBlast(hx, W, st);
  }
  return true;
}
function applyWeb(e, W, hx, st, flag) {
  const dir = (() => { const p = sv().ctl.position, dx = e.x - p.x, dz = e.z - p.z, l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; })();
  const resist = e.type === 'brute' ? 0.6 : 1;
  const o = { dir, cls: flag.cls, stag: 0.15 };
  if (W.web) o.web = W.web * resist;
  if (W.stun) o.stun = W.stun * resist;
  if (W.slow) o.slow = W.slow;
  if (W.id === 'fast') {
    e.fastHits = (e.fastHits || 0) + 1; e.fastT = 2.5;
    if (e.fastHits >= W.stack) { o.web = 1.6 * resist; e.fastHits = 0; }
  }
  if (W.knock) { o.knock = W.knock * (e.type === 'brute' ? 0.5 : 1); }
  En.hurt(e, W.dmg * st.dmg, o);
  const c = new T.V3(e.x, e.y + 1.1 * e.t.scale, e.z);
  fx.spark(c, W.color, W.id === 'fast' ? 4 : 10, 6, 0.4, 0.11);
  if (W.id === 'impact') impactBlast(hx, W, st, e);
  if (W.chain) {
    let n = 0;
    En.inRadius(e.x, e.y + 1, e.z, 9, o2 => {
      if (o2 === e || n >= 2) return; n++;
      fx.beam(c, new T.V3(o2.x, o2.y + 1.1, o2.z), W.color, 0.22, 0.05);
      En.hurt(o2, W.dmg * 0.6 * st.dmg, { stun: W.stun * 0.6, cls: flag.cls, stag: 0.15 });
    });
  }
}
function impactBlast(p, W, st, skip) {
  fx.ring(p.clone(), W.color, W.radius * 1.8, 0.4, 0.4); fx.flash(p, W.color, 2.4, 0.2); fx.spark(p, W.color, 14, 10, 0.5, 0.16); sfx('boom');
  En.inRadius(p.x, p.y, p.z, W.radius, e => {
    if (e === skip) return;
    const dx = e.x - p.x, dz = e.z - p.z, l = Math.hypot(dx, dz) || 1;
    En.hurt(e, W.dmg * 0.8 * st.dmg, { knock: W.knock * (1 - l / (W.radius * 1.4)) * (e.type === 'brute' ? 0.5 : 1), dir: { x: dx / l, z: dz / l }, stag: 0.5, cls: 'web-impact' });
  });
  for (const x of extraTargets) { const q = x.pos(); if (q.distanceTo(p) < W.radius + x.r) x.hit('web', W.dmg * st.dmg, 'impact'); }
}

// ---------- degats recus / defaite ----------
export function hurt(amount, from, knock = 0) {
  if (P.defeated || P.invuln > 0) return;
  const { ctl } = sv();
  P.hp -= amount; P.lastHurt = 0;
  sfx('hurt'); navigator.vibrate?.(24);
  emit('player-hurt', { amount });
  if (knock) {
    const p = ctl.position, dx = p.x - from.x, dz = p.z - from.z, l = Math.hypot(dx, dz) || 1;
    ctl.velocity.x += dx / l * knock; ctl.velocity.z += dz / l * knock; ctl.velocity.y += Math.min(knock * 0.3, 3.5);
  }
  if (P.hp <= 0) { P.hp = 0; defeat(); }
}
function defeat() {
  P.defeated = 0.0001; atk = null; held.x = held.g = false;
  emit('player-defeated'); sfx('fail');
}
function respawn() {
  const { ctl } = sv(), st = stats();
  let pos = respawnProvider?.() || lastSafe;
  if (!pos) pos = null;
  if (pos) ctl.reset(new T.V3(pos.x, pos.y, pos.z), ctl.yaw); else ctl.reset();
  P.hp = st.maxHp; P.en = Math.max(P.en, st.maxEn * 0.6); P.defeated = 0; P.invuln = 3; P.lastHurt = 99;
  emit('player-respawn');
}
export function healFull() { const st = stats(); P.hp = st.maxHp; P.en = st.maxEn; }
export function refreshMax() { const st = stats(); P.hp = Math.min(P.hp, st.maxHp); }
export function heal(n) { P.hp = Math.min(stats().maxHp, P.hp + n); }

// ---------- mise a jour ----------
export function update(dt) {
  const { ctl } = sv(), st = stats(), S = state();
  frame++;
  P.shotCd -= dt; P.invuln -= dt; P.lastHurt += dt; comboT -= dt;
  P.en = Math.min(st.maxEn, P.en + (P.shotCd < -0.35 ? st.enRegen : st.enRegen * 0.3) * dt);
  if (P.defeated) {
    P.defeated += dt; ctl.velocity.multiplyScalar(Math.exp(-3 * dt));
    if (P.defeated > 2.6) respawn();
    return;
  }
  P.ok = true;
  // regeneration de vie lente hors combat
  const calm = En.alive().every(e => e.state === 'patrol' || e.state === 'search' || (e.dh ?? 99) > 40);
  if (P.lastHurt > (calm ? 3 : 9)) P.hp = Math.min(st.maxHp, P.hp + (calm ? 5 : 1.2) * dt);
  P.hp = Math.min(P.hp, st.maxHp);
  // bonus de vitesse de balancement
  if (st.swing > 0 && ctl.action.mode === 'swing') {
    const v = ctl.velocity, sp = Math.hypot(v.x, v.y, v.z), cap = 54 + 20 * st.swing * 10;
    if (sp > 8 && sp < cap) { const k = 1 + st.swing * 0.55 * dt; v.multiplyScalar(k); }
  }
  // attaque en cours
  if (atk) {
    atk.t += dt;
    if (!atk.did && atk.t >= atk.c.hit) { atk.did = true; strike(); }
    if (atk.t >= atk.c.dur) { atk = null; if (queued || held.x) { queued = false; comboT = 0.75; startAttack(); } }
  } else if (held.x) punch();
  if (held.g) shootWeb();
  // dernier endroit sur (pour le respawn)
  safeT -= dt;
  if (safeT <= 0 && (ctl.action.mode === 'ground' || ctl.action.mode === 'run') && calm) {
    safeT = 1.5; lastSafe = { x: ctl.position.x, y: ctl.position.y + 0.2, z: ctl.position.z };
  }
}

// ---------- pose d'attaque sur le squelette ----------
function findAvatar() {
  const scene = sv().scene; if (!scene) return null;
  if (!T) { T = sv().T; tmpInit(); }
  // visible ET encore dans la scene : apres un changement de personnage l'ancien modele est retire mais reste « visible »
  const shown = o => { for (; o; o = o.parent) { if (o.visible === false) return false; if (o === scene) return true; } return false; };
  if (avatar && avatar.parent && shown(avatar)) { if (bonesOf !== avatar.skeleton) { bones = {}; for (const b of avatar.skeleton.bones) bones[b.name] = b; bonesOf = avatar.skeleton; } return avatar; }
  avatar = null; bones = null;
  scene.traverse(o => { if (!avatar && o.isSkinnedMesh && shown(o) && o.skeleton?.bones?.some(b => b.name === 'upperarm_r')) avatar = o; });
  if (avatar) { bones = {}; for (const b of avatar.skeleton.bones) bones[b.name] = b; bonesOf = avatar.skeleton; }
  return avatar;
}
export const invalidateAvatar = () => { avatar = null; bones = null; };
export const getAvatar = () => findAvatar();

let _cur, _wanted, _pq, _rq, _p0, _p1;
const tmpInit = () => { _cur = new T.V3(); _wanted = new T.V3(); _pq = new T.Quat(); _rq = new T.Quat(); _p0 = new T.V3(); _p1 = new T.V3(); };
function aim(bone, child, want, w) {
  if (!bone || !child || w <= 0.001) return;
  bone.updateWorldMatrix(true, false); child.updateWorldMatrix(true, false);
  _p0.setFromMatrixPosition(bone.matrixWorld); _p1.setFromMatrixPosition(child.matrixWorld);
  _cur.subVectors(_p1, _p0).normalize();
  _wanted.copy(_cur).lerp(want, w).normalize();
  _rq.setFromUnitVectors(_cur, _wanted);
  bone.parent.getWorldQuaternion(_pq);
  // q_local' = pq^-1 * rq * pq * q_local
  bone.quaternion.premultiply(_pq).premultiply(_rq).premultiply(_pq.invert());
  bone.updateMatrixWorld(true);
}
function twist(bone, ang) {
  if (!bone) return;
  bone.updateWorldMatrix(true, false);
  _rq.setFromAxisAngle(new T.V3(0, 1, 0), ang);
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.premultiply(_pq).premultiply(_rq).premultiply(_pq.invert());
  bone.updateMatrixWorld(true);
}
const ease = f => f < 0.35 ? (f / 0.35) ** 0.6 : f < 0.6 ? 1 : 1 - ((f - 0.6) / 0.4) ** 1.5;
const smoothstep = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
// Orientation des os : le squelette a ses os « _l » du cote GAUCHE du personnage (verifie sur le modele).
const dirv = (d, fw, up, lf) => new T.V3(d.x * fw + d.z * lf, up, d.z * fw - d.x * lf).normalize();   // lf > 0 : vers la gauche
function poseAttack() {
  if (!atk || P.defeated || !findAvatar()) return;
  const c = atk.c, f = clamp(atk.t / c.dur, 0, 1), w = ease(f), b = bones, d = atk.dir;
  const arm = (side, upDir, loDir, k = w) => {
    const L = side === 'l';
    aim(b[L ? 'upperarm_l' : 'upperarm_r'], b[L ? 'lowerarm_l' : 'lowerarm_r'], upDir, k);
    aim(b[L ? 'lowerarm_l' : 'lowerarm_r'], b[L ? 'hand_l' : 'hand_r'], loDir || upDir, k);
  };
  const leg = (side, thigh, shin, foot, k = w) => {
    const L = side === 'l';
    aim(b[L ? 'upperleg_l' : 'upperleg_r'], b[L ? 'lowerleg_l' : 'lowerleg_r'], thigh, k);
    aim(b[L ? 'lowerleg_l' : 'lowerleg_r'], b[L ? 'foot_l' : 'foot_r'], shin || thigh, k);
  };
  switch (c.name) {
    case 'jab': case 'cross': {
      const r = c.name === 'jab', tw = (r ? 1 : -1) * 0.55 * w;
      twist(b.spine_02, tw * 0.6); twist(b.spine_03, tw * 0.5);
      const F = dirv(d, 1, 0.08, 0);
      arm(r ? 'r' : 'l', F, F);
      arm(r ? 'l' : 'r', dirv(d, 0.5, -0.25, 0), dirv(d, 0.35, 0.85, 0), w * 0.7);   // garde
      break;
    }
    case 'hook': {                       // crochet : le coude part sur le cote, l'avant-bras balaie vers l'interieur
      const s = smoothstep(f / 0.45);
      twist(b.spine_02, 0.55 * w * (0.4 + 0.6 * s)); twist(b.spine_03, 0.5 * w);
      arm('r', dirv(d, 0.55 + 0.25 * s, 0.05, -0.85 + 0.55 * s), dirv(d, 0.55, 0.12, -0.25 + 1.0 * s));
      arm('l', dirv(d, 0.5, -0.25, 0), dirv(d, 0.35, 0.85, 0), w * 0.7);
      break;
    }
    case 'knee': {                       // genou releve, les mains agrippent l'adversaire
      leg('r', dirv(d, 0.5, 0.9, -0.08), dirv(d, 0.05, -1, -0.05));
      arm('l', dirv(d, 0.75, -0.05, 0.3), dirv(d, 0.9, 0.15, 0.1), w * 0.8);
      arm('r', dirv(d, 0.75, -0.05, -0.3), dirv(d, 0.9, 0.15, -0.1), w * 0.8);
      twist(b.spine_02, -0.12 * w);
      break;
    }
    case 'kick': {                       // coup de pied tournant : jambe gauche, bras ecartes
      twist(b.spine_02, 0.5 * w); twist(b.spine_03, 0.25 * w);
      const K = dirv(d, 1, 0.32, -0.15);
      leg('l', K, K);
      arm('l', dirv(d, -0.1, 0.12, 0.95), dirv(d, -0.2, 0.1, 0.95), w * 0.65);
      arm('r', dirv(d, 0.2, 0.1, -0.95), dirv(d, 0.3, 0.1, -0.95), w * 0.65);
      break;
    }
    case 'uppercut': {                   // uppercut : le poing part du bas et monte
      const s = smoothstep(f / 0.5);
      twist(b.spine_02, -0.5 * w); twist(b.spine_03, -0.35 * w);
      arm('l', dirv(d, 0.55, -0.55 + 1.55 * s, 0.12), dirv(d, 0.25, -0.1 + 1.1 * s, 0.1));
      arm('r', dirv(d, 0.5, -0.2, -0.2), dirv(d, 0.35, 0.85, 0), w * 0.65);
      break;
    }
  }
}
// Poses partagees (toiles des deux mains, voir game/webs.js) : appliquees avant la pose d'attaque, qui garde la priorite.
const poseHooks = [];
export const addPose = fn => { poseHooks.push(fn); };
export function rig() { return findAvatar() && bones ? { bones, aim, twist } : null; }

export const attacking = () => !!atk;
export function dispose() {
  removeEventListener('keydown', onKey, true); removeEventListener('keyup', onKeyUp, true);
  sv().beforeRender = null;
}
