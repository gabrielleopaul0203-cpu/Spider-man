// MODE HISTOIRE (solo).
//
// Tout le contenu est dans CHAPTERS : pour ajouter un chapitre, ajoute un objet (titre, intro, étapes, fin).
// Types d'étapes disponibles : 'reach' (rejoindre une balise) et 'ko' (mettre K.O. des ennemis).
// Pour en créer un nouveau, ajoute-le dans STEPS plus bas (start / update / stop).
// Les coordonnées peuvent être fixes (at: { x, z }) ou tirées au hasard dans la ville (dist: [min, max] mètres).
//
// Le mode est indépendant des salons : il quitte le salon, masque les autres joueurs et coupe les missions libres.
// La progression est dans la sauvegarde (clé « story » : chapitre, étape, chapitres terminés).
import { sv, el, clamp, emit, findSpots, groundAt } from './util.js';
import { state, commit, flags } from './save.js';
import * as En from './enemies.js';
import * as Ms from './missions.js';
import { sfx } from './sfx.js';

export const CHAPTERS = [
  {
    id: 'ch1', title: 'Premiers pas', reward: 150,
    intro: [
      'La nuit tombe sur Manhattan.',
      'Une alerte vient de tomber : des voyous sèment la panique dans le quartier.',
      'Balance-toi jusqu\'à la balise. Le reste, on verra sur place.',
    ],
    steps: [
      { type: 'reach', text: 'Rejoins la balise', hint: { mouse: 'Clic gauche / clic droit : lance une toile là où tu vises.', touch: 'Maintiens TOILE G / TOILE D : la toile part là où tu vises.' }, dist: [230, 360] },
      { type: 'ko', text: 'Mets K.O. les voyous', hint: { mouse: 'E : frapper (maintiens pour enchaîner). G : tirer une toile sur un ennemi.', touch: 'FRAPPE : maintiens pour enchaîner. TIR : toile sur un ennemi.' }, count: 3, enemy: 'thug' },
    ],
    outro: ['Les voyous sont à terre.', 'La ville respire… pour l\'instant.'],
  },
  { id: 'ch2', title: 'La suite', soon: true },
];

const START = { x: 64, z: 80, yaw: 0 };        // point de départ de l'histoire (rue dégagée)
let active = false, wantStart = false, ready = false;
let chIdx = 0, stepIdx = 0, step = null, beam = null, busy = false, last = 0;
let modalEl = null;
const S = () => state().story;
const bootReady = () => { const s = sv(); return !!(s && s.ctl && s.scene && s.T && window.__svPlaying); };

/* ----------------------------------------------------------------- étapes ------------------------------- */
const hz = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const STEPS = {
  reach: {
    start(def, pos) {
      let at = def.at && { x: def.at.x, z: def.at.z };
      if (!at) {
        const [a, b] = def.dist || [230, 360];
        const sp = findSpots(pos.x, pos.z, a, b, 1, { r: 5, minDensity: 6, inset: 40 })[0]
          || findSpots(pos.x, pos.z, 120, 300, 1, { r: 4, minDensity: 3, inset: 30 })[0];
        at = sp ? { x: sp.x, z: sp.z } : { x: pos.x + 200, z: pos.z };
      }
      at.y = groundAt(at.x, at.z) ?? pos.y;
      return { def, at, d0: Math.max(60, hz(at, pos)), r: def.radius || 14 };
    },
    update(st, dt, pos) {
      const d = hz(st.at, pos), near = d < st.r && pos.y < st.at.y + 40 && pos.y > st.at.y - 30;
      return { done: near, line: st.def.text, prog: clamp(1 - d / st.d0, 0, 0.98), count: Math.round(d) + ' m',
        pins: [{ x: st.at.x, y: st.at.y + 2.6, z: st.at.z, css: '#ffd34a', icon: '◎', dist: true }], beam: st.at };
    },
    stop() {},
  },
  ko: {
    start(def, pos, last) {
      const c = last || { x: pos.x, z: pos.z }, n = def.count || 3, list = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.6;
        for (const r of [7, 5, 9, 3.5]) {
          const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
          const e = En.spawn(def.enemy || 'thug', x, z, { tier: def.tier || 1, group: 'story', homeX: c.x, homeZ: c.z, leash: 14 });
          if (e) { list.push(e); break; }
        }
      }
      return { def, at: c, n: list.length || n, list };
    },
    update(st, dt) {
      const left = En.aliveIn('story'), done = st.list.length === 0 || left === 0;   // (aucun spawn possible : on passe l'étape)
      const alive = st.list.filter(e => e && e.state !== 'dead' && e.hp > 0);
      return { done, line: st.def.text, prog: st.n ? (st.n - left) / st.n : 1, count: (st.n - left) + ' / ' + st.n,
        pins: alive.slice(0, 1).map(e => ({ x: e.x, y: e.y + 2.5, z: e.z, css: '#ff5a5a', icon: '☠', dist: true })), beam: null };
    },
    stop() { En.clearAll(); },
  },
};

/* --------------------------------------------------------------- balise 3D ------------------------------- */
function makeBeam() {
  const T = sv().T, color = 0xffd34a;
  const mk = (r, op, h) => { const m = new T.Mesh(new T.Cyl(r, r, h, 14, 1, true), new T.Basic({ color, transparent: true, opacity: op, depthWrite: false, blending: 2, side: 2 })); m.frustumCulled = false; return m; };
  const root = new T.Group(), col = mk(1.5, 0.2, 260), core = mk(0.32, 0.55, 260), ring = mk(1, 0.7, 1);
  col.position.y = core.position.y = 130; ring.scale.set(6, 0.4, 6); ring.position.y = 0.3;
  root.add(col, core, ring); root.visible = false; sv().scene.add(root);
  return { root, col, core, ring, color };
}
function setBeam(at, t) {
  if (!at) { if (beam) beam.root.visible = false; return; }
  if (!beam) beam = makeBeam();
  const p = sv().ctl.position, d = Math.hypot(at.x - p.x, at.z - p.z), f = clamp((d - 20) / 80, 0.25, 1), pu = 1 + Math.sin(t * 3) * 0.06;
  beam.root.position.set(at.x, at.y, at.z); beam.root.visible = true;
  beam.col.material.opacity = 0.2 * f; beam.core.material.opacity = 0.55 * f; beam.col.scale.x = beam.col.scale.z = pu; beam.ring.scale.set(6 * pu, 0.4, 6 * pu);
}
function killBeam() { if (beam) { beam.root.visible = false; } }

/* ------------------------------------------------------------ cartes plein écran ----------------------- */
const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
/** Affiche une carte (titre + lignes) et attend un clic / Entrée. Renvoie l'id du bouton choisi. */
function modal({ kicker, title, lines = [], buttons = [{ id: 'ok', text: 'Continuer' }] }) {
  return new Promise(res => {
    closeModal();
    const btns = buttons.map((b, i) => el('button', { type: 'button', class: i ? 'alt' : '', text: b.text, onclick: e => { e.stopPropagation(); finish(b.id); } }));
    modalEl = el('div', { id: 'sv-story' }, el('div', { class: 'st-card' },
      el('small', { text: kicker || 'MODE HISTOIRE' }), el('h2', { text: title }),
      ...lines.map((l, i) => { const p = el('p', { text: l }); p.style.animationDelay = (0.5 + i * 1.1) + 's'; return p; }),
      el('div', { class: 'st-btns' }, ...btns), touch ? null : el('em', { text: 'Entrée pour continuer' })));
    document.body.append(modalEl);
    const key = e => { if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); e.stopPropagation(); finish(buttons[0].id); } };
    function finish(id) { removeEventListener('keydown', key, true); closeModal(); res(id); }
    addEventListener('keydown', key, true);
  });
}
function closeModal() { if (modalEl) { modalEl.remove(); modalEl = null; } }

/* --------------------------------------------------------------- déroulement ---------------------------- */
function info() {
  if (!active || !step) return null;
  const ch = CHAPTERS[chIdx];
  return { kind: 'active', story: true, title: ch ? 'Ch. ' + (chIdx + 1) + ' · ' + ch.title : 'Histoire', icon: '📖', css: '#ffd34a', tier: 0, reward: 0,
    line: step.cur.line, prog: step.cur.prog, count: step.cur.count, time: null, pins: step.cur.pins || [] };
}

function placePlayer() {
  const s = sv(), gy = groundAt(START.x, START.z);
  if (gy === null) return;
  try { s.ctl.reset(new s.T.V3(START.x, gy + 0.3, START.z), START.yaw); } catch (e) { console.error(e); }
}

function enterStory() {
  active = true; flags.story = true; flags.storyInfo = info;
  try { Ms.resetAll(); } catch {}
  En.clearAll();
  window.dispatchEvent(new CustomEvent('hub-leave'));      // le mode histoire est solo : on quitte le salon
  window.__mp?.solo?.(true);
  emit('story-state', { active: true });
}
export function exitStory() {
  if (!active && !flags.story) return;
  active = false; flags.story = false; flags.storyInfo = null; busy = false;
  if (step) { try { STEPS[step.def.type].stop(step.st); } catch {} step = null; }
  killBeam(); closeModal(); En.clearAll();
  window.__mp?.solo?.(false);
  emit('story-state', { active: false });
}

async function runChapter() {
  const my = Symbol(); runChapter.id = my; busy = true;
  const live = () => active && runChapter.id === my;
  while (live()) {
    chIdx = Math.max(0, S().ch);
    const ch = CHAPTERS[chIdx];
    if (!ch || ch.soon) {   // pas encore écrit : écran « bientôt »
      const pick = await modal({ kicker: 'MODE HISTOIRE', title: (ch ? ch.title : 'La suite') + ' — bientôt', lines: ['La suite de l\'histoire arrive bientôt.', 'En attendant, tu peux rejouer le chapitre 1 ou retourner en mode libre.'],
        buttons: [{ id: 'free', text: 'Mode libre' }, { id: 'replay', text: 'Rejouer le chapitre 1' }] });
      if (!live()) return;
      if (pick === 'replay') { S().ch = 0; S().step = 0; commit(true); continue; }
      exitStory(); return;
    }
    // intro (seulement au début du chapitre)
    if (S().step === 0) {
      placePlayer();
      await modal({ kicker: 'MODE HISTOIRE · CHAPITRE ' + (chIdx + 1), title: ch.title, lines: ch.intro || [] });
      if (!live()) return;
    }
    // étapes
    let lastAt = null;
    while (live() && S().step < ch.steps.length) {
      stepIdx = S().step;
      const d = ch.steps[stepIdx], T0 = STEPS[d.type];
      if (!T0) { S().step++; continue; }
      const st = T0.start(d, sv().ctl.position, lastAt);
      step = { def: d, st, cur: { line: d.text, prog: 0, count: '', pins: [] } };
      emit('toast', { text: '📖 ' + d.text, kind: 'start' }); sfx('ui');
      const hint = d.hint && typeof d.hint === 'object' ? (touch ? d.hint.touch : d.hint.mouse) : d.hint;   // texte clavier/souris ou tactile
      if (hint) setTimeout(() => active && emit('toast', { text: hint, kind: 'info' }), 1800);
      await new Promise(res => { step.done = res; });
      if (!live()) return;
      lastAt = st.at || lastAt;
      T0.stop(st); step = null; killBeam();
      S().step++; commit(true); sfx('win');
      if (S().step < ch.steps.length) emit('toast', { text: 'Objectif atteint', kind: 'good' });
    }
    if (!live()) return;
    // fin du chapitre
    const coins = ch.reward || 0;
    state().coins += coins; S().chapters = [...new Set([...(S().chapters || []), ch.id])]; S().ch = chIdx + 1; S().step = 0; commit(true);
    sfx('win');
    const hasNext = CHAPTERS[chIdx + 1] && !CHAPTERS[chIdx + 1].soon;
    const pick = await modal({ kicker: 'CHAPITRE ' + (chIdx + 1) + ' TERMINÉ', title: ch.title, lines: [...(ch.outro || []), coins ? '+' + coins + ' ◎' : ''].filter(Boolean),
      buttons: hasNext ? [{ id: 'next', text: 'Chapitre suivant' }, { id: 'free', text: 'Mode libre' }] : [{ id: 'ok', text: 'Continuer' }] });
    if (!live()) return;
    if (pick === 'free') { exitStory(); return; }
  }
}

function startStory() {
  if (!bootReady()) { wantStart = true; return; }
  wantStart = false;
  if (active) return;
  enterStory();
  runChapter();
}

/* ------------------------------------------------------------------ boucle ----------------------------- */
function frame(now) {
  requestAnimationFrame(frame);
  if (wantStart && bootReady()) startStory();
  if (!active || !step || !bootReady()) return;
  const dt = Math.min(0.1, Math.max(0, (now - (last || now)) / 1000)); last = now;
  if (!window.__svPlaying()) return;
  const sc = sv();
  const r = STEPS[step.def.type].update(step.st, dt, sc.ctl.position);
  step.cur = r;
  setBeam(r.beam, now / 1000);
  if (r.done && step.done) { const f = step.done; step.done = null; f(); }
}
requestAnimationFrame(frame);

// Entrées : le menu envoie « story-start » ; « Jouer » (mode libre) envoie « story-exit ».
addEventListener('story-start', startStory);
addEventListener('story-exit', exitStory);

const api = { start: startStory, exit: exitStory, active: () => active, chapters: CHAPTERS, info };
window.__story = api;
export default api;
