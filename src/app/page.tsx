import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const sb = await supabaseServer();
  if (!sb) redirect('/setup');
  const {
    data: { user },
  } = await sb.auth.getUser();
  redirect(user ? (user.email_confirmed_at ? '/home' : '/verify-email') : '/login');
}
