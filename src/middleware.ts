import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { PROTECTED_PREFIXES, supabaseConfig } from '@/lib/supabase/config';

const withCookies = (from: NextResponse, to: NextResponse) => {
  from.cookies.getAll().forEach((c) => to.cookies.set(c));
  return to;
};

/** Refreshes the Supabase session cookie and keeps signed-out users away from app pages. */
export async function middleware(request: NextRequest) {
  const cfg = supabaseConfig();
  const path = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));

  if (!cfg) {
    if (isProtected) return NextResponse.redirect(new URL('/setup', request.url));
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(cfg.url, cfg.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list: { name: string; value: string; options: CookieOptions }[]) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return withCookies(response, NextResponse.redirect(url));
  }
  // Unverified accounts never reach pages with financial information.
  if (isProtected && user && !user.email_confirmed_at) {
    return withCookies(response, NextResponse.redirect(new URL('/verify-email', request.url)));
  }
  if (user && (path === '/login' || path === '/signup')) {
    return withCookies(response, NextResponse.redirect(new URL(user.email_confirmed_at ? '/home' : '/verify-email', request.url)));
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|pdf.worker.min.mjs|ocr/|icons/|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|ico|wasm|gz|js)$).*)'],
};
