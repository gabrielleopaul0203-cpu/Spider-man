# Configurer Firebase (connexion Google, synchro, salons)

1. Va sur https://console.firebase.google.com → **Ajouter un projet** (Analytics inutile).
2. **Build → Authentication → Commencer → Google** : active-le, choisis ton e-mail, enregistre.
3. Dans **Authentication → Paramètres → Domaines autorisés**, ajoute `TON-PSEUDO.github.io`.
4. **Build → Firestore Database → Créer** (mode production, région `eur3` ou proche).
5. Onglet **Règles** de Firestore : remplace par le contenu ci-dessous, puis **Publier**.
6. **Paramètres du projet (roue dentée) → Vos applications → `</>` Web** : enregistre l'app, copie l'objet `firebaseConfig`.
7. Colle ces valeurs dans `firebase-config.js`, commit, push. C'est fini.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
    match /rooms/{code} {
      allow get, create: if request.auth != null;
      match /players/{uid} {
        allow read: if request.auth != null;
        allow write: if request.auth != null && request.auth.uid == uid;
      }
    }
  }
}
```
