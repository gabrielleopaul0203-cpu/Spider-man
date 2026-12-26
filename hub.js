// Menu SPIDERMAN : chargement, bouton Jouer, salons multijoueur (code à partager),
// connexion Google et synchro de la sauvegarde. Pas de mode histoire ni de boutique.
import { firebaseConfig } from './firebase-config.js';
import { initRooms, leaveRoom, currentRoom } from './game/rooms.js';

// Source unique de la version : badge accueil/chargement + pied du menu.
// À incrémenter à CHAQUE déploiement (avec le ?v= de index.html).
const VERSION_ID = 'v20261226-toiles34-shiketsu';
const VERSION = VERSION_ID + ' · nouveaux visuels des toiles : filet tissé, voile de soie, accroches.';
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const configured = !!(firebaseConfig && firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith('COLLE'));
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

/* ---------- Interface ---------- */
const hub = el('div', { id: 'hub' });
hub.innerHTML = `
<div class="card">
  <img class="game-logo-img" src="./logo.webp?v=20261226-toiles34-shiketsu" alt="Logo Swing City : silhouette qui se balance entre deux tours au crépuscule" width="512" height="512">
  <h1 class="game-logo">Swing <span>City</span></h1>
  <p class="version-badge" id="hub-version-badge">Version ${VERSION_ID}</p>
  <p class="creator">Swing City — créé par Léo-Paul</p>
  <p class="creator shiketsu">Version par Shiketsu</p>
  <p class="sub help-keys">Balance-toi entre les tours. <b>ZQSD</b> pour te déplacer, Espace pour sauter, Shift pour sprinter. Clic gauche = toile gauche, clic droit = toile droite. Maintiens Tab pour choisir ton type de toile (8 modes, illimités). Maintiens <b>E</b> = sens d’araignée (monde très ralenti, illimité). Touche <b>B</b> = vue première personne on/off. Touche L = classement. Échap = menu pause.</p>
  <p class="sub help-pad">🎮 <b>Manette</b> : stick gauche = te déplacer (à fond ou clic stick = sprinter), stick droit = caméra, <b>LT</b> = toile gauche, <b>RT</b> = toile droite, <b>A</b> = sauter, <b>B</b> = bond si une toile est tenue (lâche + projection), sinon plonger, <b>LB maintenu</b> = roue des toiles (jeu figé, stick droit pour choisir), <b>RB maintenu</b> = sens d’araignée (ralenti, illimité), croix gauche/droite = changer de toile, <b>R3</b> (clic stick droit) = vue première personne, <b>Start</b> = pause.</p>
  <p class="sub help-phone">📱 <b>Téléphone</b> : joystick où tu poses ton pouce à gauche pour te déplacer (pousse à fond pour sprinter), glisse ton doigt à droite pour la caméra et viser. <b>TOILE G / TOILE D</b> maintenus = toiles, <b>TOILES</b> maintenu + glisser = choisir le type de toile, <b>SAUT</b>, <b>PLONGEON</b>, <b>SENS</b> maintenu = sens d’araignée (monde ralenti), <b>VUE</b> = vue première personne on/off. Le paysage est plus facile.</p>
  <div class="bar"><i id="hub-bar"></i></div>
  <p class="state" id="hub-state">Chargement du jeu…</p>
  <button class="play" id="hub-play">▶ Jouer en solo</button>
  <p class="msg" id="hub-solo-note" style="text-align:center">Solo : aucune position envoyée au serveur. Les actualisations serveur ne tournent que dans un salon à deux.</p>

  <section>
    <h2>Salon multijoueur</h2>
    <div class="row" style="margin-bottom:8px">
      <input id="hub-pseudo" maxlength="24" placeholder="Ton pseudo" autocomplete="off" style="text-transform:none;letter-spacing:normal;text-align:left">
    </div>
    <div id="hub-room-out">
      <p class="msg" style="margin:0 0 6px"><b>Choisis le mode de jeu du salon :</b></p>
      <div id="hub-room-modes">
        <button class="alt room-mode" data-mode="libre" aria-pressed="true">
          <span class="room-mode-check">✓</span>
          <b>🕸️ Libre</b>
          <span>balade à deux, sans règles</span>
        </button>
        <button class="alt room-mode" data-mode="chat" aria-pressed="false">
          <span class="room-mode-check">✓</span>
          <b>🐱 Le chat</b>
          <span>le chat doit entrer dans les 10 m du chassé, chat plus rapide</span>
        </button>
      </div>
      <p class="msg" id="hub-room-mode-help" style="margin:0 0 8px"></p>
      <button id="hub-room-create" style="width:100%;margin-bottom:8px">Créer un salon 🕸️ Libre</button>
      <div class="row">
        <input id="hub-room-input" maxlength="6" placeholder="CODE" autocomplete="off">
        <button id="hub-room-join" class="alt">Rejoindre</button>
      </div>
      <p class="msg">Si le salon te le demande, connecte-toi avec Google (section « Compte » plus bas).</p>
    </div>
    <div id="hub-room-in" hidden>
      <p class="code" id="hub-room-code"></p>
      <p id="hub-room-mode"></p>
      <p class="msg" id="hub-room-tag-help" hidden style="margin:0 0 8px">🐱 <b>Le chat</b> : à 2 joueurs, compte à rebours 3-2-1 puis le chat (plus rapide) doit entrer dans la zone de 10 m autour de l'autre (anneau rouge + flèche pour le trouver). Touché = les rôles s'inversent, 3 s d'immunité et il faut s'éloigner de plus de 10 m avant le prochain touché. Clique sur Jouer !</p>
      <p class="msg" style="margin:0 0 8px">🐱 <b>Invitation :</b> dans la liste des joueurs, clique « Inviter au chat » : l’autre joueur voit une notification à l’écran et a <b>15 secondes</b> pour accepter (Entrée / manette A) ou refuser (Échap / manette B). Accepté = partie du chat lancée (ou relancée) pour tout le salon.</p>
      <div class="row" style="margin-bottom:8px">
        <button id="hub-room-copy" class="alt">Copier le code</button>
        <button id="hub-room-leave" class="alt">Quitter le salon</button>
      </div>
      <p class="state" id="hub-room-count"></p>
      <ul id="hub-room-players"></ul>
    </div>
  </section>

  <section>
    <h2>Compte</h2>
    <div id="hub-out"><button id="hub-login" class="alt" style="width:100%">Se connecter avec Google</button>
      <p class="msg" id="hub-cfg" hidden>Firebase n'est pas encore configuré : colle ta vraie clé API dans firebase-config.js (voir NOTES.md). Le jeu marche sans compte.</p></div>
    <div id="hub-in" hidden>
      <div class="who"><img id="hub-photo" alt="" referrerpolicy="no-referrer"><span id="hub-name"></span><button class="alt" id="hub-logout">Quitter</button></div>
      <p class="state" id="hub-sync"></p>
    </div>
    <p class="msg" id="hub-msg"></p>
  </section>
  <p class="state" id="hub-version">${VERSION}</p>
  <p class="credits"><b>Swing City — créé par Léo-Paul</b><br>
  Base du jeu : <a href="https://github.com/earthtojake/swingverse" target="_blank" rel="noopener">Swingverse par earthtojake</a> (licence MIT)</p>
</div>`;
const fab = el('button', { id: 'hub-btn', type: 'button' }, '☰ Menu');
document.body.append(hub, fab);
$('#hub-pseudo', hub).value = store.get('hub_pseudo') || '';
// Le jeu écoute le clavier sur la page : on l'isole du menu.
for (const t of ['keydown', 'keyup', 'keypress']) hub.addEventListener(t, e => e.stopPropagation());

const show = () => { hub.hidden = false; fab.style.display = 'none'; try { document.exitPointerLock?.(); } catch {} };
const hide = () => {
  hub.hidden = true; fab.style.display = 'block';
  // Le focus ne doit pas rester piégé dans le menu caché : ses touches sont
  // isolées du jeu (stopPropagation ci-dessus), donc ZQSD ne bougerait plus.
  try { if (hub.contains(document.activeElement)) document.activeElement.blur(); } catch {}
  // Si le moteur est en pause (Échap, classement, souris déverrouillée),
  // « Jouer » doit vraiment reprendre la partie, pas juste cacher le menu.
  try {
    if (window.__sv?.input?.paused) {
      const esc = new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true });
      esc.__svForward = true; dispatchEvent(esc);
    }
  } catch {}
  // Verrouiller la souris tout de suite (geste utilisateur du clic Jouer) :
  // regard + toiles actifs sans un deuxième clic sur le canvas.
  try {
    const dawn = document.getElementById('dawn');
    const ready = !dawn || dawn.hidden || dawn.classList.contains('ready');
    if (ready && matchMedia('(pointer:fine)').matches && !document.pointerLockElement)
      document.getElementById('scene')?.requestPointerLock?.()?.catch?.(() => {});
  } catch {}
};
$('#hub-play', hub).onclick = hide;
fab.onclick = show;
const msg = t => { $('#hub-msg', hub).textContent = t || ''; };

/* ---------- Chargement : on lit la progression du jeu ---------- */
let startFirebase = () => {};
{
  const bar = $('#hub-bar', hub), state = $('#hub-state', hub);
  const t = setInterval(() => {
    const dawn = document.getElementById('dawn');
    const pct = parseInt(document.getElementById('dawn-percent')?.textContent || '', 10);
    const done = !dawn || dawn.hidden || dawn.classList.contains('ready');
    if (done && document.readyState === 'complete' && performance.now() > 1500) {
      bar.style.width = '100%'; state.textContent = 'Prêt !'; clearInterval(t);
      // Le SDK Firebase ne se charge qu'une fois la map prête : il ne doit
      // pas concurrencer le chargement du jeu (réseau + CPU).
      startFirebase();
    } else {
      if (!isNaN(pct)) bar.style.width = Math.min(pct, 99) + '%';
      state.textContent = 'Chargement du jeu…' + (isNaN(pct) ? '' : ' ' + pct + '%');
    }
  }, 250);
}

/* ---------- Firebase : connexion Google + synchro de la sauvegarde ---------- */
if (!configured) {
  $('#hub-cfg', hub).hidden = false;
  $('#hub-login', hub).disabled = true;
} else {
  let started = false;
  startFirebase = () => {
    if (started) return; started = true;
    init().catch(e => { console.error(e); $('#hub-cfg', hub).hidden = false; $('#hub-cfg', hub).textContent = 'Firebase indisponible : ' + e.message; });
  };
  // Si Léo-Paul veut un salon / la connexion avant la fin du chargement,
  // on lance Firebase tout de suite à sa demande (premier clic = préparation).
  for (const id of ['#hub-room-create', '#hub-room-join', '#hub-login']) {
    const b = $(id, hub);
    if (b) b.onclick = () => { startFirebase(); msg('Préparation du salon… reclique dans un instant.'); };
  }
}

async function init() {
  // Base temps réel : utilisée seulement si la config donne son adresse.
  // Sinon les positions des salons passent par Firestore (game/rooms.js).
  const hasRTDB = !!firebaseConfig.databaseURL;
  const [{ initializeApp }, A, F, D] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js'), hasRTDB ? import(SDK + 'firebase-database.js') : null,
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const rtdb = hasRTDB ? D.getDatabase(app) : null;
  let user = null, syncReady = false, lastPushed = '';

  $('#hub-login', hub).onclick = async () => {
    const provider = new A.GoogleAuthProvider();
    try {
      // Si on est en compte invité (salon), on rattache Google au même compte.
      if (auth.currentUser?.isAnonymous) {
        try {
          await A.linkWithPopup(auth.currentUser, provider);
          await onUser(auth.currentUser); // un rattachement ne déclenche pas onAuthStateChanged
          return;
        } catch (e) {
          if (e.code !== 'auth/credential-already-in-use') throw e;
          // Compte Google déjà existant : on quitte le salon invité avant d'en changer.
          if (currentRoom()) await leaveRoom();
          const cred = A.GoogleAuthProvider.credentialFromError(e);
          if (cred) { await A.signInWithCredential(auth, cred); return; }
        }
      }
      await A.signInWithPopup(auth, provider);
    } catch (e) { if (e.code !== 'auth/popup-closed-by-user') msg('Connexion impossible : ' + (e.code || e.message)); }
  };
  $('#hub-logout', hub).onclick = async () => {
    await pushSave(); syncReady = false;
    if (currentRoom()) await leaveRoom();
    await A.signOut(auth);
  };

  /* --- Synchronisation de la sauvegarde (localStorage <-> Firestore users/{uid}) --- */
  // Uniquement les clés du jeu : sur github.io, le localStorage est commun à tous
  // les sites du même compte GitHub, on ne copie ni n'écrase les leurs.
  const ownKey = k => /^(swing|sv_)/.test(k);
  const snapshot = () => {
    const o = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (ownKey(k)) o[k] = localStorage.getItem(k); } } catch {}
    return o;
  };
  const syncMsg = t => { $('#hub-sync', hub).textContent = t; };

  async function pushSave() {
    if (!user || !syncReady) return;
    const data = JSON.stringify(snapshot());
    if (data === lastPushed) return;
    if (data.length > 900000) return syncMsg('Sauvegarde trop grosse pour la synchro.');
    const updatedAt = Date.now();
    try {
      await F.setDoc(F.doc(db, 'users', user.uid), { data, updatedAt });
      lastPushed = data; store.set('hub_lastSync', String(updatedAt));
      syncMsg('Synchronisé à ' + new Date(updatedAt).toLocaleTimeString());
    } catch (e) { syncMsg('Synchro échouée : ' + (e.code || e.message)); }
  }

  async function firstSync() {
    syncMsg('Synchronisation…');
    const ref = F.doc(db, 'users', user.uid);
    const snap = await F.getDoc(ref);
    const localSync = Number(store.get('hub_lastSync') || 0);
    const hasLocal = Object.keys(snapshot()).length > 0;
    if (snap.exists()) {
      const cloud = snap.data();
      let useCloud = cloud.updatedAt > localSync;
      if (useCloud && localSync === 0 && hasLocal)
        useCloud = confirm('Une sauvegarde existe dans ton compte.\nOK = utiliser celle du compte\nAnnuler = garder celle de cet appareil');
      if (useCloud) {
        try {
          const o = JSON.parse(cloud.data);
          for (const [k, v] of Object.entries(o)) if (ownKey(k)) store.set(k, v);
          store.set('hub_lastSync', String(cloud.updatedAt));
          lastPushed = cloud.data;
          if (!sessionStorage.getItem('hub_reloaded')) { sessionStorage.setItem('hub_reloaded', '1'); location.reload(); return; }
        } catch (e) { syncMsg('Sauvegarde du compte illisible.'); }
      } else lastPushed = cloud.data;
    }
    sessionStorage.removeItem('hub_reloaded');
    syncReady = true;
    await pushSave();
  }
  setInterval(pushSave, 30000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pushSave(); });
  addEventListener('pagehide', () => { pushSave(); });

  /* --- État de connexion --- */
  initRooms({ A, F, D, auth, db, rtdb, hub, say: msg });

  async function onUser(u) {
    const googleUser = u && !u.isAnonymous ? u : null;
    user = googleUser;
    $('#hub-out', hub).hidden = !!googleUser; $('#hub-in', hub).hidden = !googleUser;
    if (googleUser) {
      // Après un rattachement invité → Google, nom et photo sont dans providerData.
      const info = googleUser.providerData?.[0] || {};
      const fullName = googleUser.displayName || info.displayName || '';
      const photoURL = googleUser.photoURL || info.photoURL || '';
      $('#hub-name', hub).textContent = fullName || googleUser.email || info.email || 'Connecté';
      const photo = $('#hub-photo', hub);
      if (photoURL) { photo.src = photoURL; photo.hidden = false; } else photo.hidden = true;
      const pseudoInput = $('#hub-pseudo', hub);
      if (!pseudoInput.value && fullName) pseudoInput.value = fullName.slice(0, 24);
      try { await firstSync(); } catch (e) { syncMsg('Synchro échouée : ' + (e.code || e.message)); }
    } else { syncMsg(''); }
  }
  A.onAuthStateChanged(auth, onUser);
}
