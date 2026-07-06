import { Routes } from '@angular/router';
import { requireAuth, redirectIfAuthenticated, requireAdmin, requireAuthAndConsent } from './core/auth/guards';
import { earlyAccessGuard } from './first-time/early-access/early-access.guard';
import { consentGuard } from './first-time/consent/consent.guard';

export const routes: Routes = [
  // Admin Routes — must be logged in + must be admin
  { path: 'admin', loadComponent: () => import('./admin/admin-panel/admin-panel.component')
    .then((mod) => mod.AdminPanelComponent), canActivate: [requireAuth, requireAdmin] },
  // First-Time User Experience Routes (public pages)
  { path: 'landing', loadComponent: () => import('./first-time/landing/landing.component')
    .then((mod) => mod.LandingComponent), canActivate: [redirectIfAuthenticated] },
  { path: 'login', loadComponent: () => import('./first-time/login/login.component')
    .then((mod) => mod.LoginComponent), canActivate: [redirectIfAuthenticated] },
  // First-Time User Experience Routes (gated pages)
  { path: 'consent', loadComponent: () => import('./first-time/consent/consent.component')
    .then((mod) => mod.ConsentComponent), canActivate: [requireAuth, consentGuard] },
  { path: 'early-access', loadComponent: () => import('./first-time/early-access/early-access.component')
    .then((mod) => mod.EarlyAccessComponent), canActivate: [requireAuth, earlyAccessGuard] },
  { path: 'onboarding', loadComponent: () => import('./first-time/onboarding/onboarding.component')
    .then((mod) => mod.OnboardingComponent), canActivate: [requireAuthAndConsent] },
  // Main Routes
  { path: 'home', loadComponent: () => import('./main/home/home.component')
    .then((mod) => mod.HomeComponent), canActivate: [requireAuthAndConsent] },
  { path: '', loadComponent: () => import('./first-time/landing/landing.component')
    .then((mod) => mod.LandingComponent), canActivate: [redirectIfAuthenticated] },
  { path: '**', redirectTo: 'landing', pathMatch: 'full' },
];
