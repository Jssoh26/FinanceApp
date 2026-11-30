'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';

const LINKS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/budget', label: 'Budget' },
  { href: '/import', label: 'Import PDF' },
  { href: '/manual', label: 'Manual entry' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/data', label: 'Data' },
];

export function AppNav() {
  const path = usePathname();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      // Full page load: drops all in-memory financial data from this tab.
      if (event === 'SIGNED_OUT') window.location.assign('/login');
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    window.location.assign('/login');
  }

  return (
    <header className="topbar">
      <nav className="topbar-inner" aria-label="Main">
        <Link href="/dashboard" className="brand">
          Personal Budget
        </Link>
        <div className="nav-links">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path.startsWith(l.href) ? 'page' : undefined}>
              {l.label}
            </Link>
          ))}
        </div>
        <div className="nav-user">
          {email && <span className="email">{email}</span>}
          <button className="small secondary" onClick={signOut}>
            Sign out
          </button>
        </div>
      </nav>
    </header>
  );
}
