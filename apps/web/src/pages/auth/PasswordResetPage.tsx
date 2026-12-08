import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { getApiErrorMessage } from '../../api/apiClient';
import { authApi } from '../../auth/authApi';
import { useAuth } from '../../auth/useAuth';

export function PasswordResetPage() {
  const { refresh } = useAuth();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMessage('');
    setError('');
  }, [token]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      if (token) {
        await authApi.confirmPasswordReset(token, password);
        await refresh();
        setMessage('Password updated. Sign in again on all devices.');
      } else {
        await authApi.requestPasswordReset(email);
        setMessage('If an account exists for that email, password reset instructions may be sent.');
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'The password reset request could not be completed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas-light p-6 dark:bg-canvas-obsidian">
      <section className="w-full max-w-md rounded-card border border-border bg-surface-light p-6 shadow-lg dark:bg-surface-dark">
        <div className="flex justify-center"><ApertureLogo /></div>
        <h1 className="mt-6 text-center text-2xl font-bold">
          {token ? 'Choose a new password' : 'Reset your password'}
        </h1>
        <form onSubmit={submit} className="mt-6 space-y-4">
          {token ? (
            <label className="block text-sm font-medium">
              New password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                required
                className="mt-1 w-full rounded-control border border-border bg-canvas-light px-4 py-2 dark:bg-canvas-obsidian"
              />
            </label>
          ) : (
            <label className="block text-sm font-medium">
              Email address
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                autoComplete="email"
                required
                className="mt-1 w-full rounded-control border border-border bg-canvas-light px-4 py-2 dark:bg-canvas-obsidian"
              />
            </label>
          )}
          {error && <p role="alert" className="text-sm text-status-warning">{error}</p>}
          {message && <p role="status" className="text-sm text-text-muted">{message}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-control bg-brand-action py-2.5 font-semibold text-brand-foreground hover:bg-brand-action-hover disabled:opacity-60"
          >
            {submitting ? 'Please wait…' : token ? 'Update password' : 'Request reset'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-text-muted">
          <Link to="/auth/login" className="text-brand-primary hover:underline">Back to sign in</Link>
        </p>
      </section>
    </main>
  );
}
