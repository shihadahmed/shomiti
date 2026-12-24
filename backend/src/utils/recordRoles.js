import ApiError from './ApiError.js';

/** Super Admin is checked by exact built-in role name. */
export function isSuperAdmin(actor) {
  return Boolean(actor) && actor.role === 'super_admin';
}

/**
 * Soft-delete actors are Treasurers and the custom role named "Admin"
 * (case-insensitive, trimmed). Super Admin never qualifies.
 */
export function isSoftDeleteActor(actor) {
  if (!actor || typeof actor.role !== 'string') return false;
  return actor.role === 'treasurer' || actor.role.trim().toLowerCase() === 'admin';
}

export function assertSuperAdmin(actor) {
  if (!isSuperAdmin(actor)) {
    throw ApiError.forbidden('Only a Super Admin can perform this action.', 'ROLE_NOT_ALLOWED');
  }
}

export function assertSoftDeleteActor(actor) {
  if (!isSoftDeleteActor(actor)) {
    throw ApiError.forbidden(
      'Only an Admin or Treasurer can soft delete records.',
      'ROLE_NOT_ALLOWED',
    );
  }
}
