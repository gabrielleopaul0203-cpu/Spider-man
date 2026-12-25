// Salons multijoueur SPIDERMAN : créer/rejoindre un salon avec un code,
// voir les autres joueurs dans la ville (avatar 3D + étiquette nom/distance).
// Synchro Firestore : rooms/{code} + rooms/{code}/players/{uid}.
// Publication économe (quota gratuit) : voir shouldPublish dans roomcode.js.
import { sv, toScreen } from './util.js';
import { makeCode, normalizeCode, isStale, shouldPublish, colorFor, cleanName,
  normalizeRoomMode, tagNextState, canTag, applyTag, relativeBearing,
  TAG_COUNTDOWN_MS, TAG_COOLDOWN_MS, tagRearmed, catBoostFactor,
  createRoomLabel, inviteStatusAt, inviteRemainingMs, canSendInvite,
  inviteFields, INVITE_TTL_MS, INVITE_COOLDOWN_MS,
  shouldPublishRT, sampleSnapshots, RT_INTERP_DELAY_MS, RT_PUBLISH_MS, RT_PHONE_PUBLISH_MS,
  selectPoseBones, encodePose, decodePose, countFreshPeers, rtShouldRun } from './roomcode.js';
import { sfx } from './sfx.js';
import { flashMsg } from './modes.js';

let A, F, D, auth, db, rtdb, hub, say;
let room = null;          // { code, uid }
let roomDoc = null;       // document rooms/{code} : host, gameMode, état du chat
let unsub = null;
let unsubRoom = null;
let unsubInvites = null;
let unsubRT = null, rtRef = null, lastSentRT = null;
// Invitations au chat (toiles18) : rooms/{code}/invites/{uidExpéditeur}.
let invites = new Map();       // fromUid -> données invitation
let invitePrevStatus = new Map();
let inviteCooldownUntil = 0;
let inviteOverlay = null, inviteSentBar = null;
let padInvitePrev = [false, false];
let chosenMode = 'libre'; // mode choisi à la création (boutons du menu)
// Jeu du chat (toiles17) : l'hôte arbitre via le document du salon.
let tagBanner = null, tagArrow = null, tagText = null, tagSub = null;
let lastTagCount = -1, lastCountShown = -1, lastTagState = '';
let teleportedFor = 0, tagWriteBusy = false, lastTakeoverTry = 0;
let prevCatPos = null, selfRing = null;
let peers = new Map();    // uid -> { data, cur:{x,y,z,yaw}, avatar, pin }
let lastSent = null;
let publishing = false;
let publishQueuedForce = false;
// Toile électrique : zap émis par moi, publié dans MON document joueur
// sous la forme `${uidCible}:${untilMs}` ('' quand aucun/expiré).
let myZap = '';
let myZapUntil = 0;
// Zaps reçus déjà appliqués (clé `${uidAttaquant}|${zap}`), pour ne
// ralentir qu'une seule fois par zap.
let appliedZaps = new Set();
// Sans base temps réel (config sans databaseURL, comme notre projet), les
// positions passent par Firestore : un envoi au plus toutes les 0,7 s, et
// seulement quand on bouge avec un autre joueur (quota gratuit : 20 000/jour).
const FS_PUBLISH_MS = 700;
const FS_INTERP_DELAY_MS = 900;
// Invitations et jeu du chat refusés par les règles Firestore en place.
let chatLocked = false;
const CHAT_LOCKED = 'Le jeu du chat n’est pas encore activé sur le serveur (règles Firestore à mettre à jour). Le mode Libre fonctionne.';

const $ = s => hub.querySelector(s);
let pseudoInput = null; // élément caché : pas de querySelector à 25 Hz
const pseudo = () => cleanName((pseudoInput ??= $('#hub-pseudo'))?.value);

async function ensureAuth() {
  // On attend que Firebase ait relu la session, sinon un compte Google déjà
  // connecté serait remplacé par un compte invité.
  await auth.authStateReady?.();
  if (auth.currentUser) return auth.currentUser;
  try {
    return (await A.signInAnonymously(auth)).user;
  } catch (e) {
    // Mode invité désactivé dans Firebase : les salons demandent le compte Google.
    if (/admin-restricted-operation|operation-not-allowed/.test(e.code || ''))
      throw new Error('Pour les salons, connecte-toi d’abord avec Google (section « Compte » ci-dessous), puis réessaie.');
    throw e;
  }
}

const roomMode = () => normalizeRoomMode(roomDoc?.gameMode);
const isHost = () => !!room && roomDoc?.host === room.uid;

function setRoomUI() {
  const inRoom = !!room;
  const play = $('#hub-play');
  if (play) play.textContent = inRoom ? 'Jouer' : '▶ Jouer en solo';
  const note = $('#hub-solo-note');
  if (note) note.hidden = inRoom;
  $('#hub-room-out').hidden = inRoom;
  $('#hub-room-in').hidden = !inRoom;
  if (inRoom) {
    $('#hub-room-code').textContent = room.code;
    const chat = roomMode() === 'chat';
    $('#hub-room-mode').textContent = chat ? '🐱 MODE : LE CHAT' : '🕸️ MODE : LIBRE';
    $('#hub-room-tag-help').hidden = !chat;
  }
  renderList();
}

function renderList() {
  const list = $('#hub-room-players');
  list.innerHTML = '';
  if (!room) return;
  const now = Date.now();
  const chat = roomMode() === 'chat';
  const score = uid => Number(roomDoc?.scores?.[uid]) || 0;
  const me = document.createElement('li');
  me.innerHTML = '<span></span><b>toi</b>';
  me.firstChild.textContent = pseudo() + (chat && roomDoc?.catUid === room.uid ? ' 🐱 CHAT' : '')
    + (chat ? ` · ${score(room.uid)} pt` : '');
  list.append(me);
  let n = 1;
  for (const [uid, p] of peers) {
    if (uid === room.uid || isStale(p.data.ts, now)) continue;
    n++;
    const li = document.createElement('li');
    const dot = document.createElement('i');
    dot.style.cssText = `width:12px;height:12px;border-radius:50%;display:inline-block;background:${p.data.color || '#fff'}`;
    const name = document.createElement('span');
    name.textContent = (p.data.name || 'Joueur')
      + (chat && roomDoc?.catUid === uid ? ' 🐱 CHAT' : '')
      + (chat ? ` · ${score(uid)} pt` : '');
    li.append(dot, name);
    const btn = document.createElement('button');
    btn.className = 'invite-btn';
    const mine = invites.get(room.uid);
    const pending = mine && inviteStatusAt(mine, now) === 'pending';
    const cooling = now < inviteCooldownUntil;
    btn.textContent = pending && mine.to === uid ? '⏳ Invitation envoyée…'
      : cooling ? '⏳ Patiente…' : '🐱 Inviter au chat';
    btn.disabled = !!pending || cooling;
    btn.onclick = () => sendInvite(uid, p.data.name || 'Joueur');
    li.append(btn);
    list.append(li);
  }
  $('#hub-room-count').textContent = n > 1 ? `${n} joueurs dans le salon` : 'Tu es seul pour l’instant : donne le code à ton ami. Tes positions ne sont pas envoyées tant qu’il n’est pas là.';
}

async function joinRoom(code) {
  const user = await ensureAuth();
  const roomRef = F.doc(db, 'rooms', code);
  const snap = await F.getDoc(roomRef);
  if (!snap.exists()) throw new Error('Salon introuvable : vérifie le code.');
  await leaveRoom(true);
  room = { code, uid: user.uid };
  roomDoc = snap.data() || {};
  lastTagCount = Number(roomDoc.tagCount) || 0;
  lastTagState = roomDoc.tagState || ''; lastCountShown = -1; teleportedFor = 0; prevCatPos = null;
  lastSent = null;
  myZap = ''; myZapUntil = 0;
  appliedZaps.clear();
  invites.clear(); invitePrevStatus.clear(); inviteCooldownUntil = 0;
  chatLocked = false;
  await publish(true);
  unsub = F.onSnapshot(F.collection(db, 'rooms', code, 'players'), qs => {
    const seen = new Set();
    let arrived = false;
    qs.forEach(d => {
      seen.add(d.id);
      const data = d.data();
      let p = peers.get(d.id);
      if (!p && d.id !== room.uid) arrived = true;
      if (p) p.data = data;
      else peers.set(d.id, p = { data, cur: { x: data.x || 0, y: data.y || 0, z: data.z || 0, yaw: data.yaw || 0 }, avatar: null, pin: null });
      if (d.id !== room.uid) {
        checkIncomingZap(d.id, data.zap);
        if (!rtdb) pushSnap(p, data);
      }
    });
    for (const uid of [...peers.keys()]) if (!seen.has(uid)) dropPeer(uid);
    renderList();
    // Sans base temps réel : un joueur arrive, je lui envoie ma position tout de suite.
    if (!rtdb && arrived) publish(true);
    // Arrivée du 2e joueur : on commence à envoyer tout de suite.
    if (rtShouldRun(freshPeerCount()) && !wasDuo) { wasDuo = true; publishRT(true); }
  }, e => say('Salon : ' + (e.code || e.message)));
  unsubRoom = F.onSnapshot(roomRef, d => {
    if (!room || room.code !== code) return;
    roomDoc = d.exists() ? d.data() : roomDoc;
    onRoomDoc();
    setRoomUI();
  }, e => say('Salon : ' + (e.code || e.message)));
  unsubInvites = F.onSnapshot(F.collection(db, 'rooms', code, 'invites'), qs => {
    if (!room || room.code !== code) return;
    const next = new Map();
    qs.forEach(d => next.set(d.id, d.data()));
    invites = next;
    onInvites();
  }, e => {
    if (e.code !== 'permission-denied') return say('Invitation : ' + (e.code || e.message));
    chatLocked = true;
    if (roomMode() === 'chat') say(CHAT_LOCKED);
  });
  startRT(code);
  setRoomUI();
  say(roomMode() === 'chat'
    ? 'Salon ' + code + ' rejoint (mode 🐱 Le chat). Clique sur Jouer !'
    : 'Salon ' + code + ' rejoint. Clique sur Jouer !');
}

async function createRoom() {
  const user = await ensureAuth();
  for (let i = 0; i < 8; i++) {
    const code = makeCode();
    const ref = F.doc(db, 'rooms', code);
    const snap = await F.getDoc(ref);
    if (snap.exists()) continue;
    const now = Date.now();
    await F.setDoc(ref, {
      host: user.uid, createdAt: now, updatedAt: now,
      gameMode: normalizeRoomMode(chosenMode),
      catUid: '', tagState: 'waiting', startsAt: 0, tagArmed: false,
      lastTagAt: 0, immuneUntil: 0, tagCount: 0, scores: {}, handledInvite: '',
    });
    await joinRoom(code);
    return;
  }
  throw new Error('Impossible de générer un code libre, réessaie.');
}

export async function leaveRoom(silent = false) {
  if (!room) return;
  const { code, uid } = room;
  room = null;
  roomDoc = null;
  if (unsub) { unsub(); unsub = null; }
  if (unsubRoom) { unsubRoom(); unsubRoom = null; }
  if (unsubInvites) { unsubInvites(); unsubInvites = null; }
  stopRT(code, uid);
  invites.clear(); invitePrevStatus.clear();
  paintInviteUI();
  if (tagBanner) tagBanner.classList.remove('on', 'cat');
  if (selfRing?.parent) selfRing.parent.remove(selfRing);
  selfRing = null; prevCatPos = null;
  for (const id of [...peers.keys()]) dropPeer(id);
  lastSent = null;
  myZap = ''; myZapUntil = 0;
  appliedZaps.clear();
  setRoomUI();
  try { await F.deleteDoc(F.doc(db, 'rooms', code, 'players', uid)); } catch {}
  if (!silent) say('Tu as quitté le salon.');
}

let localBones = null;
function findLocalBones() {
  if (localBones) return localBones;
  const scene = sv()?.scene;
  if (!scene) return null;
  let found = null;
  scene.traverse(o => {
    if (!found && o.isSkinnedMesh && o.skeleton?.bones?.length) found = o;
  });
  if (!found) return null;
  localBones = selectPoseBones(found.skeleton.bones);
  return localBones.length ? localBones : null;
}
function localPose() {
  const bones = findLocalBones();
  if (!bones) return '';
  try {
    return encodePose(bones.map(b => [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]));
  } catch { return ''; }
}

function localState(rt = false) {
  const e = sv()?.eng;
  const pos = e?.pos, vel = e?.vel;
  const base = {
    name: pseudo(),
    color: colorFor(room.uid),
    x: pos ? +pos.x.toFixed(2) : 0,
    y: pos ? +pos.y.toFixed(2) : 0,
    z: pos ? +pos.z.toFixed(2) : 0,
    yaw: +(e?.ctl?.yaw || 0).toFixed(3),
    mode: String(e?.act?.mode || 'idle').slice(0, 16),
    // Toujours présent : le zap en cours, ou '' une fois expiré.
    zap: myZapUntil > Date.now() ? myZap : '',
    ts: Date.now(),
  };
  if (!rt) return base;
  return {
    ...base,
    vx: vel ? +vel.x.toFixed(2) : 0,
    vy: vel ? +vel.y.toFixed(2) : 0,
    vz: vel ? +vel.z.toFixed(2) : 0,
    pose: localPose(),
  };
}

/* ---------- Présence temps réel RTDB (toiles22, ~25 Hz depuis toiles23) ----------
   Firestore = présence lente + salons/invitations/arbitrage.
   RTDB = positions/vitesse/pose fluides + onDisconnect. */
function startRT(code) {
  stopRT();
  if (!D || !rtdb || !room) return;
  try {
    rtRef = D.ref(rtdb, `rooms/${code}/players/${room.uid}`);
    D.onDisconnect(rtRef).remove().catch(() => {});
    publishRT(true);
    unsubRT = D.onValue(D.ref(rtdb, `rooms/${code}/players`), snap => {
      if (!room || room.code !== code) return;
      const all = snap.val() || {};
      const now = Date.now();
      for (const [uid, data] of Object.entries(all)) {
        if (uid === room.uid || !data) continue;
        let p = peers.get(uid);
        if (!p) {
          p = { data, cur: { x: data.x || 0, y: data.y || 0, z: data.z || 0, yaw: data.yaw || 0 }, avatar: null, pin: null, snaps: [] };
          peers.set(uid, p);
        }
        p.data = { ...p.data, ...data };
        checkIncomingZap(uid, data.zap);
        // Téléphone : on n'ingère (décodage pose + snapshot) qu'à ~15 Hz
        // même si l'autre joueur est sur PC à 25 Hz ; l'interpolation
        // couvre l'écart. PC : ingestion à chaque snapshot, inchangé.
        if (window.__sv?.phone && p.lastSnapAt && now - p.lastSnapAt < RT_PHONE_PUBLISH_MS) continue;
        p.lastSnapAt = now;
        p.snaps = p.snaps || [];
        const last = p.snaps[p.snaps.length - 1];
        if (!last || data.ts > last.ts) {
          p.snaps.push({
            t: now, ts: data.ts, x: data.x || 0, y: data.y || 0, z: data.z || 0,
            yaw: data.yaw || 0, vx: data.vx || 0, vy: data.vy || 0, vz: data.vz || 0,
            pose: decodePose(data.pose),
          });
          while (p.snaps.length > 24) p.snaps.shift();
        }
      }
    }, () => {});
  } catch {}
}
function stopRT(code, uid) {
  if (unsubRT) { try { unsubRT(); } catch {} unsubRT = null; }
  if (rtRef) {
    try { D.onDisconnect(rtRef).cancel().catch(() => {}); } catch {}
    if (code && uid) D.remove(rtRef).catch(() => {});
    rtRef = null;
  }
  lastSentRT = null;
}
// Cadence temps réel : 25 Hz sur PC (inchangé, demande Léo-Paul),
// ~15 Hz sur téléphone seulement (drapeau posé par game/phone.js).
const rtIntervalMs = () => window.__sv?.phone ? RT_PHONE_PUBLISH_MS : RT_PUBLISH_MS;
// Solo propre : aucun envoi temps réel tant qu'aucun autre joueur frais
// n'est dans le salon (hors salon, publishRT n'est même pas appelé).
const freshPeerCount = () => room ? countFreshPeers(peers, room.uid, Date.now(), isStale) : 0;
let wasDuo = false;
function publishRT(force = false) {
  if (!room || !rtRef) return;
  if (!rtShouldRun(freshPeerCount())) { lastSentRT = null; wasDuo = false; return; }
  const next = localState(true);
  if (!force && !shouldPublishRT(lastSentRT, next, next.ts, rtIntervalMs())) return;
  lastSentRT = next;
  D.set(rtRef, next).catch(() => {});
}

// Repli Firestore : 0,7 s écoulées et assez bougé depuis le dernier envoi ?
const movedSince = (prev, next) => next.ts - prev.ts >= FS_PUBLISH_MS && (
  Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z) > 0.3
  || Math.abs(next.yaw - prev.yaw) > 0.15 || next.mode !== prev.mode);

async function publish(force = false) {
  if (!room) return;
  if (publishing) { if (force) publishQueuedForce = true; return; }
  // Sans base temps réel, à deux, Firestore porte aussi les mouvements (vitesse + pose).
  const live = !rtdb && rtShouldRun(freshPeerCount());
  const next = localState(live);
  // Firestore : heartbeat lent (10 s) + forcé (join/zap/pseudo). Avec RTDB
  // (~25 Hz) rien d'autre ; sans, on ajoute les mouvements (repli ci-dessus).
  if (!force && lastSent && next.ts - lastSent.ts < 10000
      && next.name === lastSent.name && next.zap === lastSent.zap
      && !(live && movedSince(lastSent, next))) return;
  publishing = true;
  try {
    await F.setDoc(F.doc(db, 'rooms', room.code, 'players', room.uid), next);
    lastSent = next;
  } catch (e) {
    say('Salon : envoi impossible (' + (e.code || e.message) + ')');
  } finally {
    publishing = false;
    if (publishQueuedForce) { publishQueuedForce = false; publish(true); }
  }
}

// Repli Firestore : même file d'échantillons que le temps réel, pour que
// l'avatar glisse entre deux envois au lieu de sauter.
function pushSnap(p, data) {
  const snaps = p.snaps || (p.snaps = []);
  const last = snaps[snaps.length - 1];
  if (last && !(data.ts > last.ts)) return;
  const now = Date.now();
  // Après une pause (joueur immobile), il n'a bougé que depuis l'envoi précédent.
  if (last && now - last.t > 2 * FS_PUBLISH_MS)
    snaps.push({ ...last, t: now - FS_PUBLISH_MS, vx: 0, vy: 0, vz: 0 });
  snaps.push({
    t: now, ts: data.ts, x: data.x || 0, y: data.y || 0, z: data.z || 0,
    yaw: data.yaw || 0, vx: data.vx || 0, vy: data.vy || 0, vz: data.vz || 0,
    pose: decodePose(data.pose),
  });
  while (snaps.length > 24) snaps.shift();
}

/* ---------- Toile électrique (zap) ---------- */
// API exposée sur window.__sv pour le module toiles :
//   peers()       -> [{ uid, x, y, z }] autres joueurs frais (positions
//                    interpolées), [] hors salon.
//   zapPeer(uid)  -> true si le zap est enregistré et publié tout de suite
//                    dans mon document ; false sans salon/uid valide.
//   applySlow(3)  -> fourni par le module toiles, appelé côté victime
//                    une seule fois par zap reçu.
function peersApi() {
  if (!room) return [];
  const now = Date.now();
  const out = [];
  for (const [uid, p] of peers) {
    if (uid === room.uid || isStale(p.data.ts, now)) continue;
    out.push({ uid, x: p.cur.x, y: p.cur.y, z: p.cur.z });
  }
  return out;
}

function zapPeer(uid) {
  if (!room || typeof uid !== 'string' || !uid || uid === room.uid) return false;
  myZapUntil = Date.now() + 3500;
  myZap = `${uid}:${myZapUntil}`;
  publish(true); publishRT(true);
  return true;
}

function checkIncomingZap(fromUid, zap) {
  if (!room || fromUid === room.uid || typeof zap !== 'string' || !zap) return;
  const i = zap.lastIndexOf(':');
  if (i <= 0) return;
  const target = zap.slice(0, i);
  const until = Number(zap.slice(i + 1));
  const now = Date.now();
  // Ménage des zaps appliqués expirés.
  for (const k of appliedZaps) {
    const u = Number(k.slice(k.lastIndexOf(':') + 1));
    if (!(u > now)) appliedZaps.delete(k);
  }
  if (target !== room.uid || !(until > now)) return;
  const key = fromUid + '|' + zap;
  if (appliedZaps.has(key)) return;
  const applySlow = window.__sv?.applySlow;
  // Pas encore défini (module toiles pas chargé) : on réessaiera au
  // prochain snapshot, tant que le zap n'a pas expiré.
  if (typeof applySlow !== 'function') return;
  appliedZaps.add(key);
  try { applySlow(3); } catch {}
}

function exposeApi() {
  const g = window.__sv || (window.__sv = {});
  if (g.peers !== peersApi) g.peers = peersApi;
  if (g.zapPeer !== zapPeer) g.zapPeer = zapPeer;
}

/* ---------- Rendu des autres joueurs ---------- */
function dropPeer(uid) {
  const p = peers.get(uid);
  if (!p) return;
  if (p.avatar?.parent) p.avatar.parent.remove(p.avatar);
  p.pin?.remove();
  peers.delete(uid);
}

/* Vrai modèle 3D du joueur (toiles22) : clone du personnage local (même
   géométrie/matériaux partagés, squelette propre rebindé sur les os clonés),
   animé par la pose reçue (quaternions des os principaux). Repli capsule
   si le modèle local n'est pas encore chargé ou si le clone échoue. */
function makeRealModel() {
  const scene = sv()?.scene;
  if (!scene) return null;
  let root = null;
  scene.traverse(o => {
    if (!root && o.isSkinnedMesh && o.skeleton?.bones?.length) {
      let n = o;
      while (n.parent && n.parent !== scene) n = n.parent;
      root = n;
    }
  });
  if (!root) return null;
  try {
    const clone = root.clone(true);
    const clonedBones = new Map();
    clone.traverse(o => { if (o.isBone) clonedBones.set(o.name, o); });
    let ok = false;
    clone.traverse(o => {
      if (o.isSkinnedMesh && o.skeleton) {
        const bones = o.skeleton.bones.map(b => clonedBones.get(b.name) || b);
        const Skeleton = o.skeleton.constructor;
        o.bind(new Skeleton(bones, o.skeleton.boneInverses), o.bindMatrix);
        o.castShadow = false;
        o.frustumCulled = false;
        ok = true;
      }
    });
    if (!ok) return null;
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    const bones = selectPoseBones(
      (() => { let bs = []; clone.traverse(o => { if (o.isSkinnedMesh && o.skeleton) bs = o.skeleton.bones; }); return bs; })());
    return { node: clone, bones };
  } catch { return null; }
}


/* Anneau du chat : contour rouge fin seulement (toiles22) — avant, un disque
   plein qui pouvait se lire comme une tache noire au sol. */
function makeCatRing(T) {
  const g = new T.Group();
  for (const r of [0.95, 0.78]) {
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const a = i / 40 * Math.PI * 2;
      pts.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
    const geo = new T.Geom();
    geo.setAttribute('position', new T.Attr(new Float32Array(pts), 3));
    g.add(new T.Line(geo, new T.Basic({ color: new T.Color('#ff5a3c'), transparent: true, opacity: 0.95 })));
  }
  g.position.y = 0.06;
  g.visible = false;
  return g;
}

function makeAvatar(p) {
  const T = sv().T;
  const g = new T.Group();
  const real = makeRealModel();
  if (real) {
    g.add(real.node);
    g.userData.bones = real.bones;
    g.userData.real = true;
  }
  const mat = new T.Std({ color: new T.Color(p.data.color || '#ef6161'), roughness: 0.6 });
  const dark = new T.Std({ color: new T.Color('#201b34'), roughness: 0.6 });
  const body = new T.Mesh(new T.Capsule(0.34, 0.95, 4, 10), mat);
  body.position.y = 0.95;
  const head = new T.Mesh(new T.Sphere(0.26, 14, 10), mat);
  head.position.y = 1.82;
  const visor = new T.Mesh(new T.Box(0.34, 0.14, 0.1), dark);
  visor.position.set(0, 1.86, 0.22);
  const ring = makeCatRing(T);
  if (!real) g.add(body, head, visor);
  g.add(ring);
  g.userData.ring = ring;
  return g;
}

function makePin(p) {
  const d = document.createElement('div');
  d.className = 'mp-pin';
  d.innerHTML = '<b></b><span></span>';
  document.getElementById('mp-pins').append(d);
  return d;
}

/* ---------- Jeu du chat (toiles17, salon mode « chat » uniquement) ----------
   L'hôte (créateur) arbitre : il écrit catUid/tagState/startsAt/scores dans
   rooms/{code}, les autres lisent. Positions publiées ≤ 2 Hz (quota gratuit)
   mais avatars interpolés ; le touché est vérifié par l'hôte sur les
   positions interpolées, avec balayage du segment du chat entre deux
   vérifications pour ne pas rater un passage rapide. */
const freshPeers = () => {
  const now = Date.now(), out = [];
  if (!room) return out;
  for (const [uid, p] of peers)
    if (uid !== room.uid && !isStale(p.data.ts, now)) out.push({ uid, p });
  return out;
};
const myPos = () => sv()?.eng?.pos || null;
const posOf = uid => uid === room?.uid ? myPos()
  : (peers.get(uid) ? peers.get(uid).cur : null);
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

async function updateRoom(fields) {
  if (!room || tagWriteBusy) return false;
  tagWriteBusy = true;
  try {
    await F.updateDoc(F.doc(db, 'rooms', room.code), { ...fields, updatedAt: Date.now() });
    return true;
  } catch { return false; }
  finally { tagWriteBusy = false; }
}

/* Réactions aux changements du document (toasts + sons, tous les joueurs). */
function onRoomDoc() {
  maybeStartFromInvite();
  if (!room || roomMode() !== 'chat') return;
  const st = roomDoc.tagState || 'waiting';
  const count = Number(roomDoc.tagCount) || 0;
  if (count > lastTagCount && lastTagCount >= 0) {
    const iAmCat = roomDoc.catUid === room.uid;
    flashMsg(iAmCat ? '🐱 Touché ! Tu es le CHAT !' : '🐱 Touché ! Fuis !');
    sfx(iAmCat ? 'alert' : 'coin');
  }
  lastTagCount = count;
  if (st === 'playing' && lastTagState !== 'playing') {
    flashMsg(roomDoc.catUid === room.uid ? '🐱 GO ! Tu es le CHAT !' : '🏃 GO ! Fuis le chat !');
    sfx('win');
  }
  lastTagState = st;
}

/* Au départ, on regroupe les joueurs : si je suis loin de l'hôte, je me
   téléporte près de lui pendant le compte à rebours (une fois par départ). */
function maybeTeleportToHost() {
  if (!room || isHost() || roomDoc?.tagState !== 'countdown') return;
  if (teleportedFor === roomDoc.startsAt) return;
  const hostPeer = peers.get(roomDoc.host);
  const me = myPos(), eng = sv()?.eng;
  if (!hostPeer || isStale(hostPeer.data.ts, Date.now()) || !me || !eng) return;
  teleportedFor = roomDoc.startsAt;
  const hp = hostPeer.cur;
  if (dist3(me, hp) <= 60) return;
  me.x = hp.x + 8; me.y = hp.y + 1; me.z = hp.z;
  if (eng.vel) { eng.vel.x = 0; eng.vel.y = 0; eng.vel.z = 0; }
  publish(true);
  say('🐱 Regroupement près de l’autre joueur pour le départ !');
}

function pointSegDist(pt, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 ? ((pt.x - a.x) * abx + (pt.y - a.y) * aby + (pt.z - a.z) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(pt.x - (a.x + abx * t), pt.y - (a.y + aby * t), pt.z - (a.z + abz * t));
}

/* Arbitrage hôte, appelé 4 fois/s depuis frame(). */
function tagTick() {
  if (!room || roomMode() !== 'chat' || !roomDoc || chatLocked) return;
  const now = Date.now();
  const fresh = freshPeers();
  const count = 1 + fresh.length;

  // L'hôte a disparu (onglet fermé) : je reprends le salon pour que la
  // partie continue (les règles n'autorisent que si sa présence est périmée).
  if (!isHost()) {
    const hostPeer = peers.get(roomDoc.host);
    const hostGone = !hostPeer || isStale(hostPeer.data.ts, now);
    if (hostGone && now - lastTakeoverTry > 10000 && now - (roomDoc.updatedAt || 0) > 15000) {
      lastTakeoverTry = now;
      updateRoom({ host: room.uid, tagState: 'waiting', startsAt: 0 });
    }
    maybeTeleportToHost();
    return;
  }

  const st = roomDoc.tagState || 'waiting';
  const next = tagNextState(st, count, now, roomDoc.startsAt);
  if (next !== st) {
    if (next === 'countdown') {
      const catStillHere = roomDoc.catUid === room.uid
        || fresh.some(f => f.uid === roomDoc.catUid);
      updateRoom({
        tagState: 'countdown',
        startsAt: now + TAG_COUNTDOWN_MS,
        catUid: catStillHere ? roomDoc.catUid : room.uid, // 1er chat = créateur
        immuneUntil: now + TAG_COUNTDOWN_MS + 2000, tagArmed: false,
      });
    } else if (next === 'playing') {
      updateRoom({ tagState: 'playing' });
    } else {
      updateRoom({ tagState: 'waiting', startsAt: 0 });
    }
    prevCatPos = null;
    return;
  }
  if (st !== 'playing') { prevCatPos = null; return; }

  // Touché ? Le chat contre chaque autre joueur frais.
  const catUid = roomDoc.catUid;
  const catPos = posOf(catUid);
  if (!catPos) { prevCatPos = null; return; }
  const targets = [];
  if (catUid !== room.uid && myPos()) targets.push({ uid: room.uid, pos: myPos() });
  for (const f of fresh) if (f.uid !== catUid) targets.push({ uid: f.uid, pos: f.p.cur });
  for (const t of targets) {
    const d = prevCatPos ? Math.min(dist3(catPos, t.pos), pointSegDist(t.pos, prevCatPos, catPos))
      : dist3(catPos, t.pos);
    if (canTag({ state: st, now, immuneUntil: roomDoc.immuneUntil, distance: d, armed: roomDoc.tagArmed !== false })) {
      const applied = applyTag(roomDoc.scores, catUid, t.uid);
      updateRoom({
        catUid: applied.catUid, scores: applied.scores,
        tagCount: (Number(roomDoc.tagCount) || 0) + 1,
        lastTagAt: now, immuneUntil: now + TAG_COOLDOWN_MS, tagArmed: false,
      });
      prevCatPos = null;
      return;
    }
  }
  prevCatPos = { x: catPos.x, y: catPos.y, z: catPos.z };
  // Réarmement : seulement une fois éloignés de plus de 10 m (anti ping-pong).
  if (roomDoc.tagArmed === false && targets.length
      && targets.every(t => tagRearmed(dist3(catPos, t.pos), now, roomDoc.immuneUntil)))
    updateRoom({ tagArmed: true });
}

/* Boost de vitesse du chat (moi seulement, appliqué localement) :
   accélération douce dans le sens du déplacement, retirée dès que je ne
   suis plus le chat. Ne touche ni au balancement ni aux toiles. */
function catBoostTick(dt) {
  if (!room || roomMode() !== 'chat' || roomDoc?.tagState !== 'playing'
      || roomDoc?.catUid !== room.uid) return;
  const vel = sv()?.eng?.vel;
  if (!vel) return;
  const speed = Math.hypot(vel.x, vel.z);
  const f = catBoostFactor(speed, dt);
  if (f !== 1) { vel.x *= f; vel.z *= f; }
}

/* Bandeau HUD du chat : rôle, flèche vers l'autre joueur, distance, scores. */
function updateTagBanner() {
  if (!tagBanner) return;
  const show = !!room && roomMode() === 'chat';
  tagBanner.classList.toggle('on', show);
  if (!show) { tagBanner.classList.remove('cat'); return; }
  const now = Date.now();
  const st = roomDoc?.tagState || 'waiting';
  const iAmCat = roomDoc?.catUid === room.uid;
  const fresh = freshPeers();
  const me = myPos();
  // Cible de la flèche : si je suis le chat, le joueur le plus proche ;
  // sinon le chat (ou le joueur le plus proche en attente).
  let target = null;
  if (me && fresh.length) {
    const pool = (!iAmCat && roomDoc?.catUid)
      ? fresh.filter(f => f.uid === roomDoc.catUid) : fresh;
    for (const f of (pool.length ? pool : fresh)) {
      const d = dist3(me, f.p.cur);
      if (!target || d < target.d) target = { ...f, d };
    }
  }
  let text, sub = '';
  if (chatLocked) {
    text = '🐱 Le chat est indisponible';
    sub = 'règles Firebase à mettre à jour';
  } else if (st === 'waiting') {
    text = fresh.length ? '🐱 Le chat va commencer…' : '🐱 En attente d’un 2e joueur…';
    sub = 'donne le code ' + room.code + ' à ton ami';
  } else if (st === 'countdown') {
    const n = Math.max(1, Math.ceil(((roomDoc.startsAt || now) - now) / 1000));
    text = `🐱 ${n}…`;
    sub = iAmCat ? 'tu seras le CHAT !' : 'prépare-toi à fuir !';
    if (n !== lastCountShown) { lastCountShown = n; sfx('tick'); }
  } else {
    lastCountShown = -1;
    text = iAmCat ? '🐱 Tu es le CHAT +vitesse, attrape-le !' : '🏃 Fuis le chat !';
    const immune = (roomDoc.immuneUntil || 0) - now;
    const myScore = Number(roomDoc.scores?.[room.uid]) || 0;
    const otherScore = target ? (Number(roomDoc.scores?.[target.uid]) || 0) : 0;
    sub = (immune > 0 ? `immunité ${Math.ceil(immune / 1000)} s · ` : '')
      + `toi ${myScore} pt · autre ${otherScore} pt`;
  }
  tagBanner.classList.toggle('cat', st === 'playing' && iAmCat);
  const label = text + '|' + sub + '|' + (target ? Math.round(target.d) : '');
  if (label !== tagBanner.dataset.label) {
    tagBanner.dataset.label = label;
    tagText.textContent = text + (target && st === 'playing' ? ` · ${Math.round(target.d)} m` : '');
    tagSub.textContent = sub;
  }
  if (target && me && st === 'playing') {
    const yaw = sv()?.eng?.ctl?.yaw || 0;
    const ang = relativeBearing(target.p.cur.x - me.x, target.p.cur.z - me.z, yaw);
    tagArrow.style.display = 'inline-block';
    tagArrow.style.transform = `rotate(${ang}rad)`;
  } else tagArrow.style.display = 'none';

  // Anneau rouge sous mes pieds quand je suis le chat.
  const s = sv(), scene = s?.scene, T = s?.T;
  if (st === 'playing' && iAmCat && scene && T && me) {
    if (!selfRing) selfRing = makeCatRing(T);
    if (selfRing.parent !== scene) scene.add(selfRing);
    selfRing.visible = true;
    selfRing.position.set(me.x, me.y + 0.06, me.z); selfRing.visible = true;
    const pulse = 1 + 0.18 * Math.sin(performance.now() / 160);
    selfRing.scale.set(pulse, 1, pulse);
  } else if (selfRing) selfRing.visible = false;
}


/* ---------- Invitations au chat (toiles18) ----------
   Un joueur du salon invite un autre à une partie du chat. L'invitation vit
   dans rooms/{code}/invites/{uidExpéditeur} (une seule en attente par
   expéditeur), expire après 15 s. Le destinataire voit une grosse
   notification à l'écran (en jeu ou au menu) : Accepter / Refuser, barre +
   secondes restantes, Entrée/Échap, manette A/B. Acceptée -> l'hôte bascule
   le salon en mode chat (depuis libre) ou relance la partie (déjà chat),
   puis compte à rebours 3-2-1 comme en toiles17. */
const incomingInvite = () => {
  if (!room) return null;
  const now = Date.now();
  let best = null;
  for (const inv of invites.values())
    if (inv.to === room.uid && inviteStatusAt(inv, now) === 'pending'
        && (!best || inv.createdAt > best.createdAt)) best = inv;
  return best;
};
const myInvite = () => (room ? invites.get(room.uid) || null : null);

async function sendInvite(toUid, toName) {
  if (!room || toUid === room.uid) return;
  const now = Date.now();
  if (!canSendInvite({ pending: myInvite(), cooldownUntil: inviteCooldownUntil, now })) {
    say('⏳ Invitation déjà en cours ou patiente quelques secondes.');
    return;
  }
  try {
    await F.setDoc(F.doc(db, 'rooms', room.code, 'invites', room.uid),
      inviteFields(room.uid, pseudo(), toUid, now));
    flashMsg(`🐱 Invitation envoyée à ${toName} (15 s pour répondre)`);
    sfx('tick');
  } catch (e) { say(e.code === 'permission-denied' ? CHAT_LOCKED : 'Invitation impossible : ' + (e.code || e.message)); }
}

async function answerInvite(accept) {
  const inv = incomingInvite();
  if (!inv || !room) return;
  try {
    await F.updateDoc(F.doc(db, 'rooms', room.code, 'invites', inv.from),
      { status: accept ? 'accepted' : 'declined', updatedAt: Date.now() });
    flashMsg(accept ? '🐱 Invitation acceptée : la partie du chat se lance !' : 'Invitation refusée.');
    sfx(accept ? 'win' : 'tick');
  } catch (e) { say('Réponse impossible : ' + (e.code || e.message)); }
  paintInviteUI();
}

async function cancelInvite() {
  if (!room || !myInvite()) return;
  try {
    await F.updateDoc(F.doc(db, 'rooms', room.code, 'invites', room.uid),
      { status: 'cancelled', updatedAt: Date.now() });
  } catch {}
  paintInviteUI();
}

/* L'hôte lance (ou relance) la partie du chat quand une invitation fraîche
   est acceptée. handledInvite évite de relancer en boucle sur le même doc. */
function maybeStartFromInvite() {
  if (!room || !isHost() || !roomDoc) return;
  const now = Date.now();
  for (const inv of invites.values()) {
    if (inv.status !== 'accepted') continue;
    const key = inv.from + ':' + inv.createdAt;
    if (roomDoc.handledInvite === key) continue;
    if (now - (inv.updatedAt || 0) > 60000) continue; // vieille invitation
    updateRoom({
      gameMode: 'chat', tagState: 'waiting', startsAt: 0,
      catUid: inv.from, immuneUntil: 0, tagArmed: false, handledInvite: key,
    });
    flashMsg('🐱 Partie du chat lancée !');
    return;
  }
}

/* Réactions aux changements d'invitations (notifications expéditeur). */
function onInvites() {
  if (!room) return;
  const now = Date.now();
  const mine = myInvite();
  if (mine) {
    const st = inviteStatusAt(mine, now);
    const prev = invitePrevStatus.get(room.uid);
    if (prev === 'pending' && st !== 'pending') {
      const who = peers.get(mine.to)?.data?.name || 'Le joueur';
      if (st === 'accepted') { flashMsg(`🐱 ${who} a accepté ! La partie se lance…`); sfx('win'); }
      else if (st === 'declined') {
        flashMsg(`🐱 ${who} a refusé l’invitation.`); sfx('tick');
        inviteCooldownUntil = now + INVITE_COOLDOWN_MS;
      } else if (st === 'expired') {
        flashMsg('🐱 Pas de réponse à l’invitation.'); sfx('tick');
        inviteCooldownUntil = now + INVITE_COOLDOWN_MS;
      }
    }
    invitePrevStatus.set(room.uid, st);
  }
  const inc = incomingInvite();
  if (inc && invitePrevStatus.get('in:' + inc.from) !== 'pending') sfx('alert');
  if (inc) invitePrevStatus.set('in:' + inc.from, 'pending');
  maybeStartFromInvite();
  paintInviteUI();
  renderList();
}

/* Affiche/masque la notification destinataire + la barre expéditeur,
   met à jour le compte à rebours (appelé par intervalle 100 ms). */
function paintInviteUI() {
  const now = Date.now();
  const inc = incomingInvite();
  if (inviteOverlay) {
    inviteOverlay.classList.toggle('on', !!inc);
    if (inc) {
      const remain = inviteRemainingMs(inc, now);
      inviteOverlay.querySelector('.title').textContent =
        `🐱 ${inc.fromName || 'Un joueur'} t’invite à une partie du chat !`;
      inviteOverlay.querySelector('.bar i').style.width =
        Math.max(0, Math.min(100, remain / INVITE_TTL_MS * 100)) + '%';
      inviteOverlay.querySelector('.secs').textContent =
        Math.ceil(remain / 1000) + ' s pour répondre';
    }
  }
  (window.__sv ||= {}).inviteOpen = !!inc;
  const mine = myInvite();
  const pending = mine && inviteStatusAt(mine, now) === 'pending';
  if (inviteSentBar) {
    inviteSentBar.classList.toggle('on', !!pending);
    if (pending) {
      const who = peers.get(mine.to)?.data?.name || 'ton ami';
      inviteSentBar.querySelector('.txt').textContent =
        `🐱 Invitation envoyée à ${who}… ${Math.ceil(inviteRemainingMs(mine, now) / 1000)} s`;
    }
  }
  // Expiration côté expéditeur : je marque mon invitation expirée.
  if (mine && mine.status === 'pending' && now >= mine.expiresAt && room) {
    F.updateDoc(F.doc(db, 'rooms', room.code, 'invites', room.uid),
      { status: 'expired', updatedAt: now }).catch(() => {});
  }
}

/* Manette : A = accepter, B = refuser, quand la notification est ouverte. */
function invitePadTick() {
  const inc = incomingInvite();
  if (!inc) { padInvitePrev = [false, false]; return; }
  let pad = null;
  try {
    for (const p of navigator.getGamepads?.() || [])
      if (p?.connected && p.buttons?.length >= 2) { pad = p; break; }
  } catch {}
  if (!pad) return;
  const now = [!!pad.buttons[0]?.pressed, !!pad.buttons[1]?.pressed];
  if (now[0] && !padInvitePrev[0]) answerInvite(true);
  else if (now[1] && !padInvitePrev[1]) answerInvite(false);
  padInvitePrev = now;
}


let lastFrame = performance.now();
let lastPublishCheck = 0;
function frame() {
  requestAnimationFrame(frame);
  exposeApi();
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!room) return;
  // Vérifier la publication 4 fois/s suffit (envoi réel ≤ 2 Hz, voir
  // shouldPublish) : avant, l'état + le pseudo DOM étaient relus à chaque image.
  if (now - lastPublishCheck >= 250) { lastPublishCheck = now; publish(); tagTick(); }
  // Publication RTDB : setInterval 40 ms dans initRooms (25 Hz régulier,
  // pas quantifié par les images rAF qui donnerait ~20 Hz effectifs).
  const s = sv();
  const scene = s?.scene, T = s?.T, me = s?.eng?.pos;
  const playing = !!window.__svPlaying?.();
  for (const [uid, p] of peers) {
    if (uid === room.uid) continue;
    const fresh = !isStale(p.data.ts, Date.now());
    // Rendu un peu dans le passé : interpolation entre snapshots (RTDB ~25 Hz,
    // ou Firestore ~1,4 Hz) + extrapolation bornée par la vitesse si retard.
    const sampled = p.snaps?.length
      ? sampleSnapshots(p.snaps, Date.now() - (rtdb ? RT_INTERP_DELAY_MS : FS_INTERP_DELAY_MS)) : null;
    if (sampled) {
      p.cur.x = sampled.x; p.cur.y = sampled.y; p.cur.z = sampled.z;
      p.cur.yaw = sampled.yaw;
      p.poseSample = sampled;
    } else {
      const k = 1 - Math.exp(-8 * dt);
      p.cur.x += ((p.data.x || 0) - p.cur.x) * k;
      p.cur.y += ((p.data.y || 0) - p.cur.y) * k;
      p.cur.z += ((p.data.z || 0) - p.cur.z) * k;
      let dy = (p.data.yaw || 0) - p.cur.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      p.cur.yaw += dy * k;
    }
    if (fresh && scene && T) {
      if (!p.avatar) { p.avatar = makeAvatar(p); scene.add(p.avatar); }
      if (p.avatar.parent !== scene) scene.add(p.avatar);
      p.avatar.visible = true;
      p.avatar.position.set(p.cur.x, p.cur.y, p.cur.z);
      p.avatar.rotation.y = p.cur.yaw;
      const bones = p.avatar.userData.bones, ps = p.poseSample;
      if (bones?.length && ps?.poseA) {
        const n = Math.min(bones.length, ps.poseA.length, ps.poseB?.length || 0);
        for (let i = 0; i < n; i++) {
          const a = ps.poseA[i], b = ps.poseB[i];
          let dot = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3];
          const sgn = dot < 0 ? -1 : 1, f = ps.blend;
          const q = [0,1,2,3].map(k => a[k] + (sgn * b[k] - a[k]) * f);
          const len = Math.hypot(...q) || 1;
          bones[i].quaternion.set(q[0]/len, q[1]/len, q[2]/len, q[3]/len);
        }
      }
      const ring = p.avatar.userData.ring;
      if (ring) {
        ring.visible = roomMode() === 'chat' && roomDoc?.catUid === uid
          && roomDoc?.tagState === 'playing';
        const pulse = 1 + 0.18 * Math.sin(now / 160);
        ring.scale.set(pulse, 1, pulse);
      }
    } else if (p.avatar) p.avatar.visible = false;
    // Étiquette écran : nom + distance, collée au bord si hors champ.
    if (fresh && playing && me && T) {
      if (!p.pin) p.pin = makePin(p);
      const dist = Math.hypot(p.cur.x - me.x, p.cur.y - me.y, p.cur.z - me.z);
      const scr = toScreen(new T.V3(p.cur.x, p.cur.y + 2.3, p.cur.z));
      let x = scr.x, y = scr.y;
      if (!scr.front) { x = innerWidth - x; y = innerHeight - 70; }
      x = Math.max(56, Math.min(innerWidth - 56, x));
      y = Math.max(36, Math.min(innerHeight - 36, y));
      p.pin.style.display = 'block';
      p.pin.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
      if (!p.pinB) { p.pinB = p.pin.querySelector('b'); p.pinS = p.pin.querySelector('span'); }
      const isCat = roomMode() === 'chat' && roomDoc?.catUid === uid;
      const label = (p.data.name || 'Joueur') + '|' + (p.data.color || '') + '|' + Math.round(dist) + '|' + isCat;
      if (label !== p.pinLabel) {
        p.pinLabel = label;
        p.pin.classList.toggle('cat', isCat);
        p.pinB.textContent = (isCat ? '🐱 CHAT · ' : '') + (p.data.name || 'Joueur');
        p.pinB.style.color = p.data.color || '#ffedcf';
        p.pinS.textContent = Math.round(dist) + ' m';
      }
    } else if (p.pin) p.pin.style.display = 'none';
  }
  catBoostTick(dt);
  updateTagBanner();
  invitePadTick();
}

export function initRooms(deps) {
  ({ A, F, D, auth, db, rtdb, hub } = deps);
  say = deps.say;
  exposeApi();
  if (!document.getElementById('mp-tag')) {
    tagBanner = document.createElement('div');
    tagBanner.id = 'mp-tag';
    tagBanner.innerHTML = '<span class="arrow">⬆</span><span><span class="txt"></span><br><span class="sub"></span></span>';
    document.body.append(tagBanner);
    tagArrow = tagBanner.querySelector('.arrow');
    tagText = tagBanner.querySelector('.txt');
    tagSub = tagBanner.querySelector('.sub');
  }
  const modeHelp = {
    libre: 'Mode choisi : 🕸️ Libre — balade à deux, sans règles.',
    chat: 'Mode choisi : 🐱 Le chat — le chat (plus rapide) doit entrer dans les 10 m du chassé. Touché = rôles inversés !',
  };
  const paintModeChoice = () => {
    hub.querySelectorAll('.room-mode').forEach(b => {
      const on = b.dataset.mode === chosenMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const help = $('#hub-room-mode-help');
    if (help) help.textContent = modeHelp[chosenMode];
    const create = $('#hub-room-create');
    if (create) create.textContent = createRoomLabel(chosenMode);
  };
  hub.querySelectorAll('.room-mode').forEach(b => {
    b.onclick = () => { chosenMode = normalizeRoomMode(b.dataset.mode); paintModeChoice(); };
  });
  paintModeChoice();
  if (!document.getElementById('mp-pins')) {
    const pins = document.createElement('div');
    pins.id = 'mp-pins';
    document.body.append(pins);
  }
  if (!document.getElementById('mp-invite')) {
    inviteOverlay = document.createElement('div');
    inviteOverlay.id = 'mp-invite';
    inviteOverlay.innerHTML = '<div class="card"><p class="title"></p>'
      + '<p class="sub">Le chat doit entrer dans les 10 m du chassé, chat plus rapide. '
      + 'Entrée / manette A = accepter, Échap / manette B = refuser.</p>'
      + '<div class="bar"><i></i></div><p class="secs"></p>'
      + '<div class="btns"><button class="yes">✅ Accepter</button>'
      + '<button class="no">❌ Refuser</button></div></div>';
    document.body.append(inviteOverlay);
    inviteOverlay.querySelector('.yes').onclick = () => answerInvite(true);
    inviteOverlay.querySelector('.no').onclick = () => answerInvite(false);
    inviteSentBar = document.createElement('div');
    inviteSentBar.id = 'mp-invite-sent';
    inviteSentBar.innerHTML = '<span class="txt"></span><button>Annuler</button>';
    document.body.append(inviteSentBar);
    inviteSentBar.querySelector('button').onclick = () => cancelInvite();
    // Clavier : Entrée accepte, Échap refuse (avant le menu pause / le hub).
    addEventListener('keydown', e => {
      if (!incomingInvite()) return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault(); e.stopPropagation(); answerInvite(true);
      } else if (e.code === 'Escape') {
        e.preventDefault(); e.stopPropagation(); answerInvite(false);
      }
    }, true);
    setInterval(paintInviteUI, 100); // compte à rebours 15 s
  }
  const busy = async (btn, fn) => {
    btn.disabled = true;
    try { await fn(); } catch (e) { say(e.message || String(e)); }
    btn.disabled = false;
  };
  $('#hub-room-create').onclick = e => busy(e.currentTarget, createRoom);
  $('#hub-room-join').onclick = e => busy(e.currentTarget, async () => {
    const code = normalizeCode($('#hub-room-input').value);
    if (!code) throw new Error('Code invalide : 6 caractères, sans 0, O, 1, I ni L.');
    await joinRoom(code);
  });
  $('#hub-room-leave').onclick = () => leaveRoom();
  $('#hub-room-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(room.code); say('Code copié : ' + room.code); }
    catch { say('Code du salon : ' + room.code); }
  };
  $('#hub-pseudo').addEventListener('change', () => {
    try { localStorage.setItem('hub_pseudo', pseudo()); } catch {}
    if (room) { lastSent = null; publish(true); renderList(); }
  });
  addEventListener('pagehide', () => {
    if (!room) return;
    F.deleteDoc(F.doc(db, 'rooms', room.code, 'players', room.uid)).catch(() => {});
    if (rtRef) D.remove(rtRef).catch(() => {}); // + onDisconnect en secours
  });
  setInterval(renderList, 5000);
  // Sans base temps réel : onglet caché = plus d'images, on garde la présence.
  setInterval(() => { if (room && !rtdb && document.hidden) publish(); }, 1000);
  // Positions temps réel ~25 Hz (toiles23) : uniquement en salon, et
  // shouldPublishRT ne laisse passer que mouvement/pose/heartbeat.
  setInterval(() => { if (room) publishRT(); }, RT_PUBLISH_MS);
  requestAnimationFrame(frame);
  setRoomUI();
}

export const currentRoom = () => room;
