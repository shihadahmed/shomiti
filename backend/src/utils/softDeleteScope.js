import { isSuperAdmin } from './recordRoles.js';

/** Explicit server-side scope that includes active and soft-deleted rows. */
export function withDeleted(options = {}) {
  return { ...options, includeDeleted: true };
}

/**
 * Management-list scope: active rows plus root-deleted rows for Super Admin;
 * active rows only for every other actor.
 */
export function rootScopeFor(actor) {
  return isSuperAdmin(actor) ? { includeDeletedRoots: true } : {};
}
