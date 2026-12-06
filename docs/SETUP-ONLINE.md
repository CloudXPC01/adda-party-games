# Switching on online rooms (free)

Until this is done, rooms run in **test mode**: they only connect browser tabs on the same device.
Everything else in the app works without it. Takes about 10 minutes, once. Firebase's free plan
(Spark) is plenty for a friend group; no card needed.

## 1. Create the Firebase project
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. **Add project** → name it `adda-party` → you can turn Google Analytics **off** → Create.

## 2. Realtime Database
1. Left menu → **Build → Realtime Database** → **Create Database**.
2. Location: **Singapore (asia-southeast1)** (closest to India).
3. Start in **locked mode** → Enable.
4. Open the **Rules** tab, delete everything, paste the contents of `database.rules.json` from this folder, and click **Publish**.

## 3. Anonymous sign-in
Left menu → **Build → Authentication** → Get started → **Sign-in method** → **Anonymous** → Enable → Save.
(Nobody makes an account; each phone gets a hidden ID so it can only read its own cards.)

## 4. Connect the app
1. Project Overview (home) → the **</>** (Web) button → nickname `adda` → Register app (no hosting checkbox needed).
2. Copy the `firebaseConfig` object it shows.
3. Copy `.env.example` to `.env.local` and fill in each value from that object:
   ```
   VITE_FIREBASE_API_KEY=…
   VITE_FIREBASE_DATABASE_URL=…
   ```
   Make sure the database URL is there (copy it from the Realtime Database page if the snippet lacks it).
   `.env.local` is gitignored, so your project stays out of the repository.
4. Restart `npm run dev`, or rebuild with `npm run build`.

These keys end up in the built app anyway (every Firebase web app ships them); the database rules are what
protect the data. For extra safety, restrict the API key to your site's domain in Google Cloud Console →
APIs & Services → Credentials.

## 5. Put it online so friends can install it
Friends need a public HTTPS link. Firebase Hosting is free and lives in the same project:
```powershell
npx firebase-tools login
npx firebase-tools use --add      # pick adda-party
npm run build
npx firebase-tools deploy --only hosting,database
```
Your link is `https://<project-id>.web.app`. Open it on each phone:
- **Android (Chrome):** menu ⋮ → **Install app**.
- **iPhone (Safari):** Share → **Add to Home Screen**.

After any change: `npm run build` then `npx firebase-tools deploy --only hosting`. Phones pick up the new
version the next time the app is opened.

## Old rooms
Rooms are deleted when the last person leaves. Rooms left open by closed apps stay in the database; they are
tiny. To clear them: Realtime Database → Data → delete the `rooms` node (when nobody is playing).
