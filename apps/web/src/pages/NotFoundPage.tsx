import { Link } from 'react-router-dom';
import { Compass, Home, Search } from 'lucide-react';

export function NotFoundPage() {
  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col items-center px-4 py-16 text-center sm:py-24">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-subtle text-brand-dark">
        <Compass aria-hidden="true" className="h-7 w-7" />
      </div>
      <p className="mt-5 text-sm font-semibold uppercase tracking-wide text-text-muted">Page not found</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">This page does not exist</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-text-muted">
        The address may be incorrect, or the page may have been moved or removed.
      </p>
      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-control bg-brand-action px-5 py-2.5 text-sm font-semibold text-brand-foreground transition hover:bg-brand-action-hover"
        >
          <Home aria-hidden="true" className="h-4 w-4" />
          Go to Home
        </Link>
        <Link
          to="/search"
          className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-5 py-2.5 text-sm font-semibold transition hover:bg-surface-hover"
        >
          <Search aria-hidden="true" className="h-4 w-4" />
          Search WatchTube
        </Link>
      </div>
    </section>
  );
}
