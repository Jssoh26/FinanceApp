import { AppNav } from '@/components/AppNav';
import { FinanceProvider } from '@/components/FinanceProvider';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppNav />
      <FinanceProvider>
        <main className="container">{children}</main>
      </FinanceProvider>
    </>
  );
}
