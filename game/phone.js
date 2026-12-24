// Swing City — mode téléphone (toiles24, demande Léo-Paul ; toiles25 :
// joystick flottant sous le pouce + anti-réactualisations, téléphone seul).
// STRICTEMENT tactile : rien ne change au clavier, à la souris ni à la
// manette. Le déplacement analogique, la caméra au glisser, le saut et le
// plongeon restent ceux du moteur (joystick flottant bas-gauche, glisser
// ailleurs = caméra, boutons natifs saut/plongeon, multitouch natif) :
// cette couche les rend visibles et bien placés (phone.css), ajoute le
// bouton SENS maintenu (sens d'araignée), l'aide téléphone dans le menu,
// le conseil paysage en portrait, et force la qualité basse en Auto.

export const PHONE_BUTTONS = [
  { id: 'stick', label: 'Joystick', action: 'Se déplacer (à fond = sprinter)' },
  { id: 'camera', label: 'Glisser à droite', action: 'Caméra / visée' },
  { id: 'web-l', label: 'TOILE G', action: 'Toile main gauche maintenue' },
  { id: 'web-r', label: 'TOILE D', action: 'Toile main droite maintenue' },
  { id: 'wheel', label: 'TOILES', action: 'Maintenir + glisser : choisir le type de toile' },
  { id: 'jump', label: 'SAUT', action: 'Sauter' },
  { id: 'dive', label: 'PLONGEON', action: 'Plonger' },
  { id: 'sense', label: 'SENS', action: 'Sens d’araignée maintenu (monde ralenti)' },
  { id: 'pause', label: 'Pause', action: 'Menu pause / paramètres' },
  { id: 'view', label: 'VUE', action: 'Vue première personne on/off' },
];

/* Téléphone = pointeur principal grossier (doigt) + petit côté d'écran.
   Un PC tactile (pointeur fin principal) et une tablette ne sont pas
   concernés : leurs contrôles restent exactement comme avant. */
export function isPhoneMode({ coarse = false, maxTouchPoints = 0, width = 0, height = 0 } = {}) {
  const smallSide = Math.min(width || 0, height || 0);
  return !!coarse && maxTouchPoints > 0 && smallSide > 0 && smallSide <= 600;
}

/* Vecteur du joystick (même logique que le moteur : zone morte, rayon,
   sprint quand on pousse presque à fond). Exporté pour les tests. */
export function joystickVector(dx, dy, radius = 46, dead = 4) {
  const dist = Math.hypot(dx, dy);
  const mag = Math.min(1, Math.max(0, (dist - dead) / Math.max(1, radius - dead)));
  const k = dist > 0 ? mag / dist : 0;
  return { x: dx * k, y: -dy * k, magnitude: mag, sprint: mag > 0.91 };
}

/* Suivi multitouch : un doigt = un rôle, plusieurs rôles en même temps
   (joystick + caméra + toile + sens), relâchement propre par doigt. */
export function createTouchTracker() {
  const fingers = new Map(); // pointerId -> role
  return {
    down(id, role) { fingers.set(id, role); return role; },
    up(id) { const role = fingers.get(id) || null; fingers.delete(id); return role; },
    roleOf: id => fingers.get(id) || null,
    has: role => [...fingers.values()].includes(role),
    count: () => fingers.size,
    roles: () => [...new Set(fingers.values())],
    clear() { const roles = [...new Set(fingers.values())]; fingers.clear(); return roles; },
  };
}

/* Anti-réactualisation Safari (toiles25) : sur iPhone, la barre d'adresse
   qui se montre/se cache pendant le jeu change innerHeight de ~50-100 px
   sans changer la largeur. Le moteur écoute resize et réalloue tous ses
   buffers de rendu à chaque fois (fit() -> ctx.resize) : image qui
   « se réactualise », saccade, parfois perte de contexte. Garde : en jeu,
   un resize hauteur-seule <= 140 px (barre d'outils) est ignoré (le canvas
   fixed s'étire légèrement, aucun buffer réalloué) ; tout changement de
   largeur ou de hauteur franche (rotation, vrai redimensionnement) passe
   et devient la nouvelle référence. Téléphone uniquement : ce garde
   n'existe que si initPhone a détecté un téléphone ; sur PC, le hook
   bundle ne trouve rien et le resize natif est inchangé. */
export function createResizeGuard() {
  let ref = null;
  return {
    // true = ignorer ce resize (pas de réallocation), false = laisser passer
    ignore(width, height, playing) {
      if (!ref) { ref = { width, height }; return false; }
      if (width === ref.width && Math.abs(height - ref.height) <= 140) {
        if (playing) return true;      // barre Safari en jeu : on ignore
        ref = { width, height };       // au menu : on suit sans réallouer pour rien
        return true;
      }
      ref = { width, height };
      return false;
    },
    reset() { ref = null; },
  };
}

export function initPhone({ setSlowMo, settings, toggleView, isFirstPerson } = {}) {
  if (typeof document === 'undefined' || !document.body?.append) return null;
  const phone = isPhoneMode({
    coarse: typeof matchMedia !== 'undefined' && matchMedia('(pointer:coarse)').matches,
    maxTouchPoints: navigator?.maxTouchPoints || 0,
    width: innerWidth, height: innerHeight,
  });
  if (!phone) return null;
  document.body.classList.add('sv-phone');
  // Drapeau lu par rooms.js (multijoueur 15 Hz sur téléphone, 25 Hz PC
  // inchangé) et hook resize lu par le bundle patché. Posés UNIQUEMENT
  // ici, donc uniquement sur téléphone détecté : PC/manette intacts.
  const resizeGuard = createResizeGuard();
  (window.__sv ||= {}).phone = true;
  window.__sv.phoneResize = () => resizeGuard.ignore(innerWidth, innerHeight, playing());

  const tracker = createTouchTracker();
  const senseBtn = document.createElement('button');
  senseBtn.id = 'sv-sense-btn';
  senseBtn.type = 'button';
  senseBtn.dataset.phoneRole = 'sense';
  senseBtn.setAttribute('aria-label', 'Sens d’araignée : maintenir pour ralentir le monde');
  senseBtn.innerHTML = '<b>◉</b><small>SENS</small>';

  const viewBtn = document.createElement('button');
  viewBtn.id = 'sv-view-btn';
  viewBtn.type = 'button';
  viewBtn.dataset.phoneRole = 'view';
  viewBtn.setAttribute('aria-label', 'Vue première personne : activer ou désactiver');
  viewBtn.innerHTML = '<b>👁</b><small>VUE</small>';
  viewBtn.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    toggleView?.();
    viewBtn.classList.toggle('down', !!isFirstPerson?.());
  });
  viewBtn.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  viewBtn.addEventListener('contextmenu', e => e.preventDefault());

  const hint = document.createElement('div');
  hint.id = 'sv-rotate-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.textContent = '↻ Tourne ton téléphone en paysage, c’est plus facile';
  document.body.append(senseBtn, viewBtn, hint);

  const sensePointers = new Set();
  const setSense = on => {
    senseBtn.classList.toggle('down', on);
    setSlowMo?.('touch', on);
  };
  senseBtn.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    try { senseBtn.setPointerCapture(e.pointerId); } catch {}
    sensePointers.add(e.pointerId);
    tracker.down(e.pointerId, 'sense');
    setSense(true);
  });
  const senseUp = e => {
    if (!sensePointers.delete(e.pointerId)) return;
    tracker.up(e.pointerId);
    if (!sensePointers.size) setSense(false);
  };
  senseBtn.addEventListener('pointerup', senseUp);
  senseBtn.addEventListener('pointercancel', senseUp);
  senseBtn.addEventListener('lostpointercapture', senseUp);
  senseBtn.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  senseBtn.addEventListener('contextmenu', e => e.preventDefault());

  /* Pas de zoom pincé / double-tap / menu contextuel / sélection en jeu.
     Le pincement caméra du moteur (deux doigts sur le canvas) reste. */
  addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
  addEventListener('dblclick', e => {
    if (!e.target?.closest?.('#hub, #sv-pause, #mp-invite, input, textarea, select')) e.preventDefault();
  }, { passive: false });

  /* Clavier virtuel (pseudo / code salon) : le champ visé remonte dans
     l'écran au lieu de rester caché derrière le clavier iOS. */
  document.addEventListener('focusin', e => {
    if (e.target?.matches?.('#hub input')) {
      setTimeout(() => e.target.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 300);
    }
  });

  const releaseAll = () => {
    tracker.clear();
    if (sensePointers.size) { sensePointers.clear(); setSense(false); }
  };
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  /* Étiquettes FR sur les boutons natifs saut/plongeon (icônes seules
     avant) + pause bien nommée. Le moteur crée ses contrôles après nous :
     on complète dès qu'ils existent, une seule fois. */
  let labelled = false;
  const labelNative = () => {
    if (labelled) return;
    const jump = document.querySelector('.ink-controls [data-hold="jump"]');
    const dive = document.querySelector('.ink-controls [data-hold="dive"]');
    if (!jump || !dive) return;
    for (const [btn, text] of [[jump, 'SAUT'], [dive, 'PLONGEON']]) {
      btn.dataset.phoneRole = text === 'SAUT' ? 'jump' : 'dive';
      btn.setAttribute('aria-label', text === 'SAUT' ? 'Sauter' : 'Plonger');
      const tag = document.createElement('small');
      tag.className = 'sv-phone-label';
      tag.textContent = text;
      btn.append(tag);
    }
    document.querySelector('.ink-controls .pause')?.setAttribute('aria-label', 'Pause');
    labelled = true;
  };

  const playing = () => {
    const hub = document.getElementById('hub');
    const dawn = document.getElementById('dawn');
    return (!hub || hub.hidden) && !window.__sv?.input?.paused &&
      (!dawn || dawn.hidden || dawn.classList.contains('ready'));
  };

  let lastPlaying = null, portraitSince = 0, qualityForced = false;
  const tick = () => {
    labelNative();
    const on = playing();
    if (on !== lastPlaying) {
      lastPlaying = on;
      document.body.classList.toggle('sv-playing', on);
      senseBtn.classList.toggle('on', on);
      viewBtn.classList.toggle('on', on);
      viewBtn.classList.toggle('down', !!isFirstPerson?.());
      if (!on) releaseAll();
    }
    // Conseil paysage : seulement en portrait en jeu, quelques secondes.
    const portrait = innerHeight > innerWidth;
    if (on && portrait) {
      if (!portraitSince) portraitSince = performance.now();
      hint.classList.toggle('on', performance.now() - portraitSince < 7000);
    } else {
      portraitSince = 0;
      hint.classList.remove('on');
    }
    // Qualité Auto sur téléphone = basse (fluidité iPhone) ; un choix
    // explicite Basse/Haute dans les paramètres reste respecté.
    if (!qualityForced && settings?.get?.('quality') === 'auto' &&
        typeof window.__sv?.setQuality === 'function') {
      window.__sv.setQuality('low');
      qualityForced = true;
    }
  };
  tick();
  const timer = setInterval(tick, 250);
  return { tracker, senseBtn, viewBtn, resizeGuard, stop: () => clearInterval(timer) };
}
