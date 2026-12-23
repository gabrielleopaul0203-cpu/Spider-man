// SPIDERMAN : deux toiles, une par main.
//   Clic gauche maintenu = toile de la main gauche, clic droit maintenu = toile de la main droite
//   (tactile : boutons TOILE G / TOILE D maintenus).
//   - La toile s'accroche au premier point de surface sous le curseur central (mur, toit, rue, sol, objet...)
//     s'il est a portee ; sinon elle part dans le vide.
//   - Une toile accrochee reste accrochee tant que son bouton est tenu. Rien d'autre ne la detache
//     (seules exceptions : une defaite ou une teleportation).
//   - Le moteur du jeu anime le balancement quand l'accroche s'y prete. Sinon (accroche basse ou au sol, coin de
//     batiment, deuxieme toile, atterrissage) c'est la corde de ce module qui tient la toile.
// Hooks installes par tools/patch_game.py : window.__sv.eng et window.__sv.webs.
import { sv, el } from './util.js';
import * as Cb from './combat.js';
import { sfx } from './sfx.js';

const HAND = 1.28;          // hauteur de la main au-dessus des pieds
const MIN_DIST = 4.3;       // le moteur ne balance pas sur une accroche plus proche...
const MIN_RISE = 1.15;      // ...ni sur une accroche qui n'est pas au-dessus de la main
const LEAP_RISE = 6;        // depart au sol : on ne saute que vers une prise nettement plus haute
const LEAP_DIST = 8;
const FLY = 0.085;          // duree visible d'un tir a vide
const MISS_FAR = 70;        // longueur affichee d'un tir dans le vide
const PENDING_MAX = 0.45;   // depart au sol : attente maximale du decollage
const GROUND_DELAY = 0.05;  // le saut part avant la toile
const POSE_HOLD = 0.3;      // duree de la pose de lancer apres un tir
const ROPE_ACC = 260, ROPE_K = 22, ROPE_REEL = 7, SOLO_REEL = 6;
const REBIND = 0.25;        // delai avant de rendre au moteur une accroche qu'il vient de lacher

const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const mk = (key, hand, d) => ({ key, hand, d, held: false, src: null, state: 'idle', t: 0, anchor: null, fake: null, aimPt: null,
  len: 0, order: 0, eng: null, kept: -9, ground: false, w: 0, hold: 0 });
const S = { L: mk('L', 1, 0), R: mk('R', -1, 1) };   // hand = +1 : main gauche (premier fil du jeu), -1 : main droite
const slots = [S.L, S.R];
let prevGrip = false, seq = 0, clock = 0, freeAt = 0, wasAir = false, lastPose = 0;
const delta = [null, null];                           // decalage du poignet cause par la pose du bras

const eng = () => sv().eng;
const V3 = (x, y, z) => new (sv().T.V3)(x, y, z);
const tied = s => s.state === 'attached' || s.state === 'pending';   // toile accrochee (ou en train de l'etre)
const playing = () => !!window.__svPlaying?.();
const AIR = { air: 1, jump: 1, swing: 1 };
const GROUND = { ground: 1, land: 1, swim: 1 };
const airNow = () => { const e = eng(); return !!AIR[e.act.mode] && !e.wall.on; };

/* Portee maximale d'accroche, en metres (amelioration « Portee des toiles » de la boutique). */
export const reach = () => Cb.stats().reach;

function hand(out) {
  const p = eng().pos;
  return out ? out.set(p.x, p.y + HAND, p.z) : V3(p.x, p.y + HAND, p.z);
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const bindable = a => { const h = hand(); return dist(h, a) >= MIN_DIST && a.y - h.y >= MIN_RISE; };
const leapWorthy = a => { const h = hand(); return a.y - h.y >= LEAP_RISE && dist(h, a) >= LEAP_DIST; };
/* La toile que le moteur est en train d'utiliser pour balancer le personnage (ou rien). */
const owner = () => { const a = eng().act.anchor; return a ? slots.find(s => s.state === 'attached' && s.eng === a) : null; };
function probeNow() { try { return sv().probe(); } catch { return { state: 'none' }; } }
function heading(h, t) {
  const v = V3(t.x - h.x, 0, t.z - h.z);
  if (v.lengthSq() < 1e-6) { const y = eng().ctl.yaw; v.set(Math.sin(y), 0, Math.cos(y)); }
  return v.normalize();
}

/* ---------- Appui / relachement ---------- */
export function press(key, src = 'api') {
  const s = S[key];
  if (!s || s.held) return;
  s.held = true; s.src = src; s.t = 0;
  if (!eng() || !sv().T || !playing() || Cb.P.defeated) { s.state = 'spent'; return; }
  const pr = probeNow();
  if (pr.state === 'ok' && pr.point) {
    s.anchor = V3(pr.point.x, pr.point.y, pr.point.z); s.aimPt = s.anchor;
    s.state = 'pending'; s.ground = !airNow(); s.order = ++seq; s.eng = null; s.kept = -9;
    s.len = dist(hand(), s.anchor); s.hold = POSE_HOLD;
    sfx('web');
  } else miss(s, pr);
}
export function release(key) {
  const s = S[key];
  if (!s || !s.held) return;
  s.held = false; s.src = null;
  if (s.state === 'fly') return;                       // le tir a vide termine son animation
  s.state = 'idle'; s.anchor = null; s.eng = null;
}

/* Tir dans le vide (ciel, ou surface hors de portee) : le fil part, ne s'accroche a rien. */
function miss(s, pr) {
  const r = sv().ray?.();
  let p;
  if (r) p = V3(r.o.x + r.d.x * (MISS_FAR + 6), r.o.y + r.d.y * (MISS_FAR + 6), r.o.z + r.d.z * (MISS_FAR + 6));
  else { const y = eng().ctl.yaw; p = V3(eng().pos.x + Math.sin(y) * MISS_FAR, eng().pos.y + 20, eng().pos.z + Math.cos(y) * MISS_FAR); }
  s.state = 'fly'; s.t = 0; s.fake = p; s.aimPt = p; s.anchor = null; s.eng = null; s.hold = POSE_HOLD;
  sfx('whoosh');
}
function cutAll() {
  for (const s of slots) if (s.state !== 'idle') { s.state = s.held ? 'spent' : 'idle'; s.anchor = s.eng = s.fake = null; }
  const e = eng(); if (e?.act.anchor) e.web.release();
}

/* ---------- Entrees synthetiques du jeu : « grip » = le personnage se balance ---------- */
function input() {
  if (!eng()) return {};
  const air = airNow(), held = slots.some(tied);
  // au sol, on ne « saute » que vers une prise nettement plus haute : une toile au sol ne doit pas faire bondir
  const g = slots.some(s => s.state === 'pending' && (air || leapWorthy(s.anchor))) || (air && held);
  const out = { grip: g, gripDown: g && !prevGrip, gripUp: !g && prevGrip };
  prevGrip = g;
  if (air && held) { out.jump = false; out.jumpDown = false; out.dive = false; }   // Espace / plongeon ne detachent rien
  return out;
}

/* ---------- Accrochage ---------- */
/* Donne cette accroche au moteur : c'est lui qui anime le balancement. */
function bind(s) {
  const e = eng();
  if (!e.web.exact(s.anchor.clone(), heading(hand(), s.anchor), true)) return false;
  if (e.act.mode !== 'swing') e.mode('swing');         // en plein balancement on garde l'age du mouvement (qualite du lacher)
  e.moves.restore();
  e.act.hand = s.hand;
  s.eng = e.act.anchor;
  return true;
}
function attach(s) {
  const old = owner();
  s.state = 'attached'; s.eng = null; s.kept = -9;
  s.len = dist(hand(), s.anchor);
  if (airNow() && bindable(s.anchor) && !eng().act.boundary && bind(s) && old && old !== s) {
    old.eng = null; old.len = dist(hand(), old.anchor);   // l'ancienne toile devient la corde secondaire
  }
}
/* Rend au moteur une toile qu'il n'utilise plus, ou le libere d'une accroche que le joueur a lachee. */
function claim() {
  const e = eng(), act = e.act;
  if (!airNow() || owner()) return;
  let next = null;
  if (clock >= freeAt && !act.boundary) for (const s of slots) if (s.state === 'attached' && bindable(s.anchor) && (!next || s.order > next.order)) next = s;
  if (next) bind(next);
  else if (act.anchor && slots.some(tied)) { e.web.release(); if (act.mode === 'swing') e.mode('air'); }
}

function pre(dt) {
  const e = eng(); if (!e) return;
  hookReset(); clock += dt;
  if (Cb.P.defeated) { if (slots.some(s => s.state !== 'idle')) cutAll(); return; }
  for (const s of slots) {
    if (s.state === 'pending') {
      s.t += dt;
      if (airNow()) { if (s.t >= (s.ground ? GROUND_DELAY : 0)) attach(s); }
      else if (!leapWorthy(s.anchor) || s.t > PENDING_MAX) attach(s);   // pas de saut : la toile tient quand meme
    } else if (s.state === 'fly') {
      s.t += dt;
      if (s.t >= FLY) { s.state = s.held ? 'spent' : 'idle'; s.fake = null; }
    }
  }
  claim();
}

/* ---------- Apres chaque pas : le moteur a-t-il lache ? Corde pour les autres toiles ---------- */
function post(dt) {
  const e = eng(); if (!e) return;
  const act = e.act, air = airNow(), own = owner();
  for (const s of slots) if (s.eng && s !== own) {       // le moteur l'a lachee (atterrissage, limite de carte...)
    s.eng = null; freeAt = clock + REBIND;
    if (s.anchor) s.len = dist(hand(), s.anchor);
  }
  // on touche le sol en tenant une prise haute : on repart en balancement
  if (wasAir && GROUND[act.mode]) for (const s of slots) if (s.state === 'attached' && leapWorthy(s.anchor)) { s.state = 'pending'; s.ground = true; s.t = 0; }
  wasAir = air;
  for (const s of slots) {
    if (s.state !== 'attached') continue;
    if (s === own) { act.hand = s.hand; if (clock - s.kept > 0.1) s.len = dist(hand(), s.anchor); }
    else rope(s, dt, air, act.anchor ? 'second' : 'solo');
  }
  if (act.anchor && !own && !slots.some(tied)) e.web.release();   // accroche orpheline
}

/* Corde : retient le personnage (jamais a travers un mur, la collision reste celle du jeu).
   second : deuxieme toile, ne peut que raccourcir. solo : seule toile, longueur fixe, et elle tire doucement vers
   une accroche basse. keep : le moteur allait lacher, longueur fixe. */
function rope(s, dt, air, kind) {
  const e = eng(), p = e.pos, v = e.vel, a = s.anchor;
  const dx = a.x - p.x, dy = a.y - p.y - HAND, dz = a.z - p.z, len = Math.hypot(dx, dy, dz);
  if (!air) { s.len = Math.max(s.len, len); return; }          // au sol la toile se deroule, elle ne retient pas
  if (kind === 'second') {
    if (len < s.len) s.len = len;
    else if (v.x * dx + v.y * dy + v.z * dz > 0 && v.length() > 10) s.len = Math.max(MIN_DIST, s.len - ROPE_REEL * dt);
  } else if (kind === 'solo' && dy < MIN_RISE) s.len = Math.max(3, s.len - SOLO_REEL * dt);
  s.len = Math.max(s.len, len - 6);                            // pas d'accumulation si un mur bloque
  const over = len - s.len;
  if (over <= 0.02 || len < 0.5) return;
  const ux = dx / len, uy = dy / len, uz = dz / len, vr = v.x * ux + v.y * uy + v.z * uz;
  if (vr < 0) { const k = -vr * Math.min(1, dt * 10); v.x += ux * k; v.y += uy * k; v.z += uz * k; }
  const pull = Math.min(ROPE_ACC * dt, over * ROPE_K * dt);
  v.x += ux * pull; v.y += uy * pull; v.z += uz * pull;
  const sp = v.length(); if (sp > 114) v.multiplyScalar(114 / sp);
}

/* Appele par le moteur (patch) quand il allait lacher une toile encore tenue : accroche trop basse ou trop proche,
   coin de batiment... La toile reste. */
function keep(dt, anchor) {
  const s = slots.find(s => s.state === 'attached' && s.eng === anchor);
  if (!s) return false;
  if (clock - s.kept > 0.1) s.len = dist(hand(), anchor);
  s.kept = clock;
  rope(s, dt, true, 'keep');
  return true;
}
/* Appele par le moteur (patch) avant de lacher pour « point cache » ou « tete cognee » : la toile tenue reste. */
const holding = anchor => !!anchor && slots.some(s => s.state === 'attached' && s.eng === anchor);

/* ---------- Rendu : points d'accroche des deux fils du jeu (0 = main gauche, 1 = main droite) ---------- */
function strand(d) {
  const s = slots[d];
  if (tied(s)) return s.anchor;
  if (s.state === 'fly') return s.fake;
  return null;
}
function wrist(d, gw) {
  const q = delta[d];
  if (!q || (q.x === 0 && q.y === 0 && q.z === 0)) return gw;
  return (wrist._o ||= [V3(), V3()])[d].copy(gw).add(q);
}

/* ---------- Pose des bras : chaque bras tenu vise son point d'accroche ---------- */
const smooth = x => x * x * (3 - 2 * x);
function pose() {
  const now = performance.now(), dt = Math.min(0.05, Math.max(0, (now - (lastPose || now)) / 1000)); lastPose = now;
  const r = Cb.rig();
  for (const s of slots) {
    const on = tied(s) || s.state === 'fly' || s.hold > 0;
    if (s.hold > 0) s.hold -= dt;
    s.w += ((on ? 1 : 0) - s.w) * Math.min(1, dt * (on ? 22 : 9));
    if (s.w < 0.015) { s.w = 0; if (!on) s.aimPt = null; }
    const q = delta[s.d] || (delta[s.d] = V3());
    q.set(0, 0, 0);
    const pt = tied(s) ? s.anchor : s.aimPt;
    if (!r || s.w <= 0 || !pt || Cb.P.defeated) continue;
    const { bones: b, aim } = r, L = s.hand === 1;
    const up = b[L ? 'upperarm_l' : 'upperarm_r'], lo = b[L ? 'lowerarm_l' : 'lowerarm_r'], ha = b[L ? 'hand_l' : 'hand_r'];
    if (!up || !lo || !ha) continue;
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
const BIT = { L: 1, R: 2 };
// Pointeur libere (Echap, fenetre quittee) : un relachement a pu se perdre, l'etat reel des boutons fait foi.
function reconcile(e) {
  if (document.pointerLockElement) return;
  for (const s of slots) if (s.held && s.src === 'mouse' && !(e.buttons & BIT[s.key])) release(s.key);
}
addEventListener('mousedown', e => {
  reconcile(e);
  const k = keyOf(e.button);
  if (!k || !document.pointerLockElement || !playing()) return;
  e.preventDefault();
  if (S[k].held && S[k].src === 'mouse') release(k);   // relachement manque
  press(k, 'mouse');
}, true);
// seul le relachement du meme bouton, sur une toile lancee a la souris, la detache (les faux evenements souris
// emis par un ecran tactile ne touchent pas aux toiles tactiles)
addEventListener('mouseup', e => { const k = keyOf(e.button); if (k && S[k].src === 'mouse') release(k); reconcile(e); }, true);
addEventListener('mousemove', reconcile, true);
addEventListener('contextmenu', e => { if (document.pointerLockElement || e.target?.id === 'scene' || playing()) e.preventDefault(); }, true);

/* ---------- Boutons tactiles ---------- */
let btns = null;
const fingers = new Map();   // pointerId -> 'L' | 'R' : seul le doigt qui a appuye detache sa toile
function fingerUp(ev) {
  const key = fingers.get(ev.pointerId);
  if (!key) return;
  fingers.delete(ev.pointerId);
  if ([...fingers.values()].includes(key)) return;
  btns?.[key].classList.remove('down');
  if (S[key].src === 'touch') release(key);
}
addEventListener('pointerup', fingerUp, true);
addEventListener('pointercancel', fingerUp, true);
// filet de securite : plus aucun doigt sur l'ecran = plus aucune toile tactile (un doigt « perdu » ne reste pas coince)
function allFingersUp(ev) {
  if (ev.touches?.length) return;
  fingers.clear();
  for (const s of slots) { btns?.[s.key].classList.remove('down'); if (s.src === 'touch') release(s.key); }
}
addEventListener('touchend', allFingersUp, true);
addEventListener('touchcancel', allFingersUp, true);
function buildTouch() {
  const make = (key, label) => {
    const b = el('button', { class: 'sv-wb ' + key, type: 'button', 'aria-label': 'Toile ' + label }, el('b', { text: '🕸' }), el('small', { text: key === 'L' ? 'TOILE G' : 'TOILE D' }));
    b.addEventListener('pointerdown', ev => {
      ev.preventDefault(); ev.stopPropagation();
      try { b.setPointerCapture(ev.pointerId); } catch {}
      fingers.set(ev.pointerId, key); b.classList.add('down');
      press(key, 'touch');
    });
    b.addEventListener('pointerup', fingerUp);
    b.addEventListener('pointercancel', fingerUp);
    b.addEventListener('touchstart', ev => ev.preventDefault(), { passive: false });   // pas d'appui long systeme (il annule le doigt)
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
  if (touch && !btns && document.body) buildTouch();
  if (btns) for (const k in btns) btns[k].classList.toggle('on', on || S[k].held);   // un bouton tenu reste affiche
  const c = cross();
  if (c) {
    c.classList.toggle('l-on', tied(S.L) || S.L.state === 'fly');
    c.classList.toggle('r-on', tied(S.R) || S.R.state === 'fly');
    c.classList.toggle('fire', slots.some(s => s.held));
  }
}
requestAnimationFrame(tick);

/* ---------- Branchements ---------- */
Cb.addPose(pose);
const api = {
  input, pre, post, strand, wrist, press, release, cutAll, keep, holding, reach, slots, S,
  state: () => slots.map(s => ({ key: s.key, state: s.state, held: s.held, engine: !!s.eng && s.eng === eng()?.act.anchor, anchor: s.anchor && { x: s.anchor.x, y: s.anchor.y, z: s.anchor.z }, len: s.len })),
};
const g = window.__sv || (window.__sv = {});
g.webs = api;
g.reach = reach;
export default api;
