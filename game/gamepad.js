// SPIDERMAN : manette (Gamepad API, mapping standard Xbox / PlayStation).
// Demande Léo-Paul (toiles12) : « ajoute le compatible manette, sans pour
// autant toucher aux touches clavier ». Clavier/souris/tactile inchangés.
//
// Le moteur a déjà un support manette natif : stick gauche = déplacement,
// stick droit = caméra (zones mortes 0,16 / 0,14), A = saut, B = plongeon,
// Start = pause, navigation des menus en pause. On le garde tel quel.
// Conflits neutralisés dans le bundle (tools/patch_game.py, pad-*) :
// RT ne fait plus le grip natif à point auto-choisi, LT ne sprinte plus,
// LB/RB ne zooment plus, caméra figée roue ouverte. Sprint = stick gauche
// à fond ou clic stick gauche (L3).
// Ici, uniquement ce qui manquait, par les MÊMES chemins que la souris :
//   LT = toile main gauche, RT = toile main droite (press/release webs.js,
//        point exact visé verrouillé, comme les clics)
//   LB maintenu = roue des toiles (jeu figé, comme Tab), stick droit =
//        choisir le segment, relâcher LB = valider et repartir
//   RB maintenu = spider-sense (ralenti x0,07, toiles14 ; RB ne change
//        plus de toile, croix gauche/droite seulement)
//   B avec une toile tenue = bond (lâche + projection, toiles13) ;
//        B sans toile = plongeon natif inchangé
//   R3 (clic stick droit) = vue première personne on/off (toiles32)
//   A dans le menu = Jouer (en jeu, A = saut natif, jamais une toile)
//   Menu pause ouvert : stick gauche / croix = naviguer, A = valider,
//        B / Start = reprendre (natifs moteur)

export const PAD_BTN = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7,
  BACK: 8, START: 9, L3: 10, R3: 11,
  DUP: 12, DDOWN: 13, DLEFT: 14, DRIGHT: 15,
};
export const TRIGGER_ON = 0.3;    // seuil d'appui des gâchettes analogiques
export const TRIGGER_OFF = 0.2;   // seuil de relâchement (hystérésis)
export const WHEEL_DEAD = 0.25;   // zone morte du stick droit dans la roue

/* Vecteur stick avec zone morte radiale, magnitude renormalisée 0..1. */
export function stickVector(x, y, dead = 0.15) {
  const m = Math.hypot(x || 0, y || 0);
  if (m < dead) return { x: 0, y: 0, mag: 0 };
  const k = Math.min(1, (m - dead) / (1 - dead)) / m;
  return { x: x * k, y: y * k, mag: Math.min(1, (m - dead) / (1 - dead)) };
}

const btnVal = (pad, i) => {
  const b = pad?.buttons?.[i];
  if (!b) return 0;
  return Math.max(b.value || 0, b.pressed ? 1 : 0);
};

/* Machine à états manette, testable avec une fausse manette.
   deps : press(key,src), release(key), slotSrc(key)->src|null,
          wheelOpen()->bool, wheelClose(select), wheelAim(dx,dy), wheelIsOpen(),
          cycle(dir), inGame()->bool, hubOpen()->bool, play(), toast(text),
          leap()->bool, onBLeapHeld(bool), slowMo(on), pauseOpen()->bool,
          pauseNav(step) */
export function createGamepad(deps) {
  const trig = { L: false, R: false };   // gâchette considérée appuyée
  const claimed = { L: false, R: false }; // toile réellement lancée par la manette
  let wheelByPad = false;
  let bLeapHeld = false;                  // B a déclenché un bond : pas de plongeon tant que B tenu
  let rbHeld = false;                     // RB maintenu = spider-sense
  let navAt = 0, navDir = '';             // répétition stick gauche dans le menu pause
  let prev = [];                          // boutons au poll précédent (fronts)
  let seenIndex = null;

  function releaseWeb(key) {
    if (claimed[key]) { claimed[key] = false; deps.release(key); }
  }
  function releaseAll() {
    releaseWeb('L'); releaseWeb('R');
    trig.L = trig.R = false;
    if (rbHeld) { rbHeld = false; deps.slowMo?.(false); }
    if (bLeapHeld) { bLeapHeld = false; deps.onBLeapHeld?.(false); }
    if (wheelByPad) { wheelByPad = false; deps.wheelClose(false); } // dégel garanti
  }

  function poll(pad) {
    if (!pad || !pad.connected) {           // déconnexion : tout relâcher proprement
      if (seenIndex !== null) { seenIndex = null; releaseAll(); prev = []; }
      return;
    }
    if (seenIndex !== pad.index) {
      seenIndex = pad.index;
      deps.toast?.('🎮 Manette connectée');
      prev = pad.buttons.map((_, i) => btnVal(pad, i) > 0.5);
      return;                               // pas de front fantôme à la connexion
    }
    const now = pad.buttons.map((_, i) => btnVal(pad, i) > 0.5);
    const edge = i => now[i] && !prev[i];
    const inGame = deps.inGame();
    // Notification d'invitation au chat ouverte (toiles18) : A/B répondent à
    // l'invitation (rooms.js), pas de bond ni de Jouer en plus.
    if (deps.inviteOpen?.()) { prev = now; return; }

    // A dans le menu = Jouer. En jeu, A est le saut natif du moteur : on n'y touche pas.
    if (edge(PAD_BTN.A) && deps.hubOpen()) deps.play?.();

    if (deps.pauseOpen?.()) {               // menu pause : naviguer, aucune toile
      releaseAll();
      if (edge(PAD_BTN.A)) deps.pauseNav?.(0);
      const ax = pad.axes?.[0] || 0, ay = pad.axes?.[1] || 0;
      const dir = Math.abs(ay) > 0.6 ? (ay > 0 ? 'd' : 'u')
        : Math.abs(ax) > 0.6 ? (ax > 0 ? 'r' : 'l') : '';
      const t = Date.now();
      if (dir && (dir !== navDir || t - navAt > 230)) {
        navDir = dir; navAt = t;
        deps.pauseNav?.(dir === 'd' ? 2 : dir === 'u' ? -2 : dir === 'r' ? 1 : -1);
      } else if (!dir) navDir = '';
      prev = now;
      return;
    }
    if (!inGame) {                          // menu ouvert : aucune toile, roue fermée
      releaseAll();
      prev = now;
      return;
    }

    // Bond B (toiles13) : toile tenue -> lâcher + projection. Sans toile,
    // leap() rend false et B reste le plongeon natif du moteur.
    if (edge(PAD_BTN.B) && deps.leap?.()) {
      bLeapHeld = true;
      deps.onBLeapHeld?.(true);             // le bundle coupe le plongeon tant que B tenu
      claimed.L = claimed.R = false;        // toiles lâchées par le bond
    }
    if (!now[PAD_BTN.B] && bLeapHeld) { bLeapHeld = false; deps.onBLeapHeld?.(false); }

    // Spider-sense RB maintenu (toiles13) : ralenti illimité, relâcher = normal.
    if (now[PAD_BTN.RB] !== rbHeld) { rbHeld = now[PAD_BTN.RB]; deps.slowMo?.(rbHeld); }

    // Roue des toiles : LB maintenu (comme Tab), stick droit choisit.
    if (now[PAD_BTN.LB] && !wheelByPad && !deps.wheelIsOpen()) {
      if (deps.wheelOpen()) wheelByPad = true;
    }
    if (wheelByPad) {
      if (!now[PAD_BTN.LB]) { wheelByPad = false; deps.wheelClose(true); }
      else {
        const s = stickVector(pad.axes?.[2] || 0, pad.axes?.[3] || 0, WHEEL_DEAD);
        if (s.mag > 0) deps.wheelAim(s.x, s.y);   // caméra figée par le bundle (wheelFrozen)
      }
    }

    // Toiles : LT = main gauche, RT = main droite, même chemin que les clics.
    for (const [key, idx] of [['L', PAD_BTN.LT], ['R', PAD_BTN.RT]]) {
      const v = btnVal(pad, idx);
      if (!trig[key] && v > TRIGGER_ON) {
        trig[key] = true;
        if (!deps.slotSrc(key)) {           // main libre : la manette la prend
          claimed[key] = true;
          deps.press(key, 'pad');
        }                                   // sinon souris/tactile la tient : on ne vole pas
      } else if (trig[key] && v < TRIGGER_OFF) {
        trig[key] = false;
        releaseWeb(key);
      }
    }

    // Vue première personne : R3 bascule (B manette reste bond/plongeon).
    if (edge(PAD_BTN.R3) && !deps.wheelIsOpen()) deps.toggleView?.();

    // Changement rapide de toile : croix gauche/droite seulement
    // (RB = spider-sense depuis toiles13).
    if (!deps.wheelIsOpen()) {
      if (edge(PAD_BTN.DRIGHT)) deps.cycle(1);
      else if (edge(PAD_BTN.DLEFT)) deps.cycle(-1);
    }
    prev = now;
  }

  return { poll, releaseAll, state: () => ({ trig: { ...trig }, claimed: { ...claimed }, wheelByPad, seenIndex, bLeapHeld, rbHeld }) };
}

/* Branchement navigateur : un seul poll par frame, seulement si une
   manette est là. Le déplacement/caméra/saut/pause restent natifs moteur. */
export function initGamepad(deps) {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
  const ctl = createGamepad(deps);
  const pick = () => {
    const pads = navigator.getGamepads?.() || [];
    for (const p of pads) if (p?.connected && p.axes.length >= 4 && p.buttons.length >= 16) return p;
    return null;
  };
  addEventListener('gamepaddisconnected', () => ctl.poll(pick()));
  const tick = () => {
    requestAnimationFrame(tick);
    if (document.hidden) return;
    ctl.poll(pick());
  };
  requestAnimationFrame(tick);
  return ctl;
}
