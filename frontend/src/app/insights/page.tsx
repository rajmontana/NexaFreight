'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/useAuthStore';
import ErrorBoundary from '@/components/ErrorBoundary';
import InsightsCharts from '@/components/insights/InsightsCharts';
import { ProvenanceChip } from '@/components/ProvenanceBadge';

function InsightsPageContent() {
  const router = useRouter();
  const { isAuthenticated, isHydrated } = useAuthStore();

  useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isHydrated, isAuthenticated, router]);

  if (!isHydrated || !isAuthenticated) return null;

  return (
    <div
      className="fixed inset-0 overflow-hidden flex flex-col canvas-dot-grid"
      style={{ color: 'var(--ink-loud)' }}
    >
      <div className="sm:pl-[58px] pb-[76px] sm:pb-16 h-full flex flex-col relative overflow-hidden">
        <main className="flex-1 overflow-y-auto">
          {/* Editorial Page Header matching approved Hex × Stripe layout */}
          <header className="px-4 sm:px-6 lg:px-8 pt-5 pb-4 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <span
                className="font-ui text-[12px] font-medium"
                style={{ color: 'var(--ink-muted)' }}
              >
                Fleet analytics
              </span>
              <h1
                className="m-0 leading-[1.08]"
                style={{ color: 'var(--ink-loud)' }}
              >
                <span className="font-display text-[30px] sm:text-[34px] font-semibold tracking-tight">
                  Operational{' '}
                </span>
                <span className="font-serif-editorial text-[32px] sm:text-[36px] font-normal">
                  Insights
                </span>
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <ProvenanceChip provenance="REAL" size="xs" />
              <span
                className="px-2.5 py-1 rounded-full border font-ui text-[11px] font-medium"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--surface-glass)',
                  color: 'var(--ink-body)',
                }}
              >
                30-day window
              </span>
              <span
                className="px-2.5 py-1 rounded-full border font-ui text-[11px] font-medium"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--surface-glass)',
                  color: 'var(--ink-body)',
                }}
              >
                Reports synced
              </span>
            </div>
          </header>

          <InsightsCharts />
        </main>
      </div>
    </div>
  );
}

export default function InsightsPage() {
  return (
    <ErrorBoundary name="Operational Insights">
      <InsightsPageContent />
    </ErrorBoundary>
  );
}
