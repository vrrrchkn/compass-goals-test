/**
 * Barrel export for all common auth guards.
 *
 * Common guards live in `core/auth/guards/` and are reusable across many
 * routes. Page-specific guards are co-located with their components.
 */
export { requireAuth } from './require-auth.guard';
export { redirectIfAuthenticated } from './redirect-if-authenticated.guard';
export { requireAdmin } from './require-admin.guard';
export { requireAuthAndConsent } from './require-auth-and-consent.guard';
export { hasAdminOverride } from './admin-override';
