// SPIDERMAN : deux toiles, une par main — ÉQUILIBRE toiles6.
// Physique de balancement = celle de toiles5 (native, « nickel » selon
// Léo-Paul, surtout en longue portée). Visée/mains/contrôles = NOTRE système
// clic gauche / clic droit : la toile va EXACTEMENT au point visé au moment
// du tir, et ce point ne change JAMAIS tant que le clic est tenu (toiles5
// laissait le moteur choisir/changer le point : rejeté). Pas de retour à la
// corde maison raide de toiles4, pas de contrôles de l'ancien jeu (Espace =
// saut seulement, aucune toile ; E désactivé ; zip/corner/ironwork coupés).
//
// Retour de Léo-Paul après toiles4 : « la toile n'est pas en accord avec mes
// balancements, c'est pas fluide, c'est en ligne droite, très mal fait ».
// Cause : notre couche court-circuitait le moteur du jeu d'origine
// (Swingverse, qu'il avait trouvé « nickel ») :
//   - accroche forcée au point exact visé, souvent bas / à hauteur égale /
//     très loin : le pendule natif refuse ces prises (axis.y < .95), donc
//   - une corde maison raide (ressort 260 m/s²) prenait le relais et tirait
//     en ligne droite, sans l'aide des jambes, sans steering, sans élan ;
//   - départ au sol = vitesse posée à la main vers l'ancre (ligne droite) ;
//   - remontée rapide = position téléportée le long de la corde ;
//   - fil coloré = cylindre droit dessiné par nous, pose des bras sautée.
//
// Maintenant on ne fait plus que traduire les clics en « grip » natif, comme
// la touche E de l'original, et le moteur fait tout le reste, dans son ordre :
//   saut au sol (jump grip) -> accroche (attach natif, ou point visé s'il
//   convient au pendule) -> balancement (strand.swing : aide des jambes,
//   steering, enroulement, tension) -> lâcher (launch : élan + follow-through)
//   -> pose du corps et fil (fiber) synchronisés par le moteur.
// Les modes n'ajoutent que leur bonus, sans toucher à la physique :
//   longue = classique, portée 600 m, remontée =
//   enroulement natif accéléré (reelIn), élastique = boost après le launch
//   natif, automatique = balancement sans bouton (toiles29), double = une toile native + le second
//   fil natif en visuel. Filet/parachute inchangés (pas des balancements).
// Hooks installés par tools/patch_game.py : window.__sv.eng / .webs.
import { sv, el } from './util.js';
import * as Cb from './combat.js';
import { sfx } from './sfx.js';
import { getMode, modeById, flashMsg } from './modes.js';

const HAND = 1.28;          // hauteur de la main au-dessus des pieds
const POSE_HOLD = 0.3;
const ROPE_MODES = { classic: 1, zip: 1, elastic: 1, longue: 1, double: 1, auto: 1 };

const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const mk = (key, hand, d) => ({ key, hand, d, held: false, src: null, state: 'idle',
  candidate: null, mode: 'classic', order: 0, shotAt: 0, linked: false, hold: 0 });
const S = { L: mk('L', 1, 0), R: mk('R', -1, 1) };   // hand = +1 gauche, -1 droite (convention moteur)
const slots = [S.L, S.R];
let seq = 0, clock = 0, slowUntil = -9;
let attachedSlot = null;      // main dont la toile native est accrochée
let doubleAnchor2 = null;     // 2e fil visuel de la double toile (physique = 1 toile native)
let boostPending = null;      // élastique : durée tenue, boost après le launch natif
let leapPending = null;       // bond B manette (toiles13) : boost après le launch natif
const nets = [];              // filets trampoline actifs {x,y,z,age,mesh}

const eng = () => sv().eng;
const V3 = (x, y, z) => new (sv().T.V3)(x, y, z);
const playing = () => !!window.__svPlaying?.();
const AIR = { air: 1, jump: 1, swing: 1 };
const airNow = () => { const e = eng(); return !!AIR[e.act.mode] && !e.wall.on; };
const ropeHeld = () => slots.filter(s => s.held && ROPE_MODES[s.mode]);
/* La main qui compte : la dernière pressée parmi les toiles tenues. */
const activeSlot = () => ropeHeld().sort((a, b) => b.order - a.order)[0] || null;
const tied = s => !!eng()?.act.anchor && (s === attachedSlot ||
  (s.mode === 'double' && s.held && attachedSlot?.mode === 'double'));

/* Portée d'accroche affichée/visée : 140 de base, 600 en longue portée.
   Le point accroché est le point EXACT visé (candidate verrouillée au tir),
   y compris à 600 m en longue. pickScale ne sert plus : le moteur ne choisit
   plus jamais le point, donc rien à mettre à l'échelle. */
export const reach = () => (getMode().id === 'longue' ? 600 : Cb.stats().reach);
export function pickScale() { return { run: 1, width: 1, lift: 1, reach: 1 }; }
/* Ancre verrouillée : une toile tenue avec un point visé. Le bundle s'en sert
   pour interdire approach/guide/wall-enter de voler ou déplacer le point. */
export const locked = () => !!activeSlot()?.candidate;
/* Le pendule natif refuse les prises basses/à hauteur égale/masquées
   (axis.y < .95) et lâche + ré-accroche ailleurs : c'est le « point qui
   change quand je me déplace ». Avec NOTRE point verrouillé, on l'autorise
   tant qu'il reste physiquement balançable (pas collé, pas très en dessous) :
   même pendule natif, juste pas de rejet du point choisi par le joueur. */
export function fixedSwing(dist, rise) {
  // toiles22 (demande Léo-Paul) : tirer où on veut, même vers le bas.
  // Aucune limite de hauteur : ancre sous le joueur (sol, toit, mur en
  // dessous) acceptée tant qu'elle n'est pas collée à la main.
  return locked() && dist >= 0.8;
}
export const forcedHand = () => activeSlot()?.hand || 0;
/* Couleur du fil natif (fiber) selon le mode ; classique = couleur du jeu. */
export function tint() {
  const s = activeSlot();
  if (!s || s.mode === 'classic') return null;
  const hex = modeById(s.mode).color;
  const n = parseInt(hex.slice(1), 16);
  // Élastique (toiles10) : la couleur s'intensifie avec le temps de tension,
  // on voit le lance-pierre se charger — visuel seulement, physique intacte.
  const k = s.mode === 'elastic' && tied(s)
    ? 1.5 + Math.min(1.3, Math.max(0, clock - s.shotAt) * 0.8) : 1.35;
  return [((n >> 16) & 255) / 255 * k, ((n >> 8) & 255) / 255 * k, (n & 255) / 255 * k];
}

function hand() {
  const p = eng().pos;
  return V3(p.x, p.y + HAND, p.z);
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function probeNow() { try { return sv().probe(); } catch { return { state: 'none' }; } }

/* ---------- Entrées synthétiques : le « grip » natif, rien d'autre ----------
   Le moteur lit grip/gripDown/gripUp chaque pas. On lui présente exactement
   ce que la touche E de l'original lui présentait : tenu tant qu'une toile
   est tenue, un front montant à l'appui, un front descendant au lâcher.
   Changer de main en plein balancement = lâcher + re-tirer (launch natif
   avec élan, puis nouvelle accroche), comme alterner les toiles. */
const gripQueue = [];
let gripNow = false;
function queueGrip(down, up) { gripQueue.push({ grip: down, gripDown: down && !up, gripUp: !!up }); }
function input() {
  if (gripQueue.length) {
    const q = gripQueue.shift();
    gripNow = q.grip;
    return q;
  }
  return { grip: gripNow, gripDown: false, gripUp: false };
}

/* ---------- Appui / relâchement ---------- */
export function press(key, src = 'api', opts = {}) {
  const s = S[key];
  if (!s || s.held) return;
  if (src !== 'auto') autoInterrupt();   // un appui manuel reprend la main sur l'auto
  s.held = true; s.src = src; s.shotAt = clock; s.order = ++seq;
  s.mode = opts.mode || getMode().id;
  s.linked = !!opts.linked;   // double toile : la main liée n'a pas de bouton physique
  if (!eng() || !sv().T || !playing() || Cb.P.defeated) { s.state = 'spent'; return; }
  if (s.mode === 'double' && !opts.linked) {
    const other = key === 'L' ? 'R' : 'L';
    if (!S[other].held) press(other, src, { mode: 'double', linked: true });
  }
  if (s.mode === 'para') {           // parachute : pas de toile, on freine/plane tant que tenu
    s.state = 'para'; s.candidate = null; s.hold = POSE_HOLD;
    sfx('whoosh'); sv().crossPulse?.(); return;
  }
  const pr = opts.candidate ? { state: 'ok', point: opts.candidate } : probeNow();
  if (s.mode === 'filet') {          // filet trampoline : plateforme horizontale, pas d'accroche
    placeNet(pr); s.state = 'spent'; s.candidate = null; s.hold = POSE_HOLD;
    sfx('web'); sv().crossPulse?.(); return;
  }
  // Point EXACT visé, verrouillé pour tout le maintien du clic. Il ne sera
  // jamais resélectionné ni déplacé par le moteur (cast ci-dessous).
  // toiles8 (demande Léo-Paul) : AUCUNE toile dans les airs. Si le rayon ne
  // touche aucune surface à portée (ciel/eau = 'none', trop loin = 'far'),
  // la toile est perdue : pas d'ancre virtuelle, pas de grip, pas de swing.
  if (pr.state !== 'ok' || !pr.point) {
    s.state = 'spent'; s.candidate = null; s.hold = POSE_HOLD;
    sfx('web'); sv().crossPulse?.(); return;
  }
  s.candidate = V3(pr.point.x, pr.point.y, pr.point.z);
  if (s.mode === 'double' && !opts.linked) {
    // 2e fil visuel : point fixe lui aussi, écarté latéralement du point visé
    // dès le tir (physique = une toile native, fluidité d'abord).
    const y = eng().ctl.yaw;
    doubleAnchor2 = V3(s.candidate.x + Math.cos(y) * 2.8, s.candidate.y,
                       s.candidate.z - Math.sin(y) * 2.8);
  }
  s.state = 'held'; s.hold = POSE_HOLD;
  const others = ropeHeld().filter(o => o !== s);
  if (!gripNow && !gripQueue.some(q => q.grip)) queueGrip(true);   // premier appui : gripDown natif
  else if (others.length && s.mode !== 'double' && eng().act.anchor) {  // changement de main en plein vol
    queueGrip(false, true);                            // launch natif (élan + follow-through)
    queueGrip(true);                                   // puis nouvelle accroche, autre main
  }
  sfx('web');
  sv().crossPulse?.();   // pulse du viseur à chaque tir, même si l'autre toile est déjà tenue
}
export function release(key, opts = {}) {
  const s = S[key];
  if (!s || !s.held) return;
  const wasRope = !!ROPE_MODES[s.mode];
  const wasAttached = tied(s);
  s.held = false; s.src = null; s.linked = false; s.state = 'idle'; s.candidate = null;
  hideVisual(s);
  if (s.mode === 'double' && !opts.linked) {
    const other = S[key === 'L' ? 'R' : 'L'];
    if (other.held && other.mode === 'double') release(other.key, { linked: true });
  }
  if (!wasRope) return;
  if (wasAttached && ropeHeld().length && s.mode !== 'double') {
    // La main accrochée lâche mais l'autre tient encore sa toile : launch
    // natif puis ré-accroche au point verrouillé de l'autre main.
    queueGrip(false, true); queueGrip(true); attachedSlot = null;
  }
  if (!ropeHeld().length) {
    queueGrip(false, true);          // gripUp natif : le moteur lance (launch)
    if (s.mode === 'elastic' && wasAttached)
      boostPending = Math.max(0, clock - s.shotAt);   // boost APRÈS le launch, dans post()
    attachedSlot = null; doubleAnchor2 = null;
  }
}
/* Bond B manette (toiles13, demande Léo-Paul) : toile tenue + B = on lâche
   la/les toile(s) et on est projeté en l'air, comme un bond depuis le
   balancement. Le launch natif part d'abord (gripUp), le boost s'ajoute
   après dans post(), jamais pendant que la corde tire. Valeurs : +16 m/s
   vers le haut (plancher vy 15 m/s, plafond 34), +8 à 18 m/s vers l'avant
   (direction du vol, ou regard si quasi à l'arrêt), plafond total 95 m/s.
   Élastique : pas de double boost absurde — le boost élastique est remplacé
   par un supplément plafonné (+18 max) intégré au bond, plafond 110 m/s.
   Sans toile corde tenue : false, B garde son plongeon natif. Aucun cooldown.
   Pas d'équivalent clavier (E = spider-sense) : clavier inchangé. */
export const ropeHeldNow = () => ropeHeld().length > 0;
export function leap() {
  const held = ropeHeld();
  if (!held.length || !eng()) return false;
  const elastic = held.find(s => s.mode === 'elastic' && tied(s));
  const elasticExtra = elastic
    ? Math.min(18, (30 + Math.min(50, Math.max(0, clock - elastic.shotAt) * 26)) * 0.25) : 0;
  for (const s of [...held]) release(s.key);
  boostPending = null;               // le bond remplace le boost élastique
  leapPending = { elasticExtra };
  if (!eng().act.anchor) applyLeap(); // pas accrochée : bond immédiat
  return true;
}
function applyLeap() {
  const extra = leapPending?.elasticExtra || 0;
  leapPending = null;
  const e = eng(), v = e.vel;
  const hs = Math.hypot(v.x, v.z);
  let fx, fz;
  if (hs > 3) { fx = v.x / hs; fz = v.z / hs; }
  else { const y = e.ctl.yaw; fx = Math.sin(y); fz = Math.cos(y); }
  const fwd = 8 + Math.min(10, hs * 0.25) + extra;
  v.x += fx * fwd; v.z += fz * fwd;
  v.y = Math.min(34, Math.max(v.y + 16 + extra * 0.4, 15));
  const cap = extra ? 110 : 95, total = v.length();
  if (total > cap) v.multiplyScalar(cap / total);
  flashMsg('🕸️ Bond !');
  sfx('whoosh');
}
/* Élastique (toiles10, « encore plus élastiques ») : gros boost lance-pierre
   par-dessus le launch natif, direction du vol + composante haut, croissant
   avec le temps de tension : 22 + jusqu'à 38 (avant 14 + 22), soit ~40 m/s
   de boost après 1 s tenu contre ~25 avant. Plafond global 115 m/s pour
   rester contrôlable. Aucune traction pendant le balancement : pendule natif. */
function elasticBoost(heldFor) {
  const e = eng(), v = e.vel;
  const boost = 30 + Math.min(50, heldFor * 26);
  const sp = v.length();
  if (sp > 1) v.multiplyScalar(1 + boost / sp);
  else v.y += boost * 0.6;
  v.y += boost * 0.45;
  const total = v.length();
  if (total > 140) v.multiplyScalar(140 / total);
  // toiles32 : plus de mot « Boost » affiché, effet/physique inchangés.
  sfx('whoosh');
}
/* Ralentissement reçu d'un ancien client (champ zap des salons, compatibilité). */
function applySlow(sec = 3) {
  slowUntil = Math.max(slowUntil, clock + sec);
  flashMsg('⚡ Ralenti !');
  sfx('zap');
}

/* ---------- Accroche : appelée par le moteur, à SON moment ----------
   (patch web-aim-call : à la place de rope.attach, quand le moteur est prêt :
   après le saut au sol, après le recast, avec sa course de steering.)
   Le moment reste natif (saut au sol, élan, pose), mais le POINT est le
   nôtre : exact visé au tir, verrouillé, main du clic comprise. Jamais
   d'accroche automatique native, jamais de resélection en cours de maintien :
   si le moteur ré-accroche (tête cognée, prise très basse), c'est au même
   point. exact(..., force=true) : même si la ligne est brièvement masquée
   par un bord de toit, le point ne change pas. */
export function cast(dt, course, pitch, run, nativeAttach) {
  const s = activeSlot();
  if (!s?.candidate) return false;   // pas de point verrouillé : pas de toile, pas de choix moteur
  return eng().web.exact(s.candidate.clone(), course, true, s.hand);
}

function cutAll() {
  for (const s of slots) { hideVisual(s); s.state = s.held ? 'spent' : 'idle'; s.candidate = null; s.linked = false; }
  if (ropeHeld().length || gripNow) queueGrip(false, true);
  attachedSlot = null; doubleAnchor2 = null; boostPending = null; leapPending = null;
  const e = eng(); if (e?.act.anchor) e.web.release();
}

/* ---------- Avant / après chaque pas moteur ---------- */
let prevPos = null;   // position avant le pas, pour le garde anti-mur (post)
function pre(dt) {
  const e = eng(); if (!e) return;
  if (window.__sv?.wheelFrozen) { autoRelease(); return; }   // roue ouverte : jeu figé, auto lâche proprement
  prevPos = { x: e.pos.x, y: e.pos.y, z: e.pos.z };
  hookReset(); clock += dt;
  autoTick(dt);
  if (Cb.P.defeated) { if (slots.some(s => s.state !== 'idle')) cutAll(); return; }
  // Remontée rapide : enroulement NATIF accéléré. On raccourcit la longueur
  // de corde du moteur (reelIn) ; son pendule fait le reste — aucune position
  // téléportée, aucune vitesse pilotée (c'était le « ligne droite » de toiles4).
  // Longue portée (toiles8, demande Léo-Paul « ça me remonte un peu plus ») :
  // même enroulement natif, modéré — 6 m/s contre 16 pour la remontée rapide,
  // qui reste la toile qui remonte vite. Physique classique sinon, 600 m.
  const s = activeSlot();
  if ((s?.mode === 'zip' || s?.mode === 'longue') && e.act.anchor && airNow() &&
      dist(hand(), e.act.anchor) > 8)
    e.web.reelIn?.((s.mode === 'zip' ? 16 : 6) * dt);
}

/* ---------- Garde anti-traversée de murs (toiles8) ----------
   Retour Léo-Paul : « je peux traverser les murs ». Causes : l'ancre exacte
   verrouillée peut être basse / à hauteur égale, donc l'arc du pendule entre
   dans la façade ; approach/guide/enter coupés pendant la toile (toiles6,
   pour ne pas voler le point) supprimaient l'évitement natif des murs ; le
   sweep natif glisse le long du mur mais la corde repousse dedans à chaque
   pas, et separate() éjecte par la plus petite profondeur — de l'autre côté
   des murs fins/parapets. Garde après chaque pas, en vol seulement :
   segment position-avant -> position-après balayé contre les solides
   (geo.sweep natif, rayon corps 0,35, hauteur 1,69) ; premier contact latéral
   = position clampée au contact, composante de vitesse vers le mur retirée,
   tangentielle gardée (glissement le long de la façade, corde molle puis
   ré-accroche au même point verrouillé si le moteur lâche). Si le pas finit
   quand même dans un solide, dépenetration du côté d'où on vient, jamais
   éjection de l'autre côté. Aucune resélection d'ancre, physique inchangée. */
function wallGuard() {
  const e = eng(), geo = e?.geo, p = e?.pos;
  if (!geo?.query || !geo?.sweep || !prevPos || !p) return;
  if (!AIR[e.act.mode] && !e.act.anchor) return;   // au sol, le moteur gère (step-up…)
  const dx = p.x - prevPos.x, dy = p.y - prevPos.y, dz = p.z - prevPos.z;
  if (dx * dx + dy * dy + dz * dz < 1e-8) return;
  const shapes = geo.query(Math.min(prevPos.x, p.x) - 0.5, Math.min(prevPos.z, p.z) - 0.5,
    Math.max(prevPos.x, p.x) + 0.5, Math.max(prevPos.z, p.z) + 0.5, [],
    Math.min(prevPos.y, p.y), Math.max(prevPos.y, p.y) + 1.69);
  let hit = null;
  for (const s of shapes) {
    if (s.player === false || s.dynamic) continue;
    const h = geo.sweep(s, prevPos, p, 0.35, 1.69);
    if (h && !h.ny && (!hit || h.t < hit.t)) hit = h;   // contact latéral seulement
  }
  const v = e.vel;
  if (hit) {
    p.x = prevPos.x + dx * hit.t + hit.nx * 0.03;
    p.y = prevPos.y + dy * hit.t;
    p.z = prevPos.z + dz * hit.t + hit.nz * 0.03;
    const vn = v.x * hit.nx + v.z * hit.nz;
    if (vn < 0) { v.x -= hit.nx * vn; v.z -= hit.nz * vn; }   // glisse, ne traverse pas
    return;
  }
  // Fini dans un solide sans contact balayé (départ déjà dedans, forme
  // streamée en retard…) : ressortir du côté d'arrivée.
  if (!geo.overlap) return;
  for (const s of shapes) {
    if (s.player === false || s.dynamic) continue;
    if (!(s.minY < p.y + 1.69 && s.maxY > p.y)) continue;
    const o = geo.overlap(s, p.x, p.z, 0.35);
    if (!o || o.depth <= 0.01) continue;
    const backX = prevPos.x - p.x, backZ = prevPos.z - p.z;
    if (o.nx * backX + o.nz * backZ >= 0) { p.x += o.nx * (o.depth + 0.03); p.z += o.nz * (o.depth + 0.03); }
    else { p.x = prevPos.x; p.z = prevPos.z; }   // la sortie proche est de l'autre côté : on revient
    const vn = v.x * o.nx + v.z * o.nz;
    if (vn < 0) { v.x -= o.nx * vn; v.z -= o.nz * vn; }
    break;
  }
}
function post(dt) {
  const e = eng(); if (!e) return;
  wallGuard();   // jamais à travers un mur, même corde tendue vers la façade
  // Quelle main tient la toile native ? (l'accroche peut aussi venir d'un
  // hoist d'escalade du moteur : elle appartient à la main active.)
  if (e.act.anchor) {
    const s = activeSlot();
    if (s && attachedSlot !== s) {
      attachedSlot = s;
      if (s.mode !== 'double') doubleAnchor2 = null;
      else if (!doubleAnchor2)   // secours : fixé une fois, jamais recalculé ensuite
        doubleAnchor2 = V3(e.act.anchor.x + 2.8, e.act.anchor.y, e.act.anchor.z);
    }
  } else { attachedSlot = null; if (!slots.some(x => x.mode === 'double' && x.held)) doubleAnchor2 = null; }
  for (const s of slots) if (ROPE_MODES[s.mode] && s.held && s.state !== 'spent')
    s.state = tied(s) ? 'attached' : 'held';
  // Élastique : le launch natif vient d'avoir lieu (gripUp consommé ce pas,
  // ancre partie) : on ajoute le boost par-dessus, il ne sera pas projeté
  // sur la tangente puisque la corde n'existe plus.
  if (boostPending !== null && !e.act.anchor) { elasticBoost(boostPending); boostPending = null; }
  if (leapPending && !e.act.anchor) applyLeap();   // bond B après le launch natif
  modeEffects(dt);
  updateNets(dt);
}
function modeEffects(dt) {
  const e = eng(), v = e.vel;
  // Toile vers le bas (toiles22) : ancre nettement sous la main = traction
  // vers le point visé (le pendule natif ne remonte pas une corde vers le
  // bas). Tous modes corde ; remontée rapide tire plus fort. Près du point,
  // on freine au lieu d'osciller : pas coincé, relâcher reste propre.
  const ds = activeSlot();
  if (ds?.candidate && tied(ds)) {
    const h = hand(), c = ds.candidate;
    const dx = c.x - h.x, dy = c.y - h.y, dz = c.z - h.z;
    const d = Math.hypot(dx, dy, dz);
    if (dy < -1 && d > 0.8) {
      const accel = ds.mode === 'zip' ? 90 : 58;
      const toward = (v.x * dx + v.y * dy + v.z * dz) / d;
      const cap = ds.mode === 'zip' ? 46 : 38;
      if (d > 3 && toward < cap) {
        const a = Math.min(accel * dt, cap - toward);
        v.x += dx / d * a; v.y += dy / d * a; v.z += dz / d * a;
      } else if (d <= 3 && toward > 6) {
        const a = Math.min(toward - 6, 70 * dt);
        v.x -= dx / d * a; v.y -= dy / d * a; v.z -= dz / d * a;
      }
    }
  }
  // Parachute : clic maintenu en chute = freinage franc + plane vers l'avant.
  if (airNow() && slots.some(s => s.mode === 'para' && s.held && s.state === 'para')) {
    if (v.y < -5.5) v.y += (-5.5 - v.y) * Math.min(1, dt * 8);
    const y = e.ctl.yaw, fx = Math.sin(y), fz = Math.cos(y);
    const fwd = v.x * fx + v.z * fz;
    if (fwd < 26) { const a = Math.min(26 - fwd, 18 * dt); v.x += fx * a; v.z += fz * a; }
  }
  // Ralentissement électrique reçu : freinage horizontal temporaire.
  if (clock < slowUntil) {
    const k = Math.exp(-1.5 * dt);
    v.x *= k; v.z *= k;
  }
}

/* Le moteur décide seul de lâcher (prise basse/masquée/tête) : aucun veto.
   (Les patches web-keep/holding de toiles4 ont été retirés du bundle.) */
const keep = () => false;
const holding = () => false;

/* ---------- Rendu : fils natifs du jeu (fiber), un par main ----------
   strand(d) donne le point d'accroche du fil d (0 = gauche, 1 = droite).
   Le fil, son arc, sa tension et la pose du bras sont ceux du jeu d'origine,
   synchronisés avec le balancement. Plus aucun cylindre maison. */
function strand(d) {
  const e = eng();
  if (!e?.act.anchor || !attachedSlot) return null;
  const s = slots[d];
  if (s === attachedSlot) return e.act.anchor;
  if (s.mode === 'double' && s.held && attachedSlot.mode === 'double') return doubleAnchor2;
  return null;
}
const wrist = (d, gw) => gw;   // poignet natif, aucun décalage maison

/* ---------- Visuel restant : voile parachute ---------- */
const vis = { canopy: null };
function hideVisual(s) {}   // fils natifs du moteur, rien à masquer ici
function handPos(s) {
  const e = eng(), y = e.ctl.yaw, side = s.hand === 1 ? 0.38 : -0.38;
  return { x: e.pos.x + Math.cos(y) * side, y: e.pos.y + HAND, z: e.pos.z - Math.sin(y) * side };
}
function updateVisuals() {
  try {
    const T = sv().T, scene = sv().scene;
    if (!T?.Mesh || !scene || !eng()) return;
    updatePara(T, scene);
  } catch {}
}

/* ---------- Parachute toile (toiles10, refait à la demande de Léo-Paul :
   « là t'as juste mis un dôme blanc... Fais un truc avec des toiles, un
   motif et qui bouge avec le personnage et qui est pas indépendant ») ----------
   Voile ambrée translucide + motif toile ÉPAIS et contrasté en vrais tubes
   3D fusionnés en un seul mesh (les lignes 1 px de toiles10 étaient
   invisibles : d'où le « dôme blanc ») : 12 radiaux épais, 6 anneaux
   festonnés épais, bord festonné, évent central. Tout (voile, motif,
   suspentes) est UN groupe positionné chaque frame exactement sur le
   personnage (offset fixe, aucun retard/traînée/balancement propre) :
   il bouge AVEC lui, incliné selon sa vitesse. Suspentes rigides dans le
   groupe, du bord jusqu'aux mains. Déploiement/fermeture par échelle. */
const PARA_R = 3.1, PARA_TH = Math.PI * 0.60, PARA_SY = 0.60, PARA_Y = 3.35;
let paraT = 0, paraClock = 0;   // 0 fermé -> 1 ouvert
function paraPoint(th, ph, sag = 0) {
  const r = PARA_R * (1 - sag);
  return [r * Math.sin(th) * Math.cos(ph), PARA_R * Math.cos(th) * PARA_SY + sag * 0.4,
          r * Math.sin(th) * Math.sin(ph)];
}
/* Tubes fusionnés : segments {a,b,r} -> un seul mesh (prismes 6 côtés). */
function tubeMesh(T, segs, mat) {
  const pos = [], idx = [];
  for (const { a, b, r } of segs) {
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
    const up = Math.abs(dy) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = dy * up[2] - dz * up[1], uy = dz * up[0] - dx * up[2], uz = dx * up[1] - dy * up[0];
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    const base = pos.length / 3, SIDES = 6;
    for (const p of [a, b]) for (let i = 0; i < SIDES; i++) {
      const c = Math.cos(i / SIDES * Math.PI * 2) * r, s2 = Math.sin(i / SIDES * Math.PI * 2) * r;
      pos.push(p[0] + ux * c + vx * s2, p[1] + uy * c + vy * s2, p[2] + uz * c + vz * s2);
    }
    for (let i = 0; i < SIDES; i++) {
      const j = (i + 1) % SIDES;
      idx.push(base + i, base + SIDES + i, base + j, base + j, base + SIDES + i, base + SIDES + j);
    }
  }
  const g = new T.Geom();
  g.setAttribute('position', new T.Attr(new Float32Array(pos), 3));
  g.setIndex?.(idx);
  const mesh = new T.Mesh(g, mat);
  mesh.userData.segments = segs.length;
  mesh.userData.maxR = Math.max(...segs.map(s => s.r));
  return mesh;
}
function buildPara(T, scene) {
  const g = new T.Group();
  // Voile ambrée translucide (pas blanche : le motif crème doit ressortir)
  const canopy = new T.Mesh(new T.Sphere(PARA_R, 36, 16, 0, Math.PI * 2, 0.16, PARA_TH - 0.16),
    new T.Basic({ color: new T.Color('#e8a33d'), transparent: true, opacity: 0.55, side: 2, depthWrite: false }));
  canopy.scale.y = PARA_SY;
  g.add(canopy);
  const SPOKES = 12, segs = [];
  for (let i = 0; i < SPOKES; i++) {           // radiaux ÉPAIS évent -> bord
    const ph = i / SPOKES * Math.PI * 2;
    let prev = paraPoint(0.16, ph);
    for (let j = 1; j <= 5; j++) {
      const pt = paraPoint(0.16 + (PARA_TH - 0.16) * j / 5, ph);
      segs.push({ a: prev, b: pt, r: 0.045 }); prev = pt;
    }
  }
  for (let ring = 1; ring <= 6; ring++) {      // anneaux festonnés ÉPAIS
    const th = 0.16 + (PARA_TH - 0.16) * ring / 6, N = 48;
    let prev = null, first = null;
    for (let j = 0; j <= N; j++) {
      const ph = j / N * Math.PI * 2;
      const sag = 0.055 * (0.5 - 0.5 * Math.cos(ph * SPOKES)) * (ring / 6);
      const pt = paraPoint(th, ph, sag);
      if (prev) segs.push({ a: prev, b: pt, r: ring === 6 ? 0.06 : 0.038 });
      else first = pt;
      prev = pt;
    }
  }
  const motif = tubeMesh(T, segs,
    new T.Basic({ color: new T.Color('#fff8ea'), transparent: true, opacity: 1, side: 2 }));
  motif.userData.motif = true;
  g.add(motif);
  // Suspentes rigides DANS le groupe : bord -> mains (local, offset fixe).
  const lineSegs = [], rimLocal = [];
  for (let i = 0; i < 8; i++) {
    const ph = i / 8 * Math.PI * 2 + Math.PI / 8;
    const rim = paraPoint(PARA_TH, ph, 0.02);
    rimLocal.push(rim);
    const handLocal = [i % 2 === 0 ? 0.38 : -0.38, HAND - PARA_Y, 0];
    lineSegs.push({ a: rim, b: handLocal, r: 0.028 });
  }
  const lines = tubeMesh(T, lineSegs,
    new T.Basic({ color: new T.Color('#fff8ea'), transparent: true, opacity: 0.95, side: 2 }));
  g.add(lines);
  scene.add(g);
  vis.canopy = g; vis.paraLines = [lines]; vis.paraRim = rimLocal; vis.paraMotif = motif;
}
function updatePara(T, scene) {
  const on = playing() && airNow() && slots.some(s => s.mode === 'para' && s.held && s.state === 'para');
  if (!vis.canopy) paraClock = clock;
  const dt = Math.min(0.05, Math.max(0, clock - paraClock)); paraClock = clock;
  paraT = Math.max(0, Math.min(1, paraT + (on ? dt / 0.28 : -dt / 0.18)));
  if (!vis.canopy) { if (!on) return; buildPara(T, scene); }
  const g = vis.canopy, show = paraT > 0.01;
  g.visible = show;
  if (!show) return;
  const e = eng(), p = e.pos, v = e.vel, yaw = e.ctl.yaw;
  const ease = 1 - Math.pow(1 - paraT, 3);
  const sxz = 0.25 + 0.75 * ease, sy = 0.35 + 0.65 * ease;
  g.scale.set(sxz, sy, sxz);
  // Attaché AU personnage : offset fixe, aucun retard, aucune traînée,
  // aucun balancement propre — il bouge exactement avec lui.
  g.position.set(p.x, p.y + PARA_Y, p.z);
  const fwd = v.x * Math.sin(yaw) + v.z * Math.cos(yaw);
  const side = v.x * Math.cos(yaw) - v.z * Math.sin(yaw);
  g.rotation.set(
    Math.max(-0.3, Math.min(0.3, fwd * 0.012)),
    yaw,
    Math.max(-0.3, Math.min(0.3, -side * 0.012)));
}

/* ---------- Filet trampoline (inchangé) ---------- */
function placeNet(pr) {
  const e = eng();
  let c;
  if (pr.point) {
    const h = hand(), maxD = reach();
    let dx = pr.point.x - h.x, dy = pr.point.y - h.y, dz = pr.point.z - h.z;
    const d = Math.hypot(dx, dy, dz) || 1, k = Math.min(1, maxD / d);
    dx *= k; dy *= k; dz *= k;
    const hd = Math.hypot(dx, dz), back = hd > 3 ? 0.6 / hd : 0;
    c = { x: h.x + dx - dx * back, y: h.y + dy + 0.3, z: h.z + dz - dz * back };
  } else {
    const r = sv().ray?.();
    if (r) c = { x: r.o.x + r.d.x * 25, y: Math.min(r.o.y + r.d.y * 25, e.pos.y - 2), z: r.o.z + r.d.z * 25 };
    else {
      const y = e.ctl.yaw;
      c = { x: e.pos.x + Math.sin(y) * 14, y: e.pos.y - 3, z: e.pos.z + Math.cos(y) * 14 };
    }
  }
  const net = { ...c, age: 0, mesh: null };
  nets.push(net);
  while (nets.length > 3) removeNet(nets[0]);
  buildNetMesh(net);
  flashMsg('🥅 Filet posé');
}
function removeNet(net) {
  const i = nets.indexOf(net); if (i >= 0) nets.splice(i, 1);
  if (net.mesh?.parent) net.mesh.parent.remove(net.mesh);
  net.mesh = null;
}
function buildNetMesh(net) {
  try {
    const T = sv().T, scene = sv().scene;
    if (!T?.Mesh || !T.Circle || !scene) return;
    const mat = new T.Basic({ color: new T.Color('#9ff0e0'), wireframe: true, transparent: true, opacity: 0.75, side: 2 });
    const disc = new T.Mesh(new T.Circle(6, 24), mat);
    disc.rotation.x = -Math.PI / 2;
    const fill = new T.Mesh(new T.Circle(6, 24), new T.Basic({ color: new T.Color('#9ff0e0'), transparent: true, opacity: 0.16, side: 2 }));
    fill.rotation.x = -Math.PI / 2; fill.position.y = -0.03;
    const rim = new T.Mesh(new T.Circle(6.15, 24), new T.Basic({ color: new T.Color('#201b34'), wireframe: true, transparent: true, opacity: 0.5, side: 2 }));
    rim.rotation.x = -Math.PI / 2; rim.position.y = -0.06;
    const g = new T.Group(); g.add(disc, fill, rim);
    g.position.set(net.x, net.y, net.z);
    scene.add(g); net.mesh = g; net.mat = mat;
  } catch {}
}
let prevY = null;
function updateNets(dt) {
  const e = eng(); if (!e) return;
  const p = e.pos, v = e.vel;
  if (prevY === null) prevY = p.y;
  for (const net of [...nets]) {
    net.age += dt;
    if (net.age > 10) { removeNet(net); continue; }
    if (net.mat) net.mat.opacity = net.age > 8 ? 0.75 * (10 - net.age) / 2 : 0.75;
    const crossed = prevY >= net.y - 0.3 && p.y <= net.y + 1.0;
    const inside = p.y > net.y - 1.5 && p.y < net.y + 0.9;
    if (v.y < -1 && (crossed || inside) &&
        Math.hypot(p.x - net.x, p.z - net.z) < 6.2) {
      v.y = Math.min(38, Math.max(21, -v.y * 1.02));
      if (e.act.mode !== 'swing') e.mode('air');
      sfx('whoosh'); flashMsg('🥅 Rebond !');
    }
  }
  prevY = p.y;
}


/* ---------- Mode AUTOMATIQUE (toiles29, corrigé toiles30) ----------
   Remplace l'électrique : aucun bouton, les toiles se mettent toutes seules
   pour se balancer gauche-droite. Direction voulue = caméra d'abord (poids
   1,6) + déplacement ZQSD/joystick/stick (0,9) + vitesse actuelle (0,35) :
   regarder dans une direction suffit, la prochaine ancre est choisie dans
   ce sens et la trajectoire se plie vers là.
   CORRECTIF toiles30 (retour Léo-Paul « ça ne fait pas ça ») : en toiles29,
   (1) au sol à l'arrêt l'auto ne partait JAMAIS, (2) un saut, un plongeon ou
   un clic manuel posait suspend=true DÉFINITIVEMENT (il fallait resélectionner
   le mode), donc le saut conseillé pour démarrer tuait l'auto, (3) ancres
   trop strictes (16-100 m, montée >= 5 m, devant >= 10 m, capteurs en l'air
   quasi immobile refusés). Maintenant : dès que le mode est choisi, l'auto
   tire tout seul, même debout au sol / sur un toit (le grip natif fait
   sauter le personnage vers la direction regardée puis accroche) ; un clic
   manuel force la main tant qu'il est tenu puis l'auto REPREND tout seul ;
   saut/plongeon = courte pause puis reprise. Arrêt = changer de mode.
   Aucune surface dans la direction regardée = on cherche (viseur éteint),
   jamais d'ancre dans le ciel. Illimité, aucune jauge (règle ferme). */
const auto = { nextHand: 'L', pauseUntil: 0, flightUntil: 0, nextTry: 0,
  attachAt: 0, groundT: 0, lastMode: null, padBtn: false, searching: false };
const autoKeys = new Set();
let autoInputOverride = null;
export function setAutoInput(f, r) { autoInputOverride = f === null ? null : { f, r }; }
addEventListener('keydown', e => {
  const k = String(e.key || '').toLowerCase();
  if (['z', 'w', 'q', 'a', 's', 'd'].includes(k)) autoKeys.add(k);
  if (!e.repeat && (e.code === 'Space' || e.code === 'ControlLeft' || e.code === 'ControlRight'))
    autoInterrupt();   // saut / plongeon : le joueur reprend la main
}, true);
addEventListener('keyup', e => autoKeys.delete(String(e.key || '').toLowerCase()), true);
addEventListener('pointerdown', e => {
  if (e.target?.closest?.('[data-phone-role="jump"],[data-phone-role="dive"]')) autoInterrupt();
}, true);
function autoRelease() {
  for (const s of slots) if (s.held && s.src === 'auto') release(s.key);
}
function autoInterrupt(sec = 0.45) {
  // toiles30 : JAMAIS de suspension définitive. Un appui manuel / saut /
  // plongeon met l'auto en pause courte, puis il reprend tout seul.
  if (getMode().id === 'auto') auto.pauseUntil = Math.max(auto.pauseUntil, clock + sec);
  autoRelease();
}
export const autoState = () => ({ nextHand: auto.nextHand, suspend: clock < auto.pauseUntil,
  searching: auto.searching,
  held: slots.filter(s => s.held && s.src === 'auto').map(s => s.key) });
function moveInput() {
  if (autoInputOverride) return autoInputOverride;
  let f = (autoKeys.has('z') || autoKeys.has('w') ? 1 : 0) - (autoKeys.has('s') ? 1 : 0);
  let r = (autoKeys.has('d') ? 1 : 0) - (autoKeys.has('q') || autoKeys.has('a') ? 1 : 0);
  try {   // stick gauche manette (le joystick téléphone passe par caméra + vitesse)
    const gp = [...(navigator.getGamepads?.() || [])].find(g => g?.connected);
    if (gp) {
      const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
      if (Math.hypot(ax, ay) > 0.18) { f = -ay; r = ax; }
      const btn = !!(gp.buttons[0]?.pressed || gp.buttons[1]?.pressed);
      if (btn && !auto.padBtn) autoInterrupt();   // A saut / B plongeon-bond
      auto.padBtn = btn;
    }
  } catch {}
  return { f, r };
}
export function desiredDirection() {
  const e = eng(), yaw = e.ctl.yaw;
  const fwd = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const right = { x: -Math.cos(yaw), z: Math.sin(yaw) };
  const inp = moveInput();
  let dx = fwd.x * 1.6 + (fwd.x * inp.f + right.x * inp.r) * 0.9;
  let dz = fwd.z * 1.6 + (fwd.z * inp.f + right.z * inp.r) * 0.9;
  const hs = Math.hypot(e.vel.x, e.vel.z);
  if (hs > 5) { dx += e.vel.x / hs * 0.35; dz += e.vel.z / hs * 0.35; }
  const l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}
export function findAutoAnchor(handKey) {
  const e = eng(); if (!e || !sv().probeRay) return null;
  const h = hand(), desired = desiredDirection();
  const baseYaw = Math.atan2(desired.x, desired.z);
  const left = { x: Math.cos(e.ctl.yaw), z: -Math.sin(e.ctl.yaw) };
  const sideSign = handKey === 'L' ? 1 : -1;
  let best = null, bestScore = -1e9;
  for (const off of [0, sideSign * 0.12, sideSign * 0.3, sideSign * 0.5, -sideSign * 0.18])
    for (const pitch of [0.12, 0.3, 0.52, 0.78, 1.0]) {
      const y = baseYaw - off;   // off positif = vers la gauche du joueur
      const d = { x: Math.sin(y) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(y) * Math.cos(pitch) };
      let pr; try { pr = sv().probeRay({ o: h, d }, 160); } catch { continue; }
      if (pr.state !== 'ok' || !pr.point) continue;   // ciel/eau/trop loin : jamais d'ancre
      const rx = pr.point.x - h.x, ry = pr.point.y - h.y, rz = pr.point.z - h.z;
      const distA = Math.hypot(rx, ry, rz);
      const ahead = rx * desired.x + rz * desired.z;
      const side = (rx * left.x + rz * left.z) * sideSign;
      if (distA < 8 || distA > 140 || ry < 1.5 || ahead < 4 || side < -8) continue;
      const score = ahead * 1.2 - Math.abs(distA - 48) * 0.55 - Math.abs(ry - 26) * 0.9 + Math.min(side, 18) * 0.7;
      if (score > bestScore) { bestScore = score; best = pr.point; }
    }
  if (best) return best;
  // Repli : le point EXACT regardé (viseur), s'il est devant et pas collé.
  const pr = probeNow();
  if (pr.state === 'ok' && pr.point) {
    const rx = pr.point.x - h.x, ry = pr.point.y - h.y, rz = pr.point.z - h.z;
    const distA = Math.hypot(rx, ry, rz);
    if (distA >= 8 && distA <= 160 && rx * desired.x + rz * desired.z >= 3) return pr.point;
  }
  return null;
}
function autoTick(dt) {
  const modeId = getMode().id;
  if (modeId !== auto.lastMode) {
    autoRelease();
    if (modeId === 'auto') { auto.pauseUntil = 0; auto.flightUntil = 0; auto.nextTry = 0; }
    auto.lastMode = modeId;
  }
  if (modeId !== 'auto') { auto.searching = false; return; }
  if (clock < auto.pauseUntil) return;   // pause courte (manuel/saut), reprise auto ensuite
  const e = eng(); if (!e) return;
  if (!playing() || Cb.P.defeated) { autoRelease(); return; }
  if (slots.some(s => s.held && s.src !== 'auto')) {
    auto.pauseUntil = Math.max(auto.pauseUntil, clock + 0.35);   // reprise 0,35 s après le relâchement manuel
    return;
  }
  const held = slots.find(s => s.held && s.src === 'auto');
  if (held) auto.searching = false;
  // toiles30 : au sol aussi, l'auto tire tout seul dans la direction
  // regardée (le grip natif fait sauter vers là puis accroche). Si une
  // toile auto tenue reste au sol sans accroche, on réessaie l'autre main.
  if (!airNow()) {
    auto.groundT += dt;
    if (held && tied(held) && auto.groundT > 1.2) {
      release(held.key); auto.attachAt = 0;
      auto.nextHand = held.key === 'L' ? 'R' : 'L';
      auto.flightUntil = clock + 0.15; auto.groundT = 0;
    }
  } else auto.groundT = 0;
  const v = e.vel, hs = Math.hypot(v.x, v.z);
  if (held) {
    if (!tied(held)) {   // accroche pas encore prise par le moteur : délai de grâce puis autre main
      if (clock - held.shotAt > 0.85) {
        release(held.key);
        auto.nextHand = held.key === 'L' ? 'R' : 'L';
        auto.flightUntil = clock + 0.12;
      }
      return;
    }
    if (!auto.attachAt) auto.attachAt = clock;
    const desired = desiredDirection();
    // Plier la trajectoire vers la direction voulue (composante perpendiculaire).
    if (hs > 4 && hs < 42) {
      const along = v.x * desired.x + v.z * desired.z;
      const px = desired.x - v.x / hs * (along / hs), pz = desired.z - v.z / hs * (along / hs);
      v.x += px * 3.4 * dt; v.z += pz * 3.4 * dt;
    }
    // Trop bas en chute : enrouler un peu pour ne pas racler le sol.
    if (v.y < -6 && e.act.anchor && e.act.anchor.y - e.pos.y > 38) e.web.reelIn?.(5 * dt);
    const heldFor = clock - auto.attachAt;
    const pastAnchor = e.act.anchor &&
      (e.pos.x - e.act.anchor.x) * desired.x + (e.pos.z - e.act.anchor.z) * desired.z > -2;
    const anchorBehind = e.act.anchor &&
      (e.act.anchor.x - e.pos.x) * desired.x + (e.act.anchor.z - e.pos.z) * desired.z < -6;
    const goodRelease = heldFor > 0.55 && pastAnchor && v.y > -2.5 && hs > 8;
    if (goodRelease || heldFor > 2.3 || (anchorBehind && heldFor > 0.5 && v.y > -5)) {
      release(held.key);   // launch natif avec élan
      auto.attachAt = 0;
      auto.nextHand = held.key === 'L' ? 'R' : 'L';
      auto.flightUntil = clock + (v.y < -10 ? 0.08 : 0.3);   // vol libre bref, plus court si chute rapide
    }
    return;
  }
  auto.attachAt = 0;
  if (clock < auto.flightUntil || clock < auto.nextTry) return;
  const anchor = findAutoAnchor(auto.nextHand);
  auto.searching = !anchor;
  if (!anchor) { auto.nextTry = clock + 0.12; return; }   // rien dans la direction regardée : chercher, jamais le ciel
  press(auto.nextHand, 'auto', { mode: 'auto', candidate: anchor });
}

/* ---------- Souris : clic gauche / clic droit maintenus ---------- */
const keyOf = b => (b === 0 ? 'L' : b === 2 ? 'R' : null);
const BIT = { L: 1, R: 2 };
function reconcile(e) {
  if (document.pointerLockElement) return;
  for (const s of slots) if (s.held && !s.linked && s.src === 'mouse' && !(e.buttons & BIT[s.key])) release(s.key);
}
addEventListener('mousedown', e => {
  reconcile(e);
  const k = keyOf(e.button);
  if (!k || !document.pointerLockElement || !playing()) return;
  e.preventDefault();
  if (S[k].held && S[k].src === 'mouse') release(k);
  press(k, 'mouse');
}, true);
addEventListener('mouseup', e => { const k = keyOf(e.button); if (k && S[k].src === 'mouse') release(k); reconcile(e); }, true);
addEventListener('mousemove', reconcile, true);
addEventListener('contextmenu', e => { if (document.pointerLockElement || e.target?.id === 'scene' || playing()) e.preventDefault(); }, true);

/* ---------- Boutons tactiles ---------- */
let btns = null;
const fingers = new Map();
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
    b.addEventListener('touchstart', ev => ev.preventDefault(), { passive: false });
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
let tickKey = '';
function tick() {
  requestAnimationFrame(tick);
  if (document.hidden) return;
  if (vis.canopy?.visible ||
      slots.some(s => s.mode === 'para' && s.held))
    updateVisuals();
  const on = playing();
  if (touch && !btns && document.body) buildTouch();
  const key = [on, S.L.held, S.R.held, tied(S.L), tied(S.R), S.L.state, S.R.state].join('|');
  if (key === tickKey) return;
  tickKey = key;
  if (btns) for (const k in btns) btns[k].classList.toggle('on', on || S[k].held);
  const c = cross();
  if (c) {
    c.classList.toggle('l-on', tied(S.L));
    c.classList.toggle('r-on', tied(S.R));
    c.classList.toggle('fire', slots.some(s => s.held));
  }
}
requestAnimationFrame(tick);

/* ---------- Branchements ---------- */
const api = {
  input, pre, post, strand, wrist, press, release, leap, ropeHeldNow, cutAll, keep, holding, reach, slots, S, updateVisuals,
  cast, forcedHand, pickScale, tint, locked, fixedSwing, wallGuard,
  autoState, desiredDirection, findAutoAnchor, setAutoInput,
  visuals: () => slots.map(s => { const t = strand(s.d); return { key: s.key, visible: !!t,
    mid: t ? { x: (handPos(s).x + t.x) / 2, y: (handPos(s).y + t.y) / 2, z: (handPos(s).z + t.z) / 2 } : null,
    len: t ? dist(handPos(s), t) : 0 }; }),
  nets, applySlow, slowed: () => clock < slowUntil,
  paraVisual: () => ({ open: paraT, visible: !!vis.canopy?.visible,
    children: vis.canopy?.children?.length || 0,
    pos: vis.canopy ? { x: vis.canopy.position.x, y: vis.canopy.position.y, z: vis.canopy.position.z } : null,
    motifSegments: vis.paraMotif?.userData.segments || 0,
    motifR: vis.paraMotif?.userData.maxR || 0,
    lineSegments: vis.paraLines?.[0]?.userData.segments || 0 }),
  state: () => slots.map(s => ({ key: s.key, state: s.state, held: s.held, mode: s.mode,
    engine: tied(s), anchor: tied(s) ? { x: eng().act.anchor.x, y: eng().act.anchor.y, z: eng().act.anchor.z } : null })),
};
window.__sv.applySlow = applySlow;
const g = window.__sv || (window.__sv = {});
g.webs = api;
g.reach = reach;
export default api;
