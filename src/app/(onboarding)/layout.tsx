import { FinanceProvider } from '@/components/FinanceProvider';
import { ToastProvider } from '@/components/ui';

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <FinanceProvider gate="onboarding">
        <main id="main">{children}</main>
      </FinanceProvider>
    </ToastProvider>
  );
}
