import { AppShell } from '@/components/AppShell';
import { FinanceProvider } from '@/components/FinanceProvider';
import { ToastProvider } from '@/components/ui';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <FinanceProvider>
        <AppShell>{children}</AppShell>
      </FinanceProvider>
    </ToastProvider>
  );
}
