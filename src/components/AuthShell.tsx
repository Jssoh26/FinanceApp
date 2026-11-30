export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <main className="container narrow" style={{ paddingTop: 48 }}>
      <p className="muted small" style={{ margin: '0 0 8px', fontWeight: 700, letterSpacing: 0.4 }}>
        PERSONAL BUDGET · SGD
      </p>
      <div className="card">
        <h1>{title}</h1>
        {subtitle && <p className="muted" style={{ marginTop: 0 }}>{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
