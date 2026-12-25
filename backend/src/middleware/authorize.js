import ApiError from '../utils/ApiError.js';
import { ROLES } from '../config/constants.js';

/** Allows only the listed roles. Must run after authenticate. */
export function requireRoles(...roles) {
  const allowed = roles.flat();
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!allowed.includes(req.user.role)) {
      return next(
        ApiError.forbidden('Your role does not permit this action.', 'ROLE_NOT_ALLOWED'),
      );
    }
    return next();
  };
}

/** Allows only users with the specific permission. Must run after authenticate. */
export function requirePermission(...permissions) {
  const required = permissions.flat();
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    const userPerms = req.user.permissions || [];
    if (!required.some((p) => userPerms.includes(p))) {
      return next(
        ApiError.forbidden(`Missing required permission: ${required.join(' or ')}`, 'FORBIDDEN'),
      );
    }
    return next();
  };
}

/**
 * Allows access if the user's role is in the flat roles list OR if the user
 * has any of the listed permissions. Unauthenticated -> 401; otherwise 403
 * ROLE_NOT_ALLOWED.
 */
export function requireRolesOrPermission(roles = [], permissions = []) {
  const allowedRoles = roles.flat();
  const allowedPermissions = permissions.flat();
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (allowedRoles.includes(req.user.role)) return next();
    const userPerms = req.user.permissions || [];
    if (allowedPermissions.some((p) => userPerms.includes(p))) return next();
    return next(
      ApiError.forbidden('Your role does not permit this action.', 'ROLE_NOT_ALLOWED'),
    );
  };
}

/** Blocks member-portal accounts from staff endpoints. */
export function requireStaff(req, _res, next) {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role === ROLES.MEMBER) {
    return next(ApiError.forbidden('Staff access required.', 'STAFF_ONLY'));
  }
  return next();
}

/** Finance roles (can move money) */
export const requireFinance = requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER);

/** Strict role check for the full-site financial statement (super_admin or custom Admin). */
export function isSiteStatementRole(role) {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === ROLES.SUPER_ADMIN || normalized === 'admin';
}

export function requireSiteStatementAccess(req, _res, next) {
  if (!req.user) return next(ApiError.unauthorized());
  if (!isSiteStatementRole(req.user.role)) {
    return next(
      ApiError.forbidden('Your role does not permit this action.', 'ROLE_NOT_ALLOWED'),
    );
  }
  return next();
}

/** Approver roles for expense workflow */
export const requireExpenseApprover = requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY, ROLES.PRESIDENT);

/** General approval roles (savings, expenses, etc.) */
export const requireApprover = requireRoles(ROLES.SUPER_ADMIN, ROLES.TREASURER, ROLES.GENERAL_SECRETARY, ROLES.PRESIDENT);

export default {
  requireRoles,
  requireStaff,
  requireRolesOrPermission,
  requireFinance,
  requireExpenseApprover,
  requireApprover,
  requirePermission,
  isSiteStatementRole,
  requireSiteStatementAccess,
};
