// Firebase wiring: App Check, anonymous Auth, Firestore history, Remote Config
// and Firebase AI Logic (hybrid on-device + cloud inference).
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken } from "firebase/app-check";
import { getAuth, signInAnonymously, onAuthStateChanged } from "firebase/auth";
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
} from "firebase/firestore";
import { getRemoteConfig, fetchAndActivate, getValue } from "firebase/remote-config";
import { getAI, GoogleAIBackend } from "firebase/ai";
import { RC_DEFAULTS } from "./core/config.js";

// Public Firebase web config. This is not a secret: access is controlled by
// App Check, Security Rules and API restrictions, not by hiding these values.
export const firebaseConfig = {
  apiKey: "AIzaSyDXYGkYS3qXHI9pELuiLYvKJfgyJ0dGMLs",
  authDomain: "redactfirst-c3dd6.firebaseapp.com",
  projectId: "redactfirst-c3dd6",
  storageBucket: "redactfirst-c3dd6.firebasestorage.app",
  messagingSenderId: "268892752203",
  appId: "1:268892752203:web:a66f48a867638f0ad780ce",
};

// reCAPTCHA (Google Cloud Fraud Defense) site key for App Check. Public by design.
const RECAPTCHA_SITE_KEY = "6Le6lzUuAAAAAMOgLZAPYs9zW13VhYfEFGXjEAKd";

export const app = initializeApp(firebaseConfig);

// Local development uses the App Check debug provider. Register the token that
// the console prints in Firebase console > App Check > Manage debug tokens.
// Never commit a debug token.
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
if (isLocal) {
  let stored = null;
  try {
    stored = localStorage.getItem("rf_appcheck_debug_token");
  } catch {}
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = stored || true;
}

export const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

export async function appCheckReady() {
  const t = await getToken(appCheck, false);
  return Boolean(t?.token);
}

export const auth = getAuth(app);
export const db = getFirestore(app);
export const ai = getAI(app, { backend: new GoogleAIBackend() });

// ---------- Auth ----------
export function ensureSignedIn() {
  return new Promise((resolve, reject) => {
    const stop = onAuthStateChanged(auth, (user) => {
      if (user) {
        stop();
        resolve(user);
      }
    });
    signInAnonymously(auth).catch((e) => {
      stop();
      reject(e);
    });
  });
}

// ---------- Remote Config ----------
const rc = getRemoteConfig(app);
rc.settings.minimumFetchIntervalMillis = isLocal ? 0 : 15 * 60 * 1000;
rc.settings.fetchTimeoutMillis = 8000;
rc.defaultConfig = RC_DEFAULTS;

export async function loadRemoteConfig() {
  let source = "defaults";
  try {
    await fetchAndActivate(rc);
    source = getValue(rc, "cloud_model").getSource();
  } catch (e) {
    console.warn("Remote Config fetch failed, using defaults", e);
  }
  return {
    source,
    cloudModel: getValue(rc, "cloud_model").asString() || RC_DEFAULTS.cloud_model,
    fallbackCloudModel: getValue(rc, "fallback_cloud_model").asString() || RC_DEFAULTS.fallback_cloud_model,
    thinkingLevel: getValue(rc, "cloud_thinking_level").asString() || RC_DEFAULTS.cloud_thinking_level,
    detectPrompt: getValue(rc, "detect_prompt").asString() || RC_DEFAULTS.detect_prompt,
    taskPrompts: getValue(rc, "task_prompts").asString(),
    taskRouting: getValue(rc, "task_routing").asString(),
    maxInputChars: getValue(rc, "max_input_chars").asNumber() || RC_DEFAULTS.max_input_chars,
    historyEnabled: getValue(rc, "history_enabled").asBoolean(),
  };
}

// ---------- Firestore history (redacted text only) ----------
function historyCol(uid) {
  return collection(db, "users", uid, "history");
}

/** Saves ONLY redacted strings. The placeholder->value map never leaves memory. */
export async function saveHistory(uid, entry) {
  const clip = (s) => String(s ?? "").slice(0, 20000);
  return addDoc(historyCol(uid), {
    task: entry.task,
    redactedInput: clip(entry.redactedInput),
    redactedOutput: clip(entry.redactedOutput),
    entityCounts: entry.entityCounts ?? {},
    detector: entry.detector ?? "rules",
    cloudModel: entry.cloudModel ?? "",
    inferenceSource: entry.inferenceSource ?? "",
    createdAt: serverTimestamp(),
  });
}

export async function listHistory(uid, n = 12) {
  const snap = await getDocs(query(historyCol(uid), orderBy("createdAt", "desc"), limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export function deleteHistory(uid, id) {
  return deleteDoc(doc(db, "users", uid, "history", id));
}
