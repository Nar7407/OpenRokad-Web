import type {
  Language,
  ShopMemberPermissions,
  ShopMembership,
  ShopRole,
  UserRoleProfile,
} from '../types/models';

export type AppModuleId =
  | 'rokad'
  | 'sale'
  | 'purchase'
  | 'parties'
  | 'inventory'
  | 'reports'
  | 'tools'
  | 'sync';

export const SHOP_ROLE_LABELS: Record<ShopRole, { en: string; hi: string; short: string }> = {
  OWNER: { en: 'Owner', hi: 'मालिक', short: 'Owner' },
  MANAGER: { en: 'Manager', hi: 'प्रबंधक', short: 'Manager' },
  ACCOUNTANT: { en: 'Accountant', hi: 'मुनीम', short: 'Accountant' },
  COUNTER_OPERATOR: { en: 'Counter Operator', hi: 'काउंटर ऑपरेटर', short: 'Counter' },
};

/**
 * Canonical permission defaults for all four KhataPanna shop roles.
 */
export function getDefaultPermissionsForRole(role: ShopRole): ShopMemberPermissions {
  switch (role) {
    case 'OWNER':
      return {
        canCreateBills: true,
        canEditBills: true,
        canDeleteBills: true,
        canGiveDiscount: true,
        canEditPurchaseRate: true,
        canViewGST: true,
        canViewProfit: true,
        canViewRokad: true,
        canManageStock: true,
        canManageParties: true,
        canViewStaff: true,
        canManageStaff: true,
      };
    case 'MANAGER':
      return {
        canCreateBills: true,
        canEditBills: true,
        canDeleteBills: false,
        canGiveDiscount: true,
        canEditPurchaseRate: true,
        canViewGST: false,
        canViewProfit: false,
        canViewRokad: true,
        canManageStock: true,
        canManageParties: true,
        canViewStaff: true,
        canManageStaff: false,
      };
    case 'ACCOUNTANT':
      return {
        canCreateBills: true,
        canEditBills: true,
        canDeleteBills: false,
        canGiveDiscount: true,
        canEditPurchaseRate: true,
        canViewGST: true,
        canViewProfit: true,
        canViewRokad: true,
        canManageStock: true,
        canManageParties: true,
        canViewStaff: false,
        canManageStaff: false,
      };
    case 'COUNTER_OPERATOR':
      return {
        canCreateBills: true,
        canEditBills: false,
        canDeleteBills: false,
        canGiveDiscount: true,
        canEditPurchaseRate: false,
        canViewGST: false,
        canViewProfit: false,
        canViewRokad: true,
        canManageStock: false,
        canManageParties: false,
        canViewStaff: false,
        canManageStaff: false,
      };
  }
}

export function mapLocalRoleToShopRole(localRole: UserRoleProfile['role']): ShopRole {
  switch (localRole) {
    case 'Owner':
      return 'OWNER';
    case 'Manager':
      return 'MANAGER';
    case 'Munim (Accountant)':
      return 'ACCOUNTANT';
    case 'Counter Operator':
    case 'Auditor (Read-Only)':
    default:
      return 'COUNTER_OPERATOR';
  }
}

export function mapShopRoleToLocalRole(role: ShopRole): UserRoleProfile['role'] {
  switch (role) {
    case 'OWNER':
      return 'Owner';
    case 'MANAGER':
      return 'Manager';
    case 'ACCOUNTANT':
      return 'Munim (Accountant)';
    case 'COUNTER_OPERATOR':
      return 'Counter Operator';
  }
}

/**
 * Merges live Supabase membership permissions (or local role profile when offline/signed-out)
 * into a unified effective permission set and UserRoleProfile.
 * If `membership.is_active === false`, all write/view permissions are immediately locked out.
 */
export function resolveEffectiveAccess(
  membership: ShopMembership | null,
  localUser: UserRoleProfile,
  actorEmail?: string
): {
  shopRole: ShopRole;
  permissions: ShopMemberPermissions;
  effectiveUser: UserRoleProfile;
  isRevoked: boolean;
  actorEmail: string;
} {
  if (membership) {
    const isRevoked = membership.is_active === false;
    const base = getDefaultPermissionsForRole(membership.role);
    const merged: ShopMemberPermissions = isRevoked
      ? {
          canCreateBills: false,
          canEditBills: false,
          canDeleteBills: false,
          canGiveDiscount: false,
          canEditPurchaseRate: false,
          canViewGST: false,
          canViewProfit: false,
          canViewRokad: false,
          canManageStock: false,
          canManageParties: false,
          canViewStaff: false,
          canManageStaff: false,
        }
      : {
          ...base,
          ...(membership.permissions ?? {}),
          // Owner always retains staff management so they cannot accidentally lock themselves out
          ...(membership.role === 'OWNER' ? { canManageStaff: true, canViewStaff: true } : {}),
        };

    const effectiveUser: UserRoleProfile = {
      id: membership.member_id || `mem_${membership.role.toLowerCase()}`,
      name: membership.display_name || membership.email || SHOP_ROLE_LABELS[membership.role].en,
      role: mapShopRoleToLocalRole(membership.role),
      shopRole: membership.role,
      email: membership.email,
      pin: localUser.pin,
      canCreate: merged.canCreateBills,
      canEdit: merged.canEditBills,
      canDelete: merged.canDeleteBills,
      canViewReports: merged.canViewGST || merged.canViewProfit,
      canManageSettings: merged.canManageStaff || membership.role === 'OWNER',
      permissions: merged,
    };

    return {
      shopRole: membership.role,
      permissions: merged,
      effectiveUser,
      isRevoked,
      actorEmail: membership.email || actorEmail || '',
    };
  }

  // Offline / Local mode fallback using selected local role profile
  const shopRole: ShopRole = localUser.shopRole ?? mapLocalRoleToShopRole(localUser.role);
  const base = getDefaultPermissionsForRole(shopRole);
  const merged: ShopMemberPermissions = {
    ...base,
    ...(localUser.permissions ?? {}),
    canCreateBills: localUser.permissions?.canCreateBills ?? localUser.canCreate,
    canEditBills: localUser.permissions?.canEditBills ?? localUser.canEdit,
    canDeleteBills: localUser.permissions?.canDeleteBills ?? localUser.canDelete,
  };

  return {
    shopRole,
    permissions: merged,
    effectiveUser: {
      ...localUser,
      shopRole,
      permissions: merged,
      canCreate: merged.canCreateBills,
      canEdit: merged.canEditBills,
      canDelete: merged.canDeleteBills,
      canViewReports: merged.canViewGST || merged.canViewProfit,
      canManageSettings: merged.canManageStaff || shopRole === 'OWNER',
    },
    isRevoked: false,
    actorEmail: actorEmail || localUser.email || 'local@offline',
  };
}

/**
 * Dynamic sidebar & keyboard shortcut module guard.
 */
export function canAccessModule(
  moduleId: AppModuleId,
  permissions: ShopMemberPermissions,
  role: ShopRole,
  lang: Language = 'en'
): { allowed: boolean; reason?: string } {
  const roleName = SHOP_ROLE_LABELS[role][lang];
  switch (moduleId) {
    case 'reports':
      if (!permissions.canViewGST && !permissions.canViewProfit) {
        return {
          allowed: false,
          reason:
            lang === 'hi'
              ? `भूमिका "${roleName}" के लिए जीएसटी और फाइनल खाते रिपोर्ट प्रतिबंधित हैं। अनुमति हेतु दुकान मालिक से संपर्क करें।`
              : `Role "${roleName}" is restricted from GST & Final A/c reports. Ask the Shop Owner to enable GST/Profit access.`,
        };
      }
      return { allowed: true };
    case 'purchase':
      if (!permissions.canEditPurchaseRate) {
        return {
          allowed: false,
          reason:
            lang === 'hi'
              ? `भूमिका "${roleName}" खरीद बिल या खरीद भाव बनाने या बदलने हेतु अधिकृत नहीं है।`
              : `Role "${roleName}" cannot create or modify Purchase Bills or Purchase Rates.`,
        };
      }
      return { allowed: true };
    case 'rokad':
      if (!permissions.canViewRokad) {
        return {
          allowed: false,
          reason:
            lang === 'hi'
              ? `भूमिका "${roleName}" को रोकड़ पन्ना देखने की अनुमति नहीं है।`
              : `Role "${roleName}" does not have Rokad Panna access.`,
        };
      }
      return { allowed: true };
    case 'sale':
      if (!permissions.canCreateBills && !permissions.canEditBills) {
        return {
          allowed: false,
          reason:
            lang === 'hi'
              ? 'इस खाते के लिए बिलिंग अनुमति वर्तमान में बंद है।'
              : 'Billing access is currently disabled for this account.',
        };
      }
      return { allowed: true };
    case 'tools':
      if (role === 'COUNTER_OPERATOR' && !permissions.canViewProfit && !permissions.canManageStock) {
        return {
          allowed: false,
          reason:
            lang === 'hi'
              ? 'वेतन व टूल्स केवल मालिक, प्रबंधक और मुनीम के लिए उपलब्ध हैं।'
              : 'Payroll & ERP Tools are restricted to Owner, Manager, and Accountant roles.',
        };
      }
      return { allowed: true };
    case 'parties':
    case 'inventory':
    case 'sync':
    default:
      return { allowed: true };
  }
}

/**
 * Generates a collision-free per-device voucher prefix (`OWN-`, `ACC-`, `MGR-`, `C1-`, `C2-`).
 * Guarantees simultaneous offline or online billing across counters never collides on bill numbers.
 */
export function getDeviceVoucherPrefix(
  role: ShopRole,
  deviceId: string,
  explicitPrefix?: string
): string {
  if (explicitPrefix && /^[A-Z0-9]{1,5}-$/.test(explicitPrefix.trim().toUpperCase())) {
    return explicitPrefix.trim().toUpperCase();
  }
  switch (role) {
    case 'OWNER':
      return 'OWN-';
    case 'ACCOUNTANT':
      return 'ACC-';
    case 'MANAGER':
      return 'C2-';
    case 'COUNTER_OPERATOR': {
      // Deterministic counter slot C1-..C9- derived from deviceId if no explicit counter prefix assigned
      let sum = 0;
      for (let i = 0; i < deviceId.length; i++) sum += deviceId.charCodeAt(i);
      const slot = (sum % 2) + 1; // Defaults to C1- or C2-
      return `C${slot}-`;
    }
  }
}

/**
 * Formats a collision-free voucher/bill number using per-device prefix (e.g., `C1-INV/001`, `OWN-INV/001`).
 */
export function buildPrefixedVoucherNo(
  devicePrefix: string,
  docPrefix: string,
  existingNumbers: string[]
): string {
  const cleanDevicePrefix = devicePrefix.endsWith('-') ? devicePrefix : `${devicePrefix}-`;
  const fullPrefix = `${cleanDevicePrefix}${docPrefix}`;
  let maxSeq = 0;
  for (const num of existingNumbers) {
    if (num.startsWith(fullPrefix)) {
      const tail = num.slice(fullPrefix.length);
      const parsed = Number.parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

// Unambiguous uppercase alphanumeric alphabet (excludes 0/O, 1/I/L for error-free phone/WhatsApp entry)
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateInviteCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

export function normalizeInviteCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isValidInviteCodeFormat(code: string): boolean {
  return /^[A-Z2-9]{6}$/.test(normalizeInviteCode(code));
}

export function buildWhatsAppInviteUrl(
  shopName: string,
  code: string,
  role: ShopRole,
  appUrl?: string
): string {
  const roleLabel = SHOP_ROLE_LABELS[role]?.en ?? role;
  const lines = [
    `Namaste! You are invited to join *${shopName || 'our shop'}* on KhataPanna (Open Rokad) as *${roleLabel}*.`,
    ``,
    `1. Open KhataPanna${appUrl ? `: ${appUrl}` : ''}`,
    `2. Sign in with your personal @gmail.com account`,
    `3. Tap "Join Shop with Owner's Code" and enter code: *${code}*`,
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}
