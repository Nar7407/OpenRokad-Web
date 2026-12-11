import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { GoogleUserProfile } from '../types/models';
import {
  attachUserIdToPendingRecords,
  getCachedGoogleProfileSync,
  setCachedGoogleProfileSync,
  updateSyncMeta,
} from '../db/database';

/**
 * Least-privilege Google Workspace scope configured via OAuth setup:
 * private hidden `appDataFolder` for cross-device Web <-> Android ledger sync.
 */
export const SCOPES = ['https://www.googleapis.com/auth/drive.appdata'];

// Reuse existing Firebase app if already initialized
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// Access tokens are cached STRICTLY IN MEMORY — never written to localStorage/sessionStorage/IndexedDB.
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;

function extractGoogleProfile(user: User, tokenIssuedAt?: number): GoogleUserProfile {
  const googleProviderData = user.providerData?.find((p) => p.providerId === 'google.com');
  return {
    google_sub: googleProviderData?.uid || user.uid,
    email: user.email || googleProviderData?.email || '',
    name: user.displayName || googleProviderData?.displayName || user.email || 'Google User',
    avatar_url: user.photoURL || googleProviderData?.photoURL || '',
    signed_in_at: Date.now(),
    last_token_issued_at: tokenIssuedAt,
  };
}

export function getInMemoryAccessToken(): string | null {
  if (!cachedAccessToken) return null;
  // Treat token as expired 60 seconds before 1-hour expiry window
  if (cachedTokenExpiresAt > 0 && Date.now() >= cachedTokenExpiresAt - 60_000) {
    return null;
  }
  return cachedAccessToken;
}

export function clearInMemoryAccessToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
}

export function hasValidDriveToken(): boolean {
  return Boolean(getInMemoryAccessToken());
}

/**
 * Initializes offline-resilient Google auth state listener.
 * If the shop PC opens offline, the locally cached profile remains active and never blocks access.
 */
export function initGoogleAuth(callbacks: {
  onProfileChange: (profile: GoogleUserProfile | null) => void;
  onTokenChange: (hasToken: boolean) => void;
}): () => void {
  // 1. Immediately hydrate from offline profile cache so zero-internet boot never logs out
  const cached = getCachedGoogleProfileSync();
  if (cached) {
    callbacks.onProfileChange(cached);
  }
  callbacks.onTokenChange(hasValidDriveToken());

  // 2. Listen to Firebase Auth state changes when online
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      const existing = getCachedGoogleProfileSync();
      const profile: GoogleUserProfile = {
        ...extractGoogleProfile(user, existing?.last_token_issued_at),
        signed_in_at: existing?.signed_in_at ?? Date.now(),
      };
      setCachedGoogleProfileSync(profile);
      await updateSyncMeta({ cached_profile: profile }).catch(() => undefined);
      callbacks.onProfileChange(profile);
      callbacks.onTokenChange(hasValidDriveToken());
      return;
    }

    // If completely offline, preserve cached offline profile so user is never kicked out
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const offlineProfile = getCachedGoogleProfileSync();
      callbacks.onProfileChange(offlineProfile);
      callbacks.onTokenChange(false);
      return;
    }

    if (!isSigningIn) {
      clearInMemoryAccessToken();
      callbacks.onTokenChange(false);
      // Preserve offline cached profile unless user explicitly signed out;
      // this lets the user keep working offline/online and reconnect Drive cleanly.
      const offlineProfile = getCachedGoogleProfileSync();
      callbacks.onProfileChange(offlineProfile);
    }
  });
}

/**
 * Interactive Google Sign-In (must be called from a button click / user gesture).
 * Obtains an in-memory Google Drive `drive.appdata` OAuth access token and persists
 * non-secret user profile metadata locally for offline-first continuity.
 */
export async function googleSignIn(options?: {
  loginHint?: string;
}): Promise<{ profile: GoogleUserProfile; accessToken: string }> {
  isSigningIn = true;
  try {
    const customParams: Record<string, string> = {};
    if (options?.loginHint) {
      customParams.login_hint = options.loginHint;
    }
    provider.setCustomParameters(customParams);

    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token. Please allow Drive app data access.');
    }

    const now = Date.now();
    cachedAccessToken = credential.accessToken;
    // Standard Google OAuth access token TTL is 3600s
    cachedTokenExpiresAt = now + 55 * 60 * 1000;

    const profile = extractGoogleProfile(result.user, now);
    setCachedGoogleProfileSync(profile);
    await updateSyncMeta({ cached_profile: profile });
    await attachUserIdToPendingRecords(profile.google_sub);

    return { profile, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Explicit Sign Out: clears in-memory OAuth token, Firebase Auth session, and offline profile cache.
 */
export async function googleSignOut(): Promise<void> {
  clearInMemoryAccessToken();
  setCachedGoogleProfileSync(null);
  await updateSyncMeta({ cached_profile: null }).catch(() => undefined);
  try {
    await auth.signOut();
  } catch {
    // Allow offline sign-out even if network is unavailable
  }
}
