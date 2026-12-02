/**
 * ProtectedRoute — secure auth gate.
 *
 * Security checks (in order):
 *  1. Token present in session
 *  2. Token not expired (client-side JWT decode)
 *  3. storeApiKey in session matches currently configured tenant key
 *  4. Auth state loaded (async /me call complete)
 *
 * A REJECTED session (401/403) → clear session + redirect to /login.
 * A session we merely couldn't VERIFY (server down, 5xx, or a 429 from the auth
 * rate limiter) is not a rejection: the session is kept and a retry is offered,
 * because silently dumping the admin on /login for a transient blip loses their
 * work and reads as a random logout.
 * No unauthenticated data is rendered — loading spinner shown until check completes.
 */
import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { isSigningOut } from '../lib/v2/session';
import { tenantNow } from '../lib/v2/tenant';
import { Loader2, WifiOff } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<Props> = ({ children }) => {
  const { isLoaded, isAuthenticated, authUnreachable, retryVerify, logout, user } = useAuth();

  if (!isLoaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center space-y-3">
          <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />
          <p className="text-sm text-muted-foreground">Verifying session…</p>
        </div>
      </div>
    );
  }

  if (authUnreachable) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center space-y-4 max-w-sm">
          <WifiOff className="h-8 w-8 text-muted-foreground mx-auto" />
          <div className="space-y-1">
            <p className="font-medium">Couldn't verify your session</p>
            <p className="text-sm text-muted-foreground">
              The server didn't respond. You are still signed in. This is not a
              sign-out.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              onClick={() => { void retryVerify(); }}
              className="px-4 py-2 text-sm rounded-md bg-primary text-primary-foreground hover:opacity-90"
            >
              Retry
            </button>
            <button
              onClick={() => { void logout(); }}
              className="px-4 py-2 text-sm rounded-md border hover:bg-accent"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Signing out: the page is leaving for the issuer's /logout; a redirect to /login would cancel it.
    if (isSigningOut()) return null;
    return <Navigate to="/login" replace />;
  }

  // Warehouse logins (FLOOR-D2): a store picker or packer works in the warehouse phone app, not here.
  // Exactly these two roles; every other role keeps the admin. The slug comes from the tenant binding.
  const slug = tenantNow()?.slug;
  const role: string = user?.role ?? '';
  if (user && (role === 'picker' || role === 'packer') && slug) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center space-y-4 max-w-sm">
          <div className="space-y-2">
            <p className="text-xl font-semibold">Your work is in the warehouse app</p>
            <p className="text-sm text-muted-foreground">
              Pickers and packers work on their phone at wms-{slug}.gc.mw. Open it there and sign in with the same e-mail and password.
            </p>
          </div>
          <a
            href={`https://wms-${slug}.gc.mw/`}
            className="block w-full px-4 py-3 text-base font-medium rounded-md bg-primary text-primary-foreground hover:opacity-90"
          >
            Open the warehouse app
          </a>
          <button
            onClick={() => { void logout(); }}
            className="px-3 py-1.5 text-xs rounded-md border hover:bg-accent"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
