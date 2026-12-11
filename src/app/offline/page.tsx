import type { Metadata } from 'next';
import { Logo } from '@/components/brand';

export const metadata: Metadata = { title: 'Offline' };

export default function OfflinePage() {
  return (
    <main id="main" className="auth-wrap" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="card stack" style={{ maxWidth: 420, textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Logo size={40} />
        </div>
        <h1 style={{ fontSize: '1.4rem', margin: 0 }}>You&apos;re offline</h1>
        <p className="muted" style={{ margin: 0 }}>
          StashIt needs a connection to load your figures — they&apos;re never stored on this device for offline use. Check your connection and try again.
        </p>
        <div>
          {/* A plain link: reloads the page the user was on once the connection is back. */}
          <a className="button" href="/home">
            Try again
          </a>
        </div>
      </div>
    </main>
  );
}
