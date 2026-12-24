// Fonctions pures des salons multijoueur (testables hors navigateur).

// Alphabet sans caractères ambigus (pas de 0/O, 1/I/L).
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export function makeCode(rand = Math.random) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++)
    code += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
  return code;
}

/** Normalise un code saisi par l'utilisateur ; renvoie '' s'il est invalide. */
export function normalizeCode(raw) {
  const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== CODE_LENGTH) return '';
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return '';
  return code;
}

export const STALE_MS = 15000;
export const isStale = (ts, now) => !Number.isFinite(ts) || now - ts > STALE_MS;

/**
 * Faut-il publier la position ? Au plus ~2 fois/seconde quand on bouge,
 * plus un battement de cœur toutes les 5 s pour rester « présent ».
 * (Quota gratuit Firestore : 20 000 écritures/jour pour tout le projet.)
 */
export function shouldPublish(prev, next, now) {
  if (!prev) return true;
  const dt = now - prev.ts;
  if (dt >= 5000) return true;                 // heartbeat
  if (dt < 500) return false;                  // jamais plus de 2 Hz
  const moved = Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z);
  if (moved > 1.5) return true;
  if (Math.abs(next.yaw - prev.yaw) > 0.35) return true;
  if (next.mode !== prev.mode) return true;
  return false;
}

const PALETTE = ['#ef6161', '#5896e8', '#ffd166', '#7bd88a', '#c792ea', '#ff9f68', '#4dd0e1', '#f78fb3'];
export function colorFor(uid) {
  let h = 0;
  for (const ch of String(uid || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export const cleanName = raw => String(raw || '').trim().slice(0, 24) || 'Joueur';

/* ---------- Modes de salon + jeu du chat (toiles17) ---------- */
export const ROOM_MODES = ['libre', 'chat'];
export const normalizeRoomMode = m => (m === 'chat' ? 'chat' : 'libre');
export const TAG_TOUCH_M = 10;         // zone invisible autour du chassé (demande Léo-Paul)
export const TAG_COOLDOWN_MS = 3000;   // immunité du nouveau chat
export const TAG_COUNTDOWN_MS = 3000;  // compte à rebours avant le départ

/** Machine à états du chat, arbitrée par l'hôte.
 *  Renvoie l'état suivant ('waiting' | 'countdown' | 'playing'). */
export function tagNextState(state, playerCount, now, startsAt) {
  if (playerCount < 2) return 'waiting';
  if (state === 'countdown') return now >= (startsAt || 0) ? 'playing' : 'countdown';
  if (state === 'playing') return 'playing';
  return 'countdown'; // waiting (ou inconnu) + 2 joueurs -> on lance le compte à rebours
}

/** Un touché est-il valide maintenant ? (partie en cours, immunité finie, assez près) */
export function canTag({ state, now, immuneUntil, distance, armed = true }) {
  return state === 'playing' && armed && now >= (immuneUntil || 0) && distance <= TAG_TOUCH_M;
}

/** Réarmement après un touché : les joueurs sont dans la zone de 10 m au
 *  moment de l'échange, donc pas de nouveau touché tant qu'ils ne se sont
 *  pas éloignés de plus de 10 m (et que l'immunité est finie). */
export function tagRearmed(distance, now, immuneUntil) {
  return distance > TAG_TOUCH_M && now >= (immuneUntil || 0);
}

/** Boost de vitesse du chat : multiplicateur de vitesse horizontale par
 *  image (~+35 %/s tant qu'on bouge, plafonné) ; 1 = aucun boost. */
export const CAT_BOOST_RATE = 0.35;
export const CAT_BOOST_MAX_SPEED = 62;
export function catBoostFactor(speed, dt) {
  if (!(speed > 4) || speed >= CAT_BOOST_MAX_SPEED || !(dt > 0)) return 1;
  return 1 + CAT_BOOST_RATE * Math.min(dt, 0.05);
}

/** Applique un touché : le touché devient le chat, l'ancien chat marque 1 point. */
export function applyTag(scores, catUid, targetUid) {
  const next = { ...(scores || {}) };
  next[catUid] = (Number(next[catUid]) || 0) + 1;
  return { catUid: targetUid, scores: next };
}

/** Angle relatif vers une cible pour la flèche HUD (0 = droit devant,
 *  positif = à droite). Avant moteur = (sin yaw, cos yaw). */
export function relativeBearing(dx, dz, yaw) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);       // avant
  const rx = -Math.cos(yaw), rz = Math.sin(yaw);      // droite
  return Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
}

/* ---------- Invitations au chat (toiles18) ---------- */
export const INVITE_TTL_MS = 15000;      // 15 s pour répondre (demande Léo-Paul)
export const INVITE_COOLDOWN_MS = 10000; // anti-spam après refus/expiration

/** Libellé du bouton de création selon le mode choisi (clair, sans ambiguïté). */
export const createRoomLabel = mode =>
  normalizeRoomMode(mode) === 'chat' ? 'Créer un salon 🐱 Le chat' : 'Créer un salon 🕸️ Libre';

/** État effectif d'une invitation : pending expirée -> 'expired'. */
export function inviteStatusAt(invite, now) {
  if (!invite) return '';
  if (invite.status === 'pending' && now >= (invite.expiresAt || 0)) return 'expired';
  return invite.status || '';
}
export const inviteRemainingMs = (invite, now) =>
  Math.max(0, (invite?.expiresAt || 0) - now);

/** Peut-on envoyer une invitation ? Une seule en attente + cooldown anti-spam. */
export function canSendInvite({ pending, cooldownUntil = 0, now }) {
  if (pending && inviteStatusAt(pending, now) === 'pending') return false;
  return now >= cooldownUntil;
}

/** Champs Firestore d'une nouvelle invitation (doc id = uid de l'expéditeur). */
export function inviteFields(from, fromName, to, now) {
  return {
    from, fromName: cleanName(fromName), to, status: 'pending',
    createdAt: now, expiresAt: now + INVITE_TTL_MS, updatedAt: now,
  };
}

/* ---------- Temps réel (toiles22, ~25 Hz depuis toiles23) ----------
   Les positions passent par Realtime Database (gratuit Spark : 100 connexions
   simultanées, 10 Go/mois de téléchargement), Firestore ne garde que la
   présence lente (heartbeat), les salons, invitations et l'arbitrage du chat.
   Payload mesuré ~295 octets/envoi (pose 24 os incluse) : à 25 Hz ≈ 7,4 Ko/s
   par joueur, soit ~27 Mo par heure-joueur en téléchargement, donc
   ~370 heures-joueur/mois dans les 10 Go gratuits (~185 h de sessions à
   deux). Au-delà de ~25-30 Hz, le gain devient invisible : le réseau et
   l'affichage (60 images/s) limitent avant la cadence d'envoi. */
export const RT_PUBLISH_MS = 40;        // ~25 Hz max (toiles23, avant 80 ms)
export const RT_PHONE_PUBLISH_MS = 67;  // ~15 Hz sur téléphone (toiles25) :
// 25 Hz + pose 24 os + décodage des snapshots saturaient l'iPhone
// (« le jeu se réactualise trop souvent »). PC : 25 Hz inchangé.
export const RT_HEARTBEAT_MS = 2000;
export const RT_INTERP_DELAY_MS = 75;   // on rend légèrement dans le passé
export const RT_EXTRAPOLATE_MS = 100;   // extrapolation max si retard réseau

export function shouldPublishRT(prev, next, now, intervalMs = RT_PUBLISH_MS) {
  if (!prev) return true;
  const dt = now - prev.ts;
  if (dt >= RT_HEARTBEAT_MS) return true;
  if (dt < intervalMs) return false;
  const moved = Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z);
  if (moved > 0.04) return true;
  if (Math.abs(next.yaw - prev.yaw) > 0.02) return true;
  if (next.mode !== prev.mode || next.zap !== prev.zap || next.name !== prev.name) return true;
  // Pose seule (animé sur place, balancement accroché) : on envoie si la pose
  // a vraiment changé, pas pour du bruit de quantification.
  if (typeof prev.pose === 'string' && typeof next.pose === 'string'
      && prev.pose.length === next.pose.length && prev.pose) {
    let diff = 0;
    for (let i = 0; i < prev.pose.length; i++)
      if (prev.pose[i] !== next.pose[i] && ++diff > 10) return true;
  }
  return false;
}

/** Échantillonne un tampon de snapshots [{t,x,y,z,yaw,vx,vy,vz,pose}] au
 *  temps de rendu rt : interpolation entre les deux snapshots qui encadrent,
 *  extrapolation bornée (vitesse) si rt dépasse le dernier. Renvoie
 *  {x,y,z,yaw,poseA,poseB,blend} ou null si tampon vide. */
export function sampleSnapshots(snaps, rt) {
  if (!snaps?.length) return null;
  const last = snaps[snaps.length - 1];
  if (rt >= last.t) {
    const ahead = Math.min(RT_EXTRAPOLATE_MS, rt - last.t) / 1000;
    return {
      x: last.x + (last.vx || 0) * ahead,
      y: last.y + (last.vy || 0) * ahead,
      z: last.z + (last.vz || 0) * ahead,
      yaw: last.yaw, poseA: last.pose || null, poseB: last.pose || null, blend: 0,
    };
  }
  let i = snaps.length - 1;
  while (i > 0 && snaps[i - 1].t > rt) i--;
  const b = snaps[i], a = snaps[Math.max(0, i - 1)];
  if (a === b || b.t <= a.t)
    return { x: b.x, y: b.y, z: b.z, yaw: b.yaw, poseA: b.pose || null, poseB: b.pose || null, blend: 0 };
  const f = Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t)));
  let dy = b.yaw - a.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  return {
    x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f,
    yaw: a.yaw + dy * f, poseA: a.pose || null, poseB: b.pose || null, blend: f,
  };
}

/* Pose du vrai modèle : quaternions des os principaux, quantifiés en int8
   (composante -1..1 -> octet) puis base64. ~20 os = 80 octets -> 108 car. */
export const POSE_BONE_RE = /^(hip|pelvis|spine|neck|head|clavicle|shoulder|upperarm|lowerarm|forearm|hand|upperleg|lowerleg|foot)(_|$)/i;
export const selectPoseBones = bones =>
  (bones || []).filter(b => POSE_BONE_RE.test(b?.name || '')).slice(0, 24);

export function encodePose(quats) {
  const bytes = new Uint8Array(quats.length * 4);
  quats.forEach((q, i) => {
    for (let k = 0; k < 4; k++)
      bytes[i * 4 + k] = Math.round((Math.max(-1, Math.min(1, q[k])) * 0.5 + 0.5) * 255);
  });
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function decodePose(str) {
  if (typeof str !== 'string' || !str || str.length > 400) return null;
  try {
    const bin = atob(str);
    if (bin.length % 4) return null;
    const out = [];
    for (let i = 0; i < bin.length; i += 4) {
      const q = [0, 1, 2, 3].map(k => bin.charCodeAt(i + k) / 255 * 2 - 1);
      const n = Math.hypot(...q) || 1;
      out.push(q.map(v => v / n));
    }
    return out;
  } catch { return null; }
}

// Solo propre (toiles25, demande Léo-Paul) : les actualisations serveur
// temps réel ne tournent que quand on est au moins deux. Seul (hors salon
// ou seul dans un salon en attendant un ami) : zéro envoi de position.
export function countFreshPeers(entries, myUid, now, staleFn) {
  let n = 0;
  for (const [uid, p] of entries) {
    if (uid === myUid) continue;
    if (staleFn(p?.data?.ts, now)) continue;
    n++;
  }
  return n;
}
export const rtShouldRun = freshPeerCount => freshPeerCount > 0;
