// SPIDERMAN : deux toiles, une par main.
//   Clic gauche maintenu = toile de la main gauche, clic droit maintenu = toile de la main droite
//   (tactile : boutons TOILE G / TOILE D maintenus). La toile part exactement vers le curseur central.
//   - Surface accrochable visee : la toile s'accroche a ce point precis et reste tendue tant que le bouton est tenu.
//   - Rien d'accrochable (vide, vitre, trop pres/loin/bas) : la toile part dans le vide, ne s'accroche a rien.
//   - Les deux mains peuvent tenir une toile en meme temps ; la plus recente guide le balancement,
//     l'autre ajoute une corde souple. Lacher un bouton detache sa toile.
// La physique du balancement est celle du jeu (une accroche « principale ») ; ce module choisit quand et ou
// accrocher (hooks installes par tools/patch_game.py : window.__sv.eng et window.__sv.webs).
import { sv, el } from './util.js';
import * as Cb from './combat.js';
import { sfx } from './sfx.js';

const HAND = 1.28;          // hauteur de la main au-dessus des pieds
const MIN_DIST = 4.3;       // sous cette distance le jeu relache la toile
const MIN_RISE = 1.15;      // le point doit rester au-dessus de la main (le jeu relache sous 0,95)
const MAX_DIST = 118;
const FLY = 0.085;          // duree visible d'un tir a vide (le fil du jeu « accrocherait » apres 0,1 s)
const MISS_FAR = 70;        // distance affichee d'un tir dans le vide
const PENDING_MAX = 0.45;   // depart au sol : attente maximale du decollage
const GROUND_DELAY = 0.05;  // le saut part avant la toile
const POSE_HOLD = 0.3;      // duree de la pose de lancer apres un tir
const SEC_ACC = 260, SEC_K = 22, SEC_REEL = 7;

const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const mk = (key, hand, d) => ({ key, hand, d, held: false, state: 'idle', t: 0, target: null, anchor: null, fake: null, aimPt: null, len: 0, primary: false, w: 0, hold: 0, ground: false });
const S = { L: mk('L', 1, 0), R: mk('R', -1, 1) };   // hand = +1 : main gauche (premier fil du jeu), -1 : main droite
const slots = [S.L, S.R];
let prevGrip = false, reseted = false, lastPose = 0;
const delta = [null, null];                           // decalage poignet cause par la pose de lancer
const eng = () => sv().eng;
const V3 = (x, y, z) => new (sv().T.V3)(x, y, z);
const live = s => s.state === 'attached' || s.state === 'pending';
const other = s => (s === S.L ? S.R : S.L);
const playing = () => !!window.__svPlaying?.();
const airMode = m => m === 'air' || m === 'jump' || m === 'swing';
const groundMode = m => m === 'ground' || m === 'land';

function hand(out) {
  const p = eng().pos;
  return out ? out.set(p.x, p.y + HAND, p.z) : V3(p.x, p.y + HAND, p.z);
}
function probeNow() { try { return sv().probe(); } catch { return { state: 'none' }; } }

/* ---------- Appui / relachement ---------- */
export function press(key) {
  const s = S[key];
  if (!s || s.held) return;
  s.held = true; s.t = 0;
  if (!eng() || !sv().T || !playing() || Cb.P.defeated) { s.state = 'spent'; return; }
  const pr = probeNow(), m = eng().act.mode;
  if (pr.state === 'ok' && pr.point && (airMode(m) || groundMode(m))) {
    s.state = 'pending'; s.target = V3(pr.point.x, pr.point.y, pr.point.z); s.aimPt = s.target;
    s.ground = groundMode(m); s.hold = POSE_HOLD;
    sfx('web');
  } else miss(s, pr);
}
export function release(key) {
  const s = S[key];
  if (!s || !s.held) return;
  s.held = false;
  if (s.state === 'attached' || s.state === 'pending') { s.state = 'idle'; s.primary = false; s.anchor = null; s.target = null; }
  else if (s.state === 'spent') s.state = 'idle';
}
function releaseAll() { for (const k of ['L', 'R']) release(k); }

/* Tir a vide ou sur une surface sans prise : le fil part, ne s'accroche a rien. */
function miss(s, pr) {
  const r = sv().ray?.();
  let p;
  if (pr && pr.point && pr.dist < MISS_FAR + 20) p = V3(pr.point.x, pr.point.y, pr.point.z);
  else if (r) p = V3(r.o.x + r.d.x * (MISS_FAR + 6), r.o.y + r.d.y * (MISS_FAR + 6), r.o.z + r.d.z * (MISS_FAR + 6));
  else { const y = eng().ctl.yaw; p = V3(eng().pos.x + Math.sin(y) * MISS_FAR, eng().pos.y + 20, eng().pos.z + Math.cos(y) * MISS_FAR); }
  s.state = 'fly'; s.t = 0; s.fake = p; s.aimPt = p; s.target = null; s.primary = false; s.anchor = null; s.hold = POSE_HOLD;
  sfx('whoosh');
}
function spent(s) { s.state = s.held ? 'spent' : 'idle'; s.primary = false; s.anchor = null; s.target = null; }
function cutAll() {
  for (const s of slots) if (s.state !== 'idle') spent(s);
  const e = eng(); if (e?.act.anchor) e.web.release();
}

/* ---------- Entrees synthetiques du jeu : « grip » = au moins une toile en cours ---------- */
function input(a) {
  if (a.jumpDown || a.dive) for (const s of slots) if (live(s)) spent(s);   // saut / plongeon : toutes les toiles lachent
  const g = live(S.L) || live(S.R);
  const out = { grip: g, gripDown: g && !prevGrip, gripUp: !g && prevGrip };
  prevGrip = g;
  return out;
}

/* ---------- Avant chaque pas du controleur : accrochage ---------- */
function validTarget(h, t) {
  const dx = t.x - h.x, dy = t.y - h.y, dz = t.z - h.z, d = Math.hypot(dx, dy, dz);
  return d >= MIN_DIST && d <= MAX_DIST && dy >= MIN_RISE;
}
function heading(h, t) {
  const v = V3(t.x - h.x, 0, t.z - h.z);
  if (v.lengthSq() < 1e-6) { const y = eng().ctl.yaw; v.set(Math.sin(y), 0, Math.cos(y)); }
  return v.normalize();
}
/* Accroche le moteur a ce point (la toile « principale » du jeu) */
function bind(s, point) {
  const e = eng(), h = hand();
  if (!validTarget(h, point)) return false;
  if (!e.web.exact(point.clone(), heading(h, point))) return false;
  if (e.act.mode !== 'swing') e.mode('swing');        // en plein balancement on garde l'age du mouvement (qualite du lacher)
  e.moves.restore();
  e.act.hand = s.hand;
  s.anchor = e.act.anchor; s.primary = true; s.len = h.distanceTo(s.anchor);
  return true;
}
function attach(s) {
  const o = other(s), oAnchor = o.state === 'attached' ? o.anchor : null;
  if (!bind(s, s.target)) return miss(s, { point: s.target, dist: 0 });
  s.state = 'attached';
  if (o.state === 'attached') {              // l'ancienne toile devient la corde secondaire
    o.primary = false; o.anchor = oAnchor; o.len = Math.min(o.len, hand().distanceTo(oAnchor));
  }
}
function pre(dt) {
  const e = eng(); if (!e) return;
  hookReset();
  if (Cb.P.defeated && slots.some(live)) cutAll();
  // la toile principale a ete lachee par le joueur : l'autre prend le relais sans a-coup
  if (!slots.some(s => s.state === 'attached' && s.primary)) {
    const o = slots.find(s => s.state === 'attached');
    if (o && !bind(o, o.anchor)) spent(o);
  }
  const m = e.act.mode, airborne = airMode(m) && !e.wall.on;
  for (const s of slots) {
    if (s.state === 'pending') {
      s.t += dt;
      if (airborne && s.t >= (s.ground ? GROUND_DELAY : 0)) attach(s);
      else if (s.t > PENDING_MAX) miss(s, { point: s.target, dist: 0 });
    } else if (s.state === 'fly') {
      s.t += dt;
      if (s.t >= FLY) { s.state = s.held ? 'spent' : 'idle'; s.fake = null; }
    }
  }
}

/* ---------- Apres chaque pas : synchronisation avec le moteur, corde secondaire ---------- */
function post(dt) {
  const e = eng(); if (!e) return;
  const act = e.act, m = act.mode;
  if (groundMode(m)) {                              // on touche le sol : les toiles lachent
    for (const s of slots) if (s.state === 'attached') spent(s);
    if (act.anchor) e.web.release();
    return;
  }
  const prim = slots.find(s => s.state === 'attached' && s.primary), sec = slots.find(s => s.state === 'attached' && !s.primary);
  if (prim && !act.anchor) {                        // le moteur a lache (corde trop courte, masquee, tete cognee...)
    spent(prim);
    if (sec && !bind(sec, sec.anchor)) spent(sec);
    return;
  }
  if (prim) act.hand = prim.hand;
  else if (act.anchor && !slots.some(live)) e.web.release();   // accroche orpheline
  if (sec && sec.state === 'attached') secondary(sec, dt);
}
/* Corde secondaire : ne peut que raccourcir, retient le joueur sans a-coup (la collision reste celle du jeu). */
const _h = { x: 0, y: 0, z: 0 };
function secondary(s, dt) {
  const e = eng(), p = e.pos, v = e.vel, a = s.anchor;
  _h.x = p.x; _h.y = p.y + HAND; _h.z = p.z;
  const dx = a.x - _h.x, dy = a.y - _h.y, dz = a.z - _h.z, len = Math.hypot(dx, dy, dz);
  if (len < MIN_DIST - 0.5 || dy < 0.4 || e.geo.occluded(_h, a)) return spent(s);
  if (len < s.len) s.len = len;
  else if (v.x * dx + v.y * dy + v.z * dz > 0 && v.length() > 10) s.len = Math.max(MIN_DIST, s.len - SEC_REEL * dt);
  const over = len - s.len;
  if (over > 0.02) {
    const ux = dx / len, uy = dy / len, uz = dz / len, vr = v.x * ux + v.y * uy + v.z * uz;
    if (vr < 0) { const k = -vr * Math.min(1, dt * 10); v.x += ux * k; v.y += uy * k; v.z += uz * k; }
    const pull = Math.min(SEC_ACC * dt, over * SEC_K * dt);
    v.x += ux * pull; v.y += uy * pull; v.z += uz * pull;
    const sp = v.length(); if (sp > 114) v.multiplyScalar(114 / sp);
  }
}

/* ---------- Rendu : points d'accroche des deux fils du jeu (0 = main gauche, 1 = main droite) ---------- */
function strand(d) {
  const s = slots[d];
  if (s.state === 'attached') return s.primary ? (eng()?.act.anchor || s.anchor) : s.anchor;
  if (s.state === 'pending') return s.target;
  if (s.state === 'fly') return s.fake;
  return null;
}
function wrist(d, gw) {
  const q = delta[d];
  if (!q || (q.x === 0 && q.y === 0 && q.z === 0)) return gw;
  return (wrist._o ||= [V3(), V3()])[d].copy(gw).add(q);
}

/* ---------- Pose des bras (appliquee juste avant le rendu, comme les coups) ---------- */
const smooth = x => x * x * (3 - 2 * x);
function pose() {
  const now = performance.now(), dt = Math.min(0.05, Math.max(0, (now - (lastPose || now)) / 1000)); lastPose = now;
  const r = Cb.rig();
  for (const s of slots) {
    const livePose = s.state === 'pending' || (s.state === 'attached' && !s.primary) || s.hold > 0 || s.state === 'fly';
    if (s.hold > 0 && !(s.state === 'pending' || (s.state === 'attached' && !s.primary))) s.hold -= dt;
    s.w += ((livePose ? 1 : 0) - s.w) * Math.min(1, dt * (livePose ? 22 : 9));
    if (s.w < 0.015) { s.w = 0; if (!livePose) s.aimPt = null; }
    const q = delta[s.d] || (delta[s.d] = V3());
    q.set(0, 0, 0);
    if (!r || s.w <= 0 || !s.aimPt || Cb.P.defeated) continue;
    const { bones: b, aim } = r, L = s.hand === 1;
    const up = b[L ? 'upperarm_l' : 'upperarm_r'], lo = b[L ? 'lowerarm_l' : 'lowerarm_r'], ha = b[L ? 'hand_l' : 'hand_r'];
    if (!up || !lo || !ha) continue;
    const pt = s.state === 'attached' && !s.primary ? s.anchor : s.aimPt;
    ha.updateWorldMatrix(true, false);
    const before = V3().setFromMatrixPosition(ha.matrixWorld);
    const dir = V3(pt.x - before.x, pt.y - before.y, pt.z - before.z).normalize();
    const w = smooth(Math.min(1, s.w));
    aim(up, lo, dir, w); aim(lo, ha, dir, w);
    ha.updateWorldMatrix(true, false);
    q.setFromMatrixPosition(ha.matrixWorld).sub(before);
  }
}

/* ---------- Souris : clic gauche / clic droit maintenus (pointeur verrouille par le jeu) ---------- */
const keyOf = b => (b === 0 ? 'L' : b === 2 ? 'R' : null);
addEventListener('mousedown', e => {
  const k = keyOf(e.button);
  if (!k || !document.pointerLockElement || !playing()) return;
  e.preventDefault(); press(k);
}, true);
addEventListener('mouseup', e => { const k = keyOf(e.button); if (k) release(k); }, true);
addEventListener('contextmenu', e => { if (document.pointerLockElement || e.target?.id === 'scene' || playing()) e.preventDefault(); }, true);
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) releaseAll(); });

/* ---------- Boutons tactiles ---------- */
let btns = null;
function buildTouch() {
  const make = (key, label) => {
    const b = el('button', { class: 'sv-wb ' + key, type: 'button', 'aria-label': 'Toile ' + label }, el('b', { text: '🕸' }), el('small', { text: key === 'L' ? 'TOILE G' : 'TOILE D' }));
    b.addEventListener('pointerdown', ev => {
      ev.preventDefault(); ev.stopPropagation();
      try { b.setPointerCapture(ev.pointerId); } catch {}
      b.classList.add('down'); press(key);
    });
    const up = () => { b.classList.remove('down'); release(key); };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, up);
    b.addEventListener('contextmenu', ev => ev.preventDefault());
    return b;
  };
  btns = { L: make('L', 'gauche'), R: make('R', 'droite') };
  document.body.append(btns.L, btns.R);
}

/* ---------- Affichage : pastilles du curseur, boutons ---------- */
const cross = () => document.getElementById('sv-cross');
function hookReset() {
  const c = sv().ctl;
  if (!c || c.__webReset) return;
  const r0 = c.reset;
  c.reset = function (...a) { cutAll(); return r0.apply(this, a); };
  c.__webReset = true;
}
function tick() {
  requestAnimationFrame(tick);
  const on = playing();
  if (!on && (slots.some(s => s.held || s.state !== 'idle'))) { releaseAll(); for (const s of slots) { s.state = 'idle'; s.primary = false; s.anchor = s.target = s.fake = null; } }
  if (touch && !btns && document.body) buildTouch();
  if (btns) for (const k in btns) btns[k].classList.toggle('on', on);
  const c = cross();
  if (c) {
    c.classList.toggle('l-on', S.L.state === 'attached' || S.L.state === 'pending' || S.L.state === 'fly');
    c.classList.toggle('r-on', S.R.state === 'attached' || S.R.state === 'pending' || S.R.state === 'fly');
    c.classList.toggle('fire', slots.some(s => s.held));
  }
}
requestAnimationFrame(tick);

/* ---------- Branchements ---------- */
Cb.addPose(pose);
const api = {
  input, pre, post, strand, wrist, press, release, cutAll, slots, S,
  state: () => slots.map(s => ({ key: s.key, state: s.state, held: s.held, primary: s.primary, anchor: s.anchor && { x: s.anchor.x, y: s.anchor.y, z: s.anchor.z }, len: s.len })),
};
(window.__sv || (window.__sv = {})).webs = api;
export default api;
