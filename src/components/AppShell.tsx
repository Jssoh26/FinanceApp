'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { afterSignOutPath, signOutTo, supabaseBrowser } from '@/lib/supabase/client';
import { Icon } from './Icon';
import { Logo, MascotPreference } from './brand';
import { Sheet } from './ui';
import { useFinance } from './FinanceProvider';
import { useNotifications } from './hooks';
import { BrowserNotifier } from './BrowserNotifier';

interface NavItem {
  href: string;
  label: string;
  icon: string;
}

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Overview',
    items: [
      { href: '/home', label: 'Home', icon: 'home' },
      { href: '/transactions', label: 'Transactions', icon: 'list-checks' },
      { href: '/analytics', label: 'Analytics', icon: 'bar-chart' },
      { href: '/calendar', label: 'Calendar', icon: 'calendar' },
    ],
  },
  {
    title: 'Plan',
    items: [
      { href: '/budget', label: 'Budget', icon: 'gauge' },
      { href: '/goals', label: 'Goals', icon: 'target' },
      { href: '/trips', label: 'Trips & occasions', icon: 'plane' },
      { href: '/recurring', label: 'Bills & subscriptions', icon: 'repeat' },
      { href: '/wealth', label: 'Net worth & debts', icon: 'landmark' },
    ],
  },
  {
    title: 'Add money data',
    items: [
      { href: '/import', label: 'Import statement', icon: 'upload' },
      { href: '/scan', label: 'Scan receipt', icon: 'camera' },
      { href: '/manual', label: 'Monthly totals', icon: 'pencil-line' },
    ],
  },
  {
    title: 'Together',
    items: [{ href: '/together', label: 'Partner & family', icon: 'heart-handshake' }],
  },
  {
    title: 'More',
    items: [
      { href: '/rewards', label: 'Rewards', icon: 'trophy' },
      { href: '/assistant', label: 'Ask Hazel', icon: 'message-circle' },
      { href: '/dashboard', label: 'Monthly report', icon: 'file-spreadsheet' },
      { href: '/notifications', label: 'Notifications', icon: 'bell' },
      { href: '/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const BOTTOM: NavItem[] = [
  { href: '/home', label: 'Home', icon: 'home' },
  { href: '/transactions', label: 'Transactions', icon: 'list-checks' },
  { href: '/goals', label: 'Goals', icon: 'target' },
  { href: '/profile', label: 'Profile', icon: 'user' },
];

const ADD_ACTIONS = [
  { href: '/transactions?add=1', title: 'Quick add', body: 'Type in one expense or income', icon: 'plus' },
  { href: '/scan', title: 'Scan a receipt', body: 'Photo → items, tax and total', icon: 'camera' },
  { href: '/import', title: 'Import a statement', body: 'PDF, scan, CSV or Excel', icon: 'upload' },
  { href: '/manual', title: 'Monthly totals', body: 'Enter category totals by hand', icon: 'pencil-line' },
  { href: '/goals?contribute=1', title: 'Add to a goal', body: 'Record money you set aside', icon: 'piggy-bank' },
  { href: '/together?expense=1', title: 'Shared expense', body: 'Split a bill with your partner', icon: 'users' },
];

function isActive(path: string, href: string) {
  const base = href.split('?')[0];
  return path === base || path.startsWith(`${base}/`);
}

/** Must match the tablet icon-rail breakpoint in globals.css. */
const RAIL_QUERY = '(min-width: 768px) and (max-width: 1023px)';

// Full page load afterwards: drops all in-memory financial data from this tab.
const signOut = () => signOutTo('/login');

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { data } = useFinance();
  const notes = useNotifications();
  const unread = notes.filter((n) => !n.read).length;
  const [collapsed, setCollapsed] = useState(false);
  // Tablets show an icon rail; railOpen expands it over the page until the next navigation.
  const [rail, setRail] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem('stashit-sidebar') === 'collapsed');
    } catch {
      /* ignore */
    }
    const { data: sub } = supabaseBrowser().auth.onAuthStateChange((event) => {
      // A page that signs out on purpose (signOutTo) navigates itself.
      if (event === 'SIGNED_OUT' && !afterSignOutPath()) window.location.assign('/login');
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const mq = window.matchMedia(RAIL_QUERY);
    const sync = () => setRail(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setAddOpen(false);
    setRailOpen(false);
  }, [path]);

  // The expanded rail sits over the page: Escape or a tap/click outside it closes it.
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!railOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setRailOpen(false);
    const onPointer = (e: PointerEvent) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target as Node)) setRailOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [railOpen]);

  // Labels are hidden in the desktop collapsed state and in the closed tablet rail.
  const narrow = rail ? !railOpen : collapsed;

  const toggleSidebar = () => {
    if (rail) return setRailOpen((o) => !o);
    setCollapsed((c) => {
      try {
        localStorage.setItem('stashit-sidebar', c ? 'open' : 'collapsed');
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const name = data.profile.display_name || data.profile.first_name || data.userEmail || 'You';

  return (
    <div className="app-shell">
      <BrowserNotifier enabled={!!data.profile.notification_prefs?.browser} notes={notes} />
      <aside ref={sidebarRef} className={`sidebar${collapsed ? ' collapsed' : ''}${railOpen ? ' rail-open' : ''}`} aria-label="Main navigation">
        <div className="brand-row">
          <Link href="/home" className="brand-link" aria-label="StashIt home" onClick={() => setRailOpen(false)}>
            <Logo size={34} />
          </Link>
          <button className="icon-btn collapse-btn" onClick={toggleSidebar} aria-label={narrow ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!narrow}>
            <Icon name={narrow ? 'panel-left-open' : 'panel-left-close'} size={18} />
          </button>
        </div>
        <button className="block" onClick={() => setAddOpen(true)} style={{ marginBottom: 12 }} aria-label="Add money data">
          <Icon name="plus" size={18} />
          <span className="label">Add</span>
        </button>
        <nav aria-label="Sections">
          {NAV_GROUPS.map((g) => (
            <div className="nav-group" key={g.title}>
              <div className="nav-group-title">{g.title}</div>
              {g.items.map((i) => (
                <Link key={i.href} href={i.href} className="nav-item" aria-current={isActive(path, i.href) ? 'page' : undefined} title={narrow ? i.label : undefined} onClick={() => setRailOpen(false)}>
                  <Icon name={i.icon} size={19} />
                  <span className="label">{i.label}</span>
                  {i.href === '/notifications' && unread > 0 && <span className="count">{unread > 9 ? '9+' : unread}</span>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Link href="/profile" className="nav-item" aria-current={isActive(path, '/profile') ? 'page' : undefined} title={narrow ? name : undefined} onClick={() => setRailOpen(false)}>
            <Icon name="user" size={19} />
            <span className="label truncate">{name}</span>
          </Link>
          <button className="nav-item ghost" style={{ justifyContent: narrow ? 'center' : 'flex-start', fontWeight: 600 }} onClick={signOut} title={narrow ? 'Sign out' : undefined}>
            <Icon name="log-out" size={19} />
            <span className="label">Sign out</span>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="mobile-topbar">
          <Link href="/home" className="brand-link" aria-label="StashIt home" onClick={() => setRailOpen(false)}>
            <Logo size={30} />
          </Link>
          <Link href="/assistant" className="icon-btn button ghost" aria-label="Ask Hazel">
            <Icon name="message-circle" size={20} />
          </Link>
          <Link href="/notifications" className="icon-btn button ghost" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} style={{ position: 'relative' }}>
            <Icon name="bell" size={20} />
            {unread > 0 && (
              <span aria-hidden="true" style={{ position: 'absolute', top: 9, right: 9, width: 9, height: 9, borderRadius: 99, background: 'var(--bad)', border: '2px solid var(--bg)' }} />
            )}
          </Link>
        </header>
        <main id="main" className="container" tabIndex={-1}>
          <MascotPreference enabled={data.profile.mascot_enabled}>{children}</MascotPreference>
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        {BOTTOM.slice(0, 2).map((i) => (
          <Link key={i.href} href={i.href} aria-current={isActive(path, i.href) ? 'page' : undefined}>
            <Icon name={i.icon} size={22} />
            {i.label}
          </Link>
        ))}
        <button className="add-btn" onClick={() => setAddOpen(true)} aria-label="Add" aria-haspopup="dialog">
          <span className="add-circle">
            <Icon name="plus" size={26} strokeWidth={2.5} />
          </span>
          Add
        </button>
        {BOTTOM.slice(2).map((i) => (
          <Link key={i.href} href={i.href} aria-current={isActive(path, i.href) ? 'page' : undefined}>
            <Icon name={i.icon} size={22} />
            {i.label}
          </Link>
        ))}
      </nav>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title="Add to StashIt">
        <div className="action-grid">
          {ADD_ACTIONS.map((a) => (
            <button
              key={a.href}
              className="action-tile"
              onClick={() => {
                setAddOpen(false);
                router.push(a.href);
              }}
            >
              <span className="stat-icon">
                <Icon name={a.icon} size={18} />
              </span>
              <span>{a.title}</span>
              <small>{a.body}</small>
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
