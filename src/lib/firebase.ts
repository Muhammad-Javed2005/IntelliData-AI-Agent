import { initializeApp, getApps, getApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';

interface PublicFirebaseConfigResponse extends FirebaseOptions {
  enabled?: boolean;
}

export const googleAuthProvider = new GoogleAuthProvider();

let cachedAuth: Auth | null = null;
let pendingInit: Promise<Auth | null> | null = null;

function readBuildTimeConfig(): FirebaseOptions | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (!apiKey || !authDomain || !projectId) {
    return null;
  }
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
    appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || undefined,
  };
}

function initAuthFromOptions(options: FirebaseOptions): Auth {
  const app = getApps().length ? getApp() : initializeApp(options);
  cachedAuth = getAuth(app);
  return cachedAuth;
}

async function resolveFirebaseAuth(): Promise<Auth | null> {
  if (cachedAuth) return cachedAuth;

  const buildConfig = readBuildTimeConfig();
  if (buildConfig) {
    return initAuthFromOptions(buildConfig);
  }

  if (typeof fetch === 'undefined') {
    return null;
  }

  try {
    const res = await fetch('/v1/auth/firebase-config', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as PublicFirebaseConfigResponse;
    if (!data.apiKey || !data.authDomain || !data.projectId) {
      return null;
    }
    return initAuthFromOptions({
      apiKey: data.apiKey,
      authDomain: data.authDomain,
      projectId: data.projectId,
      storageBucket: data.storageBucket || undefined,
      messagingSenderId: data.messagingSenderId || undefined,
      appId: data.appId || undefined,
    });
  } catch {
    return null;
  }
}

function ensureFirebaseAuthPromise(): Promise<Auth | null> {
  if (cachedAuth) return Promise.resolve(cachedAuth);
  if (!pendingInit) {
    pendingInit = resolveFirebaseAuth().finally(() => {
      if (!cachedAuth) {
        pendingInit = null;
      }
    });
  }
  return pendingInit;
}

// Warm up config in browser so signInWithPopup runs synchronously on click
if (typeof window !== 'undefined') {
  const buildConfig = readBuildTimeConfig();
  if (buildConfig) {
    initAuthFromOptions(buildConfig);
  } else {
    void ensureFirebaseAuthPromise();
  }
}

export async function getFirebaseAuth(): Promise<Auth> {
  const auth = await ensureFirebaseAuthPromise();
  if (!auth) {
    throw new Error(
      'Google Sign-In is not configured. Set FIREBASE_API_KEY in Google AI Studio Secrets (or VITE_FIREBASE_API_KEY in .env).'
    );
  }
  return auth;
}

export async function signInWithGoogle() {
  const auth = await getFirebaseAuth();
  return signInWithPopup(auth, googleAuthProvider);
}

export async function logOut(): Promise<void> {
  const auth = cachedAuth ?? (await ensureFirebaseAuthPromise());
  if (auth) {
    await signOut(auth);
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const auth = await getFirebaseAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
