import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  enabled: boolean;
}

interface LocalFirebaseConfigFile {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_CONFIG_PATH = path.resolve(__dirname, '../../firebase-applet-config.json');

function readOptionalLocalConfig(): LocalFirebaseConfigFile {
  try {
    if (!fs.existsSync(LOCAL_CONFIG_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as LocalFirebaseConfigFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getFirebaseProjectId(): string {
  const fromEnv =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (fromEnv) return fromEnv;
  return readOptionalLocalConfig().projectId?.trim() || '';
}

export function getPublicFirebaseWebConfig(): FirebaseWebConfig {
  const local = readOptionalLocalConfig();
  const apiKey =
    process.env.FIREBASE_API_KEY?.trim() ||
    process.env.VITE_FIREBASE_API_KEY?.trim() ||
    local.apiKey?.trim() ||
    '';
  const authDomain =
    process.env.FIREBASE_AUTH_DOMAIN?.trim() ||
    process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ||
    local.authDomain?.trim() ||
    '';
  const projectId = getFirebaseProjectId();
  const storageBucket =
    process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ||
    local.storageBucket?.trim() ||
    '';
  const messagingSenderId =
    process.env.FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    process.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    local.messagingSenderId?.trim() ||
    '';
  const appId =
    process.env.FIREBASE_APP_ID?.trim() ||
    process.env.VITE_FIREBASE_APP_ID?.trim() ||
    local.appId?.trim() ||
    '';

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    enabled: Boolean(apiKey && authDomain && projectId),
  };
}

function getAdminAuthInstance(): Auth {
  if (getApps().length > 0) {
    return getAuth(getApp());
  }
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error(
      'Firebase project ID is not configured. Set FIREBASE_PROJECT_ID in environment variables.'
    );
  }
  const adminApp = initializeApp({ projectId });
  return getAuth(adminApp);
}

export const adminAuth = {
  verifyIdToken: (idToken: string, checkRevoked?: boolean) =>
    getAdminAuthInstance().verifyIdToken(idToken, checkRevoked),
};
