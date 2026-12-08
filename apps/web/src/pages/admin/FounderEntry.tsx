import React, { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ApertureLogo,
} from '../../components/brand/ApertureLogo';
import { ThemeToggle } from '../../components/theme/ThemeToggle';
import { apiClient, getApiErrorMessage } from '../../api/apiClient';
import { useAuth } from '../../auth/useAuth';
import { ADMIN_ROUTES } from '../../config/adminRoutes';
import { FounderPortal } from './FounderPortal';
import { Lock, LogIn, KeyRound, ShieldCheck, RefreshCw } from 'lucide-react';

interface FounderAuthStatus {
  initialized: boolean;
  setupKeyConfigured: boolean;
  setupAvailable: boolean;
  loginAvailable: boolean;
}

export const FounderEntry: React.FC = () => {
  const { state, refresh } = useAuth();
  const [status, setStatus] = useState<FounderAuthStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingStatus(true);
    setStatusError('');
    try {
      const response = await apiClient.get<FounderAuthStatus>('/api/v1/founder/auth/status', { signal });
      setStatus(response.data);
    } catch (error) {
      if (signal?.aborted) return;
      setStatusError(getApiErrorMessage(
        error,
        'Founder authentication status is temporarily unavailable.',
      ));
    } finally {
      if (!signal?.aborted) setIsLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadStatus(controller.signal);
    return () => controller.abort();
  }, [loadStatus]);

  const handleLogout = useCallback(async () => {
    try {
      await apiClient.post('/api/v1/founder/auth/logout');
    } finally {
      await refresh();
    }
  }, [refresh]);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    setNotice('');
    setIsSubmitting(true);
    try {
      await apiClient.post('/api/v1/founder/auth/login', {
        email: email.trim(),
        password,
      });
      setPassword('');
      await refresh();
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Founder sign-in failed. Check your credentials and retry.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetup = async (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    setNotice('');
    if (password.length < 12) {
      setFormError('Use a Founder password of at least 12 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setFormError('The Founder password confirmation does not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post('/api/v1/founder/setup', {
        setupKey: setupKey.trim(),
        email: email.trim(),
        password,
      });
      setPassword('');
      setConfirmPassword('');
      setSetupKey('');
      setNotice('Founder account initialized. Sign in below through the private Founder entry.');
      await loadStatus();
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Founder initialization failed.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (state.status === 'authenticated') {
    if (state.user.role === 'SUPER_ADMIN') {
      return <FounderPortal onLogout={handleLogout} />;
    }
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas-obsidian p-6 text-text-primary">
        <section role="alert" className="w-full max-w-lg rounded-card border border-border-dark bg-surface-dark p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-red-500/30 bg-red-500/10 text-red-400">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold">Founder Access Restricted</h1>
          <p className="mt-2 text-sm text-text-muted">
            This private entry point is reserved for the platform Founder account.
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Link
              to={ADMIN_ROUTES.PARTNER_ADMIN_PORTAL}
              className="rounded-control border border-border-dark bg-surface-subtle px-4 py-2 text-sm font-medium text-text-secondary transition hover:bg-surface-raised"
            >
              Partner Operations Portal
            </Link>
            <Link
              to="/"
              className="rounded-control bg-brand-action px-4 py-2 text-sm font-bold text-brand-foreground transition hover:bg-brand-action-hover"
            >
              Return to WatchTube
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (state.status === 'loading' || isLoadingStatus) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas-obsidian p-6 text-text-muted">
        <p role="status" className="inline-flex items-center gap-2 text-sm">
          <RefreshCw className="h-4 w-4 animate-spin" /> Verifying the private Founder entry…
        </p>
      </main>
    );
  }

  if (statusError || state.status === 'unavailable' || !status) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas-obsidian p-6">
        <section role="alert" className="w-full max-w-md rounded-card border border-border-dark bg-surface-dark p-8 text-center">
          <h1 className="text-lg font-bold text-text-primary">Founder Entry Unavailable</h1>
          <p className="mt-2 text-sm text-text-muted">
            {statusError || (state.status === 'unavailable' ? state.message : 'The Founder service did not respond.')}
          </p>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="mt-6 inline-flex items-center gap-2 rounded-control bg-brand-action px-4 py-2 text-sm font-bold text-brand-foreground transition hover:bg-brand-action-hover"
          >
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
        </section>
      </main>
    );
  }

  const isSetup = !status.initialized && status.setupAvailable;

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-canvas-obsidian p-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.12),transparent_45%),radial-gradient(circle_at_bottom_right,rgba(37,99,235,0.14),transparent_45%)]" />
      <div className="absolute right-6 top-6 z-10">
        <ThemeToggle />
      </div>

      <section className="relative z-10 w-full max-w-md rounded-card border border-border-dark bg-surface-dark p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <ApertureLogo className="h-8 w-8 text-brand-cyan" />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-brand-cyan">
              Private Founder Entry
            </p>
            <h1 className="text-lg font-bold text-text-primary">WatchTube Executive Control</h1>
          </div>
        </div>

        {!status.initialized && !status.setupAvailable && (
          <div className="mt-6 rounded-control border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            Founder initialization is not configured on this server. The platform owner must configure
            <span className="mx-1 font-mono text-xs">FOUNDER_SETUP_KEY</span>
            before this entry can initialize the Founder account.
          </div>
        )}

        {notice && (
          <div role="status" className="mt-6 rounded-control border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            {notice}
          </div>
        )}

        {formError && (
          <div role="alert" className="mt-6 rounded-control border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
            {formError}
          </div>
        )}

        {isSetup ? (
          <form onSubmit={handleSetup} className="mt-6 space-y-4">
            <div className="rounded-control border border-brand-cyan/20 bg-brand-cyan/5 p-3 text-xs text-text-muted">
              <div className="flex items-center gap-1.5 font-semibold text-brand-cyan">
                <ShieldCheck className="h-4 w-4" /> One-time initialization
              </div>
              <p className="mt-1">
                This creates the single SUPER_ADMIN account. After success, the public setup endpoint
                permanently refuses further Founder creation.
              </p>
            </div>

            <label className="block text-sm font-medium text-text-secondary">
              Founder setup key
              <input
                type="password"
                autoComplete="off"
                required
                value={setupKey}
                onChange={(event) => setSetupKey(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <label className="block text-sm font-medium text-text-secondary">
              Founder email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <label className="block text-sm font-medium text-text-secondary">
              Founder password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <label className="block text-sm font-medium text-text-secondary">
              Confirm Founder password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-control bg-brand-action py-2 font-bold text-brand-foreground transition hover:bg-brand-action-hover disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              {isSubmitting ? 'Initializing Founder…' : 'Initialize Founder Account'}
            </button>
          </form>
        ) : status.initialized ? (
          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-text-secondary">
              Founder email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <label className="block text-sm font-medium text-text-secondary">
              Founder password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-control border border-border-dark bg-canvas-obsidian px-4 py-2 text-text-primary outline-none focus:ring-2 focus:ring-focus"
              />
            </label>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-control bg-brand-action py-2 font-bold text-brand-foreground transition hover:bg-brand-action-hover disabled:opacity-60"
            >
              <LogIn className="h-4 w-4" />
              {isSubmitting ? 'Signing in…' : 'Sign in to Founder Portal'}
            </button>

            <p className="text-center text-xs text-text-muted">
              Ordinary creator and partner sign-in cannot access this portal.
            </p>
          </form>
        ) : null}
      </section>
    </main>
  );
};
