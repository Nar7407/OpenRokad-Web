/**
 * Pure, deterministic 4-state startup & onboarding state machine for KhataPanna.
 *
 * Guarantees:
 * 1. `Company Setup` (`OWNER_COMPANY_SETUP`) NEVER opens automatically on unauthenticated launch.
 * 2. `Company Setup` NEVER opens when a staff member joins an existing shop via 6-char invite code.
 * 3. `Company Setup` ONLY opens when the user explicitly clicks "Create My Shop (Owner)".
 */

export type OnboardingState =
  | 'SIGNED_OUT'
  | 'NEEDS_SHOP_CHOICE'
  | 'OWNER_COMPANY_SETUP'
  | 'READY';

export interface OnboardingInputs {
  /** Signed in with Google via Supabase (or cached offline profile) */
  hasProfile: boolean;
  /** User has an active shop membership row in `shop_members` (or local joined/created shop) */
  hasActiveMembership: boolean;
  /** User explicitly chose "Continue in Offline Local Mode" (persisted in localStorage) */
  offlineLocalModeAccepted: boolean;
  /** User explicitly clicked "Create My Shop (Owner)" from NEEDS_SHOP_CHOICE */
  ownerCompanySetupRequested: boolean;
  /** User explicitly opened the shop choice modal from Settings/Header while in READY */
  manualShopChoiceRequested: boolean;
  /** Optional `?autostart=1` bypass for automated smoke testing */
  autostartBypass?: boolean;
}

/**
 * Resolves the single authoritative onboarding state.
 */
export function resolveOnboardingState(inputs: OnboardingInputs): OnboardingState {
  // 1. Explicit Owner Company Setup path — ONLY entered after clicking "Create My Shop (Owner)"
  if (inputs.ownerCompanySetupRequested) {
    return 'OWNER_COMPANY_SETUP';
  }

  // 2. Explicit manual open of "Create My Shop / Join Shop with Code" from Settings/Header
  if (inputs.manualShopChoiceRequested) {
    return 'NEEDS_SHOP_CHOICE';
  }

  // 3. Active shop member (OWNER, MANAGER, ACCOUNTANT, COUNTER_OPERATOR) -> straight to Rokad Panna
  if (inputs.hasActiveMembership) {
    return 'READY';
  }

  // 4. Signed in with Google, but no row in `shop_members` yet -> force two-option shop choice
  if (inputs.hasProfile) {
    return 'NEEDS_SHOP_CHOICE';
  }

  // 5. Unauthenticated user -> READY if they already chose Offline Local Mode (or autostart), else SIGNED_OUT
  if (inputs.offlineLocalModeAccepted || inputs.autostartBypass) {
    return 'READY';
  }

  return 'SIGNED_OUT';
}

export const OFFLINE_LOCAL_MODE_KEY = 'khatapanna_offline_local_mode_v1';

export function getOfflineLocalModeAcceptedSync(): boolean {
  try {
    return localStorage.getItem(OFFLINE_LOCAL_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOfflineLocalModeAcceptedSync(accepted: boolean): void {
  try {
    if (accepted) {
      localStorage.setItem(OFFLINE_LOCAL_MODE_KEY, '1');
    } else {
      localStorage.removeItem(OFFLINE_LOCAL_MODE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}
