import Link from 'next/link';
import { supabaseConfig } from '@/lib/supabase/config';

export default function SetupPage() {
  const configured = supabaseConfig() !== null;
  return (
    <main className="container narrow">
      <div className="card stack">
        <h1>Connect Supabase</h1>
        {configured ? (
          <p className="alert ok">
            Supabase is configured. <Link href="/login">Go to sign in</Link>.
          </p>
        ) : (
          <>
            <p>This app stores your budget in your own Supabase project (Free plan is enough).</p>
            <ol>
              <li>Create a project at supabase.com.</li>
              <li>
                Run the SQL files in <code>supabase/migrations</code> in order (SQL Editor, or <code>supabase db push</code>).
              </li>
              <li>
                Copy <code>.env.example</code> to <code>.env.local</code> and set the project URL and <strong>publishable</strong> key.
              </li>
              <li>Restart <code>npm run dev</code>.</li>
            </ol>
            <p className="muted small">See README.md for the full checklist, including the auth email settings.</p>
          </>
        )}
      </div>
    </main>
  );
}
