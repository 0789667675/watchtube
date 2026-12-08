import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApertureLogo } from '../../components/brand/ApertureLogo';
import { getApiErrorMessage } from '../../api/apiClient';
import { authApi } from '../../auth/authApi';

export function EmailVerificationPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      await authApi.confirmEmailVerification(token);
      setMessage('Email verified.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Email verification could not be completed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas-light p-6 dark:bg-canvas-obsidian">
      <section className="w-full max-w-md rounded-card border border-border bg-surface-light p-6 shadow-lg dark:bg-surface-dark">
        <div className="flex justify-center"><ApertureLogo /></div>
        <h1 className="mt-6 text-center text-2xl font-bold">Verify your email</h1>
        {token ? (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <p className="text-sm text-text-muted">Confirm the email address associated with this verification link.</p>
            {error && <p role="alert" className="text-sm text-status-warning">{error}</p>}
            {message && <p role="status" className="text-sm text-text-muted">{message}</p>}
            <button
              type="submit"
              disabled={submitting || Boolean(message)}
              className="w-full rounded-control bg-brand-action py-2.5 font-semibold text-brand-foreground hover:bg-brand-action-hover disabled:opacity-60"
            >
              {submitting ? 'Verifying…' : 'Verify email'}
            </button>
          </form>
        ) : (
          <p role="alert" className="mt-4 text-sm text-status-warning">
            This verification link is missing its token.
          </p>
        )}
        <p className="mt-4 text-center text-sm text-text-muted">
          <Link to="/auth/login" className="text-brand-primary hover:underline">Back to sign in</Link>
        </p>
      </section>
    </main>
  );
}
