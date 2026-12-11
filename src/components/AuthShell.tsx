import Link from 'next/link';
import { BRAND, Logo, Mascot, type MascotMood } from './brand';

/** Sign-in pages: brand panel on large screens, a single focused form everywhere. */
export function AuthShell({ title, subtitle, children, mood = 'wave' }: { title: string; subtitle?: string; children: React.ReactNode; mood?: MascotMood }) {
  return (
    <div className="auth-page">
      <aside className="auth-art" aria-hidden="true">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 800, fontSize: '1.3rem' }}>
          <Logo size={40} showText={false} />
          StashIt
        </div>
        <div>
          <Mascot size={160} mood={mood} />
          <h2>{BRAND.tagline}</h2>
          <p style={{ opacity: 0.85, maxWidth: 420 }}>Budgets, goals and shared money in one private place. Statements are read on your device and never uploaded.</p>
        </div>
        <p className="small" style={{ opacity: 0.7 }}>
          Your data is protected by row-level security. Only you — and people you explicitly share with — can see it.
        </p>
      </aside>
      <main id="main" className="auth-form-col">
        <div className="auth-card">
          <Link href="/" className="brand-link" style={{ marginBottom: 20, display: 'inline-flex' }} aria-label="StashIt">
            <Logo size={36} />
          </Link>
          <h1>{title}</h1>
          {subtitle && (
            <p className="muted" style={{ marginBottom: 20 }}>
              {subtitle}
            </p>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}
