// Menu SPIDERMAN : chargement, connexion Google, synchro de la sauvegarde, salons par code.
import { firebaseConfig } from './firebase-config.js';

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
  <h1>SPIDERMAN</h1>
  <p class="sub">Balance-toi entre les tours.</p>
  <div class="bar"><i id="hub-bar"></i></div>
  <p class="state" id="hub-state">Chargement du jeu…</p>
  <button class="play" id="hub-play">Jouer</button>

  <section>
    <h2>Personnage</h2>
    <div class="skins" id="hub-skins">
      <button type="button" class="skin" data-skin="rook"><img alt="" src="./assets/rook-B8orgw4r.webp"><b>Rook</b><span>Féminin</span></button>
      <button type="button" class="skin" data-skin="kai"><img alt="" src="./assets/kai-Cp9SFhKV.webp"><b>Kai</b><span>Masculin</span></button>
    </div>
    <p class="state" id="hub-skin-msg"></p>
  </section>

  <section>
    <h2>Compte</h2>
    <div id="hub-out"><button id="hub-login" class="alt" style="width:100%">Se connecter avec Google</button>
      <p class="msg" id="hub-cfg" hidden>Firebase n'est pas configuré (voir FIREBASE-SETUP.md).</p></div>
    <div id="hub-in" hidden>
      <div class="who"><img id="hub-photo" alt="" referrerpolicy="no-referrer"><span id="hub-name"></span><button class="alt" id="hub-logout">Quitter</button></div>
      <p class="state" id="hub-sync"></p>
    </div>
  </section>

  <section id="hub-rooms">
    <h2>Salon multijoueur</h2>
    <div id="hub-room-off">
      <button id="hub-create" class="alt" style="width:100%;margin-bottom:8px" disabled>Créer un salon</button>
      <div class="row"><input id="hub-code" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false"><button id="hub-join" class="alt" disabled>Rejoindre</button></div>
    </div>
    <div id="hub-room-on" hidden>
      <div class="code" id="hub-room-code"></div>
      <ul id="hub-players"></ul>
      <button id="hub-leave" class="alt" style="width:100%">Quitter le salon</button>
    </div>
    <p class="msg" id="hub-msg"></p>
  </section>
</div>`;
const fab = el('button', { id: 'hub-btn', type: 'button' }, '☰ Menu');
document.body.append(hub, fab);
// Le jeu écoute le clavier sur la page : on l'isole du menu.
for (const t of ['keydown', 'keyup', 'keypress']) hub.addEventListener(t, e => e.stopPropagation());

const show = () => { hub.hidden = false; fab.style.display = 'none'; };
const hide = () => { hub.hidden = true; fab.style.display = 'block'; };
$('#hub-play', hub).onclick = hide;
fab.onclick = show;
const msg = t => { $('#hub-msg', hub).textContent = t || ''; };

/* ---------- Chargement : on lit la progression du jeu ---------- */
{
  const bar = $('#hub-bar', hub), state = $('#hub-state', hub);
  const t = setInterval(() => {
    const dawn = document.getElementById('dawn');
    const pct = parseInt(document.getElementById('dawn-percent')?.textContent || '', 10);
    const done = !dawn || dawn.hidden || dawn.classList.contains('ready');
    if (done && document.readyState === 'complete' && performance.now() > 1500) {
      bar.style.width = '100%'; state.textContent = 'Prêt !'; clearInterval(t);
    } else {
      if (!isNaN(pct)) bar.style.width = Math.min(pct, 99) + '%';
      state.textContent = 'Chargement du jeu…' + (isNaN(pct) ? '' : ' ' + pct + '%');
    }
  }, 250);
}

/* ---------- Skin du personnage (choix sauvegardé par le jeu, puis synchronisé avec le compte) ---------- */
const SKINS = { rook: { name: 'Rook', img: './assets/rook-B8orgw4r.webp' }, kai: { name: 'Kai', img: './assets/kai-Cp9SFhKV.webp' } };
function currentSkin() {
  const live = window.__sv?.wardrobe?.person?.id;
  if (live && SKINS[live]) return live;
  try { const p = JSON.parse(store.get('swing-character') || '{}').person; if (SKINS[p]) return p; } catch {}
  return 'rook';
}
window.__hubSkin = currentSkin;
function paintSkins() {
  const cur = currentSkin(), ready = !!window.__sv?.wardrobe;
  for (const b of hub.querySelectorAll('.skin')) {
    b.classList.toggle('on', b.dataset.skin === cur);
    b.setAttribute('aria-pressed', String(b.dataset.skin === cur));
    b.disabled = !ready;
  }
  $('#hub-skin-msg', hub).textContent = ready ? '' : 'Disponible une fois le jeu chargé.';
}
for (const b of hub.querySelectorAll('.skin')) {
  b.onclick = async () => {
    const id = b.dataset.skin, w = window.__sv?.wardrobe;
    if (!w || id === currentSkin()) return;
    const msgEl = $('#hub-skin-msg', hub);
    for (const x of hub.querySelectorAll('.skin')) x.disabled = true;
    msgEl.textContent = 'Changement de personnage…';
    try { await w.cast(id); } catch (e) { console.error(e); }
    paintSkins();
    window.dispatchEvent(new CustomEvent('hub-skin', { detail: currentSkin() }));
  };
}
paintSkins();
setInterval(paintSkins, 1000);

/* ---------- Firebase ---------- */
if (!configured) {
  $('#hub-cfg', hub).hidden = false;
  $('#hub-login', hub).disabled = true;
} else init().catch(e => { console.error(e); $('#hub-cfg', hub).hidden = false; $('#hub-cfg', hub).textContent = 'Firebase indisponible : ' + e.message; });

async function init() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  let user = null, syncReady = false, lastPushed = '';

  $('#hub-login', hub).onclick = async () => {
    try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); }
    catch (e) { if (e.code !== 'auth/popup-closed-by-user') msg('Connexion impossible : ' + (e.code || e.message)); }
  };
  $('#hub-logout', hub).onclick = async () => { await leave(); await pushSave(); syncReady = false; await A.signOut(auth); };

  /* --- Synchronisation de la sauvegarde (localStorage <-> Firestore) --- */
  const skip = k => k.startsWith('hub_') || k.startsWith('firebase');
  const snapshot = () => {
    const o = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!skip(k)) o[k] = localStorage.getItem(k); } } catch {}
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
          for (const [k, v] of Object.entries(o)) store.set(k, v);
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
  addEventListener('pagehide', () => { pushSave(); leave(); });

  /* --- Salons --- */
  let room = null, unsub = null, beat = null, tick = null, players = [];
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const genCode = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');
  const suit = () => { try { return JSON.parse(localStorage.getItem('swing-hero') || '{}').suit || 'none'; } catch { return 'none'; } };
  const SUITN = { none: '', classic: 'Classique', miles: 'Rouge & Noir', noir: 'Noir', crimson: 'Écarlate', stealth: 'Fantôme', sunset: 'Aube', neon: 'Néon', gold: 'Doré' };
  const me = () => ({ name: user.displayName || 'Joueur', photo: user.photoURL || '', skin: currentSkin(), suit: suit(), lastSeen: Date.now() });

  function render() {
    const ul = $('#hub-players', hub); ul.textContent = '';
    const fresh = players.filter(p => Date.now() - p.lastSeen < 45000);
    for (const p of fresh) {
      const li = el('li');
      if (p.photo) li.append(el('img', { src: p.photo, alt: '', referrerPolicy: 'no-referrer' }));
      li.append(el('span', { textContent: p.name }));
      const sk = SKINS[p.skin];
      if (sk) li.append(el('em', { textContent: sk.name + (SUITN[p.suit] ? ' · ' + SUITN[p.suit] : ''), title: 'Personnage et costume choisis' }));
      if (p.uid === user.uid) li.append(el('b', { textContent: 'TOI' }));
      ul.append(li);
    }
  }
  async function enter(code) {
    room = code;
    await F.setDoc(F.doc(db, 'rooms', code, 'players', user.uid), me());
    unsub = F.onSnapshot(F.collection(db, 'rooms', code, 'players'), s => { players = s.docs.map(d => ({ uid: d.id, ...d.data() })); render(); });
    beat = setInterval(() => F.updateDoc(F.doc(db, 'rooms', code, 'players', user.uid), { lastSeen: Date.now(), skin: currentSkin(), suit: suit() }).catch(() => {}), 15000);
    tick = setInterval(render, 10000);
    $('#hub-room-code', hub).textContent = code;
    $('#hub-room-off', hub).hidden = true; $('#hub-room-on', hub).hidden = false; msg('');
  }
  async function leave() {
    if (!room) return;
    const code = room; room = null;
    clearInterval(beat); clearInterval(tick); if (unsub) unsub();
    try { await F.deleteDoc(F.doc(db, 'rooms', code, 'players', user.uid)); } catch {}
    players = [];
    $('#hub-room-off', hub).hidden = false; $('#hub-room-on', hub).hidden = true;
  }
  $('#hub-create', hub).onclick = async () => {
    try { const code = genCode(); await F.setDoc(F.doc(db, 'rooms', code), { host: user.uid, createdAt: Date.now() }); await enter(code); }
    catch (e) { msg('Création impossible : ' + (e.code || e.message)); }
  };
  $('#hub-join', hub).onclick = async () => {
    const code = $('#hub-code', hub).value.trim().toUpperCase();
    if (code.length !== 5) return msg('Le code a 5 caractères.');
    try {
      const r = await F.getDoc(F.doc(db, 'rooms', code));
      if (!r.exists()) return msg('Aucun salon avec ce code.');
      await enter(code);
    } catch (e) { msg('Impossible de rejoindre : ' + (e.code || e.message)); }
  };
  $('#hub-leave', hub).onclick = leave;
  // Les autres joueurs du salon voient ton personnage dès que tu en changes.
  addEventListener('hub-skin', () => {
    if (room && user) F.updateDoc(F.doc(db, 'rooms', room, 'players', user.uid), { skin: currentSkin() }).catch(() => {});
  });
  addEventListener('hub-suit', () => {
    if (room && user) F.updateDoc(F.doc(db, 'rooms', room, 'players', user.uid), { suit: suit() }).catch(() => {});
  });

  /* --- État de connexion --- */
  A.onAuthStateChanged(auth, async u => {
    user = u;
    $('#hub-out', hub).hidden = !!u; $('#hub-in', hub).hidden = !u;
    $('#hub-create', hub).disabled = $('#hub-join', hub).disabled = !u;
    if (u) {
      $('#hub-name', hub).textContent = u.displayName || u.email || 'Connecté';
      $('#hub-photo', hub).src = u.photoURL || '';
      try { await firstSync(); } catch (e) { syncMsg('Synchro échouée : ' + (e.code || e.message)); }
    } else { syncMsg(''); msg(''); }
  });
}
