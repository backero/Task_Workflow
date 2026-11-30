/**
 * Mirrors backero-backend's utils/constants.js#ROLE_HIERARCHY and
 * middleware/role.middleware.js#requireAttendancePermission: admin role
 * (or above) always passes; below that, an explicit permission string is
 * required. Kept as a small standalone helper (not pulled from a shared
 * package) since every app in this monorepo keeps its own independent copy
 * of cross-cutting constants like this one.
 */
const ROLE_HIERARCHY: Record<string, number> = {
  super_admin: 7,
  chairman: 6,
  founder: 5,
  admin: 4,
  manager: 3,
  team_lead: 2,
  member: 1,
};

export function hasAccess(role: string | undefined, permissions: string[] | undefined, permissionCode: string): boolean {
  const level = role ? ROLE_HIERARCHY[role] || 0 : 0;
  if (level >= ROLE_HIERARCHY.admin) return true;
  return !!permissions?.includes(permissionCode);
}
