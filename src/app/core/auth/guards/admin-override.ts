import { User } from '../../store/user/user.model';

/**
 * Helper to check if a user is an admin and has an active route override
 * for the current URL. Used inside guards to short-circuit redirects.
 */
export function hasAdminOverride(user: User | null | undefined, url: string): boolean {
  return !!(user?.isAdmin && user.adminOverridePaths?.includes(url));
}
