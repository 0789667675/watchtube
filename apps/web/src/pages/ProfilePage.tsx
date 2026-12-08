import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChannelAvatar } from '../components/account/ChannelAvatar';
import { LoadingState } from '../components/video/ViewerState';
import { useAuth } from '../auth/useAuth';
import { authApi } from '../auth/authApi';
import { getApiErrorMessage } from '../api/apiClient';

export function ProfilePage() {
  const { state } = useAuth();
  const [verificationMessage, setVerificationMessage] = useState('');
  const [verificationError, setVerificationError] = useState('');
  const [requestingVerification, setRequestingVerification] = useState(false);

  if (state.status !== 'authenticated') {
    return <LoadingState label="Loading your profile…" />;
  }

  return (
    <section className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <header className="rounded-card border border-border bg-surface-light p-6 dark:bg-surface-dark sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight">Profile</h1>
        <p className="mt-2 break-all text-sm text-text-muted">{state.user.email}</p>
      </header>

      <section className="mt-6 rounded-card border border-border bg-surface-light p-6 dark:bg-surface-dark" aria-labelledby="email-verification-heading">
        <h2 id="email-verification-heading" className="text-lg font-bold">Email verification</h2>
        <p className="mt-2 text-sm text-text-muted">Request a verification link for your account email.</p>
        {verificationError && <p role="alert" className="mt-3 text-sm text-status-warning">{verificationError}</p>}
        {verificationMessage && <p role="status" className="mt-3 text-sm text-text-muted">{verificationMessage}</p>}
        <button
          type="button"
          disabled={requestingVerification}
          onClick={async () => {
            setRequestingVerification(true);
            setVerificationError('');
            setVerificationMessage('');
            try {
              const response = await authApi.requestEmailVerification();
              setVerificationMessage(response.alreadyVerified
                ? 'This email is already verified.'
                : response.message ?? 'If available, verification instructions may be sent.');
            } catch (error) {
              setVerificationError(getApiErrorMessage(error, 'Email verification could not be requested.'));
            } finally {
              setRequestingVerification(false);
            }
          }}
          className="mt-4 rounded-control bg-brand-action px-5 py-2.5 font-semibold text-brand-foreground hover:bg-brand-action-hover disabled:opacity-60"
        >
          {requestingVerification ? 'Requesting…' : 'Request verification email'}
        </button>
      </section>

      <section className="mt-8" aria-labelledby="profile-channels-heading">
        <h2 id="profile-channels-heading" className="mb-4 text-xl font-bold">Your channels</h2>
        {state.user.channels.length > 0 ? (
          <ul className="space-y-3">
            {state.user.channels.map((channel) => (
              <li key={channel.id}>
                <Link
                  to={`/channel/${encodeURIComponent(channel.handle)}`}
                  className="flex items-center gap-4 rounded-card border border-border bg-surface-light p-4 transition hover:bg-surface-hover dark:bg-surface-dark"
                >
                  <ChannelAvatar channel={channel} size="large" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{channel.name}</span>
                    <span className="mt-1 block truncate text-sm text-text-muted">{channel.handle}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-card border border-border bg-surface-light p-6 text-center dark:bg-surface-dark">
            <p className="font-semibold">No creator channels yet</p>
            <p className="mt-1 text-sm text-text-muted">Create a channel in Studio to start publishing.</p>
            <Link to="/studio" className="mt-4 inline-flex rounded-control bg-brand-action px-5 py-2.5 font-semibold text-brand-foreground hover:bg-brand-action-hover">
              Open Creator Studio
            </Link>
          </div>
        )}
      </section>
    </section>
  );
}
