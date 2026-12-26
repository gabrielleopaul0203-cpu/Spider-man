// SPIDERMAN : modes de toile + roue de sélection (style roue d'armes GTA).
// Maintenir Tab = roue ouverte, bouger la souris vers un mode, relâcher Tab = choisi.
// Tactile : bouton TOILES maintenu, glisser vers un mode, relâcher = choisi.
// Tous les modes sont ILLIMITÉS : pas de jauge d'énergie, pas de coût, pas de cooldown
// (choix explicite de Léo-Paul le 2026-12-23).
// Les effets de chaque mode sont dans game/webs.js ; ici : définitions, état, roue, HUD.

export const MODES = [
  { id: 'classic',  name: 'Classique',       icon: 'icons/mode-classic.webp?v=20261223-toiles11', color: '#fff6e6', desc: 'Balancement normal' },
  { id: 'zip',      name: 'Remontée rapide', icon: 'icons/mode-zip.webp?v=20261223-toiles11', color: '#ff9f43', desc: 'Balancement classique + tu remontes vite le long de la toile' },
  { id: 'elastic',  name: 'Élastique',       icon: 'icons/mode-elastic.webp?v=20261223-toiles11', color: '#ff5d8f', desc: 'Balancement classique, énorme boost lance-pierre quand tu relâches' },
  { id: 'longue',   name: 'Longue portée',   icon: 'icons/mode-longue.webp?v=20261223-toiles11', color: '#7be495', desc: 'Comme la classique jusqu’à 600 m, et remonte un peu' },
  { id: 'double',   name: 'Double toile',    icon: 'icons/mode-double.webp?v=20261223-toiles11', color: '#c39bff', desc: 'Un clic tire les deux mains en même temps' },
  { id: 'filet',    name: 'Filet trampoline',icon: 'icons/mode-filet.webp?v=20261223-toiles11', color: '#9ff0e0', desc: 'Pose un filet qui te fait rebondir (10 s)' },
  { id: 'auto',     name: 'Automatique',     icon: 'icons/mode-auto.webp?v=20261226-toiles34-shiketsu', color: '#54f0ff', desc: 'Aucun bouton : regarde où tu veux aller, les toiles se tirent toutes seules gauche-droite. Clic = forcer, puis ça reprend. Changer de mode = arrêter' },
  { id: 'para',     name: 'Parachute',       icon: 'icons/mode-para.webp?v=20261223-toiles11', color: '#ffe28a', desc: 'Maintiens le clic en chute : parachute de toile, freine et plane' },
];
export const modeById = id => MODES.find(m => m.id === id) || MODES[0];

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

let current = modeById(store.get('sv_web_mode') === 'electric' ? 'auto' : (store.get('sv_web_mode') || 'classic')); // migration électrique -> automatique
export const getMode = () => current;

/* Segment de roue visé par un vecteur (dx,dy) : 0 = haut, sens horaire. -1 si trop près du centre. */
export function segmentIndex(dx, dy, n = MODES.length, dead = 24) {
  if (Math.hypot(dx, dy) < dead) return -1;
  let a = Math.atan2(dx, -dy);                    // 0 en haut, horaire positif
  if (a < 0) a += Math.PI * 2;
  return Math.floor(((a + Math.PI / n) % (Math.PI * 2)) / (Math.PI * 2 / n)) % n;
}

let flashEl = null, flashTimer = 0;
/* Pas de pastille texte sous le viseur (retirée à la demande de Léo-Paul,
   toiles7) : le mode se lit à la couleur du viseur (--sv-mode, aim.css). */
function paintModeColor() {
  try { document.documentElement.style.setProperty('--sv-mode', current.color); } catch {}
}
export function setMode(id) {
  const m = modeById(id === 'electric' ? 'auto' : id);
  const changed = m.id !== current.id;
  current = m;
  store.set('sv_web_mode', m.id);
  paintModeColor();
  return changed;
}
/* Toile suivante/précédente (manette RB / croix, toiles12). */
export function cycleMode(dir) {
  const i = (MODES.indexOf(current) + dir + MODES.length) % MODES.length;
  setMode(MODES[i].id);
  flashMsg(MODES[i].name);
  return MODES[i];
}
/* Petit message temporaire au centre (ex. « ⚡ Ralenti ! »). */
export function flashMsg(text) {
  if (!flashEl) return;
  flashEl.textContent = text;
  flashEl.classList.add('on');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => flashEl.classList.remove('on'), 1600);
}

/* ---------- Roue + HUD (DOM, seulement dans un vrai navigateur) ---------- */
export function initWheel() {
  if (typeof document === 'undefined' || !document.body?.append || !document.createElement) return;
  const playing = () => !!window.__svPlaying?.();
  // Roue accessible dès que le menu est fermé, même si le jeu est en pause
  // (classement ouvert, dawn pas "ready"...) : __svPlaying trop strict a pu
  // empêcher l'ouverture chez Léo-Paul. Le menu hub reste le seul blocage.
  const inGame = () => { try { const hub = document.getElementById('hub'); return !hub || hub.hidden; } catch { return playing(); } };
  const touch = typeof matchMedia !== 'undefined' && (matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window);

  flashEl = document.createElement('div');
  flashEl.id = 'sv-mode-flash';

  const wheel = document.createElement('div');
  wheel.id = 'sv-wheel';
  wheel.hidden = true;
  const R = 150, r0 = 62;
  const segPath = i => {
    const a0 = (i - 0.5) * Math.PI / 4 - Math.PI / 2, a1 = (i + 0.5) * Math.PI / 4 - Math.PI / 2;
    const p = (r, a) => `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`;
    return `M${p(r0, a0)} L${p(R, a0)} A${R},${R} 0 0 1 ${p(R, a1)} L${p(r0, a1)} A${r0},${r0} 0 0 0 ${p(r0, a0)} Z`;
  };
  wheel.innerHTML = `<div class="sv-wheel-ring"><svg viewBox="-170 -170 340 340">` +
    MODES.map((m, i) => `<path class="seg" data-i="${i}" d="${segPath(i)}" style="--c:${m.color}"/>`).join('') +
    `</svg>` +
    MODES.map((m, i) => {
      const a = i * Math.PI / 4 - Math.PI / 2, d = 108;
      return `<div class="sv-wheel-item" data-i="${i}" style="transform:translate(${(d * Math.cos(a)).toFixed(0)}px,${(d * Math.sin(a)).toFixed(0)}px) translate(-50%,-50%);--c:${m.color}"><img src="${m.icon}" alt="" draggable="false"><span>${m.name}</span></div>`;
    }).join('') +
    `<div class="sv-wheel-center"><img alt="" draggable="false"><b></b><span></span></div></div>`;
  const segs = [...wheel.querySelectorAll('.seg')];
  const items = [...wheel.querySelectorAll('.sv-wheel-item')];
  const centerImg = wheel.querySelector('.sv-wheel-center img');
  const centerB = wheel.querySelector('.sv-wheel-center b');
  const centerS = wheel.querySelector('.sv-wheel-center span');

  let open = false, hi = MODES.indexOf(current), vx = 0, vy = 0;
  /* Jeu figé tant que la roue est ouverte (demande Léo-Paul, toiles7) :
     le bundle ne fait plus avancer la simulation (wheelFrozen), mais le
     rendu, la roue et la sélection souris continuent. Relâcher = reprise
     immédiate, état du balancement intact (rien n'a bougé pendant le gel). */
  const setFrozen = v => { try { (window.__sv || (window.__sv = {})).wheelFrozen = v; } catch {} };
  function paint() {
    segs.forEach((s, i) => s.classList.toggle('hi', i === hi));
    items.forEach((s, i) => s.classList.toggle('hi', i === hi));
    if (centerImg.dataset.src !== MODES[hi].icon) { centerImg.dataset.src = MODES[hi].icon; centerImg.src = MODES[hi].icon; }
    centerB.textContent = MODES[hi].name;
    centerB.style.color = MODES[hi].color;
    centerS.textContent = MODES[hi].desc;
  }
  function openWheel() {
    if (open || !inGame()) return false;
    open = true; hi = MODES.indexOf(current); vx = vy = 0;
    wheel.hidden = false; paint(); setFrozen(true);
    return true;
  }
  function closeWheel(select) {
    if (!open) return;
    open = false; wheel.hidden = true; setFrozen(false);
    if (select) setMode(MODES[hi].id);
  }
  function aim(dx, dy) {
    vx = Math.max(-220, Math.min(220, vx + dx));
    vy = Math.max(-220, Math.min(220, vy + dy));
    const i = segmentIndex(vx, vy);
    if (i >= 0 && i !== hi) { hi = i; paint(); }
  }

  /* Clavier : Tab maintenu = roue. ATTENTION conflit moteur : dans le bundle,
     Tab ouvre le classement (leaderboard, qui met aussi le jeu en pause).
     preventDefault seul ne suffit pas : il faut stopper la propagation en
     capture, sinon le handler du bundle (bubble sur window) reçoit quand même
     l'événement et ouvre son menu par-dessus la roue (bug vu par Léo-Paul).
     Le classement reste accessible avec la touche L (libre ; M = musique
     dans le moteur) : on lui renvoie un faux Tab marqué __svForward, que ce
     handler laisse passer. Pendant que la roue est ouverte, on intercepte
     aussi la souris (capture) pour que la caméra ne tourne pas. */
  const typing = e => e.target?.isContentEditable ||
    e.target?.matches?.('textarea, input, select');
  addEventListener('keydown', e => {
    if (e.code === 'Tab' && !e.__svForward) {
      if (!inGame() || typing(e)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      if (!e.repeat) openWheel();
    } else if (e.code === 'KeyL' && inGame() && !typing(e) && !e.repeat) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      const fwd = new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true });
      fwd.__svForward = true;
      dispatchEvent(fwd);                            // classement du moteur
    } else if (inGame() && /^(Digit|Numpad)[1-8]$/.test(e.code)) {
      // e.code (position physique) : sur AZERTY, la rangée du haut donne
      // & é " ' ( - è _ sans Shift, e.key vaudrait '&', pas '1'.
      setMode(MODES[+e.code.slice(-1) - 1].id);      // sélection rapide 1..8
    }
  }, true);
  addEventListener('keyup', e => {
    if (e.code === 'Tab' && open) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      closeWheel(true);
    }
  }, true);
  addEventListener('mousemove', e => {
    if (!open) return;
    e.stopPropagation(); e.preventDefault();
    aim(e.movementX || 0, e.movementY || 0);
  }, true);
  addEventListener('blur', () => closeWheel(false));

  /* Tactile : bouton TOILES maintenu, glisser, relâcher. */
  let btn = null;
  if (touch) {
    btn = document.createElement('button');
    btn.id = 'sv-wheel-btn'; btn.type = 'button';
    btn.setAttribute('aria-label', 'Choisir le type de toile');
    btn.innerHTML = '<img src="icons/mode-classic.webp?v=20261223-toiles11" alt=""><small>TOILES</small>';
    let pid = null, sx = 0, sy = 0;
    btn.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      if (!openWheel()) return;
      pid = e.pointerId; sx = e.clientX; sy = e.clientY;
      try { btn.setPointerCapture(pid); } catch {}
    });
    btn.addEventListener('pointermove', e => {
      if (pid !== e.pointerId || !open) return;
      vx = vy = 0; aim(e.clientX - sx, e.clientY - sy);
    });
    const up = e => { if (pid === e.pointerId) { pid = null; closeWheel(true); } };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }

  document.body.append(flashEl, wheel, ...(btn ? [btn] : []));
  paintModeColor();
  let lastBtn = null;
  const tick = () => {
    requestAnimationFrame(tick);
    if (document.hidden) return;
    const on = playing();
    if (btn && (on || open) !== lastBtn) { btn.classList.toggle('on', on || open); lastBtn = on || open; }
    if (open && !inGame()) closeWheel(false);
  };
  requestAnimationFrame(tick);
  // Manette (toiles12) : visée absolue au stick droit, vecteur -1..1.
  function aimStick(dx, dy) {
    if (!open) return;
    vx = Math.max(-220, Math.min(220, dx * 220));
    vy = Math.max(-220, Math.min(220, dy * 220));
    const i = segmentIndex(vx, vy);
    if (i >= 0 && i !== hi) { hi = i; paint(); }
  }
  // Pour vérification navigateur / debug / manette.
  (window.__sv || (window.__sv = {})).wheel = { open: openWheel, close: closeWheel, isOpen: () => open, hi: () => hi, aim: aimStick };
}
