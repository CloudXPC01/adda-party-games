// Firebase web app config: turns on online rooms across phones (steps in docs/SETUP-ONLINE.md).
// Values come from a local .env.local file (see .env.example), which is never committed.
// Without them the app falls back to local test mode (rooms only work between tabs on one device).
// These values are public by design once deployed; the database rules (database.rules.json) protect the data.
const env = import.meta.env;

export const firebaseConfig = env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_DATABASE_URL
  ? {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      databaseURL: env.VITE_FIREBASE_DATABASE_URL,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    }
  : null;
