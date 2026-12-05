import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import { ADMIN_ROUTES } from '../../config/adminRoutes';
import { Lock, ArrowRight } from 'lucide-react';

export const AdminEntryGate: React.FC = () => {
  const { state } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (state.status === 'unauthenticated') {
      navigate('/auth/login?redirect=' + encodeURIComponent(ADMIN_ROUTES.GENERIC_ADMIN), { replace: true });
      return;
    }

    if (state.status === 'authenticated' && state.user) {
      if (state.user.role === 'SUPER_ADMIN') {
        navigate(ADMIN_ROUTES.FOUNDER_PORTAL, { replace: true });
      } else if (state.user.role === 'ADMIN') {
        navigate(ADMIN_ROUTES.PARTNER_ADMIN_PORTAL, { replace: true });
      } else if (state.user.role === 'MODERATOR') {
        navigate(ADMIN_ROUTES.MODERATOR_PORTAL, { replace: true });
      }
    }
  }, [state, navigate]);

  if (state.status === 'loading') {
    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-obsidian flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-text-muted">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary"></div>
          <p className="text-sm">Verifying staff security credentials…</p>
        </div>
      </div>
    );
  }

  // If user is authenticated as regular USER / VIEWER:
  if (
    state.status === 'authenticated' &&
    state.user &&
    state.user.role !== 'SUPER_ADMIN' &&
    state.user.role !== 'ADMIN' &&
    state.user.role !== 'MODERATOR'
  ) {
    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-obsidian flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-surface-raised border border-border-light dark:border-border-dark rounded-card p-6 shadow-sm text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center text-red-600 dark:text-red-400">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-text-primary">Staff Access Restricted</h1>
          <p className="text-sm text-text-muted">
            Administrative portals are reserved for authorized WatchTube staff and partner administrators. Your account does not possess staff privileges.
          </p>
          <div className="pt-2">
            <button
              onClick={() => navigate('/', { replace: true })}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-control bg-surface-subtle text-text-primary hover:bg-border-light dark:hover:bg-border-dark transition-colors"
            >
              Return to Homepage <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas-light dark:bg-canvas-obsidian flex items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-text-muted">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary"></div>
        <p className="text-sm">Routing to assigned operational portal…</p>
      </div>
    </div>
  );
};
