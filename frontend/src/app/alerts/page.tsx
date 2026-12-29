'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/store/useAuthStore';
import ErrorBoundary from '@/components/ErrorBoundary';
import AlertFeed from '@/components/alerts/AlertFeed';
import RerouteOptions from '@/components/RerouteOptions';
import { ProvenanceChip } from '@/components/ProvenanceBadge';
import { AnimatedDialog } from '@/components/ui/animate';

function AlertsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isAuthenticated, isHydrated } = useAuthStore();

  const highlightShipmentId = searchParams.get('shipment');
  const [activeOptionsAlertId, setActiveOptionsAlertId] = useState<string | null>(null);
  const [opsVersion, setOpsVersion] = useState(0);

  useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isHydrated, isAuthenticated, router]);

  useEffect(() => {
    if (!activeOptionsAlertId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-escape-layer="shortcuts"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setActiveOptionsAlertId(null);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [activeOptionsAlertId]);

  const handleDecisionExecuted = useCallback(() => {
    setOpsVersion((v) => v + 1);
    setActiveOptionsAlertId(null);
  }, []);

  if (!isHydrated || !isAuthenticated) return null;

  return (
    <div
      className="fixed inset-0 overflow-hidden flex flex-col canvas-dot-grid"
      style={{ color: 'var(--ink-loud)' }}
    >
      <div className="sm:pl-[58px] pb-[56px] sm:pb-0 h-full flex flex-col relative overflow-hidden">
        {/* Top Editorial Status Bar */}
        <header
          className="h-12 border-b flex items-center justify-between px-4 sm:px-5 z-[1040] select-none flex-shrink-0"
          style={{
            backgroundColor: 'var(--surface-glass)',
            backdropFilter: 'blur(8px)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="font-display text-[15px] font-semibold tracking-[-0.025em]"
                style={{ color: 'var(--ink-loud)' }}
              >
                Disruption Queue
              </span>
              <span style={{ color: 'var(--border-strong)' }}>/</span>
              <span
                className="hidden sm:inline font-ui text-[12px] truncate"
                style={{ color: 'var(--ink-muted)' }}
              >
                Incident recovery &amp; 3-way decision log
              </span>
            </div>
            <ProvenanceChip provenance="REAL" size="xs" />
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <span
              className="px-2.5 py-0.5 rounded-full border font-ui text-[11px] font-medium"
              style={{
                color: 'var(--status-jade)',
                borderColor: 'var(--border)',
                backgroundColor: 'var(--surface-solid)',
              }}
            >
              Queue active
            </span>
          </div>
        </header>

        {/* Full-width disruption feed */}
        <main className="flex-1 overflow-y-auto">
          <AlertFeed
            onOpenInspector={(shipmentId) => router.push(`/shipments/${shipmentId}`)}
            onEvaluate={(alertId) => setActiveOptionsAlertId(alertId)}
            refreshKey={opsVersion}
            highlightShipmentId={highlightShipmentId}
            onClearHighlight={() => {
              if (searchParams.get('shipment')) {
                router.replace('/alerts');
              }
            }}
          />
        </main>

        {/* Embedded 3-Way Recovery Desk Modal */}
        <AnimatedDialog
          open={Boolean(activeOptionsAlertId)}
          onClose={() => setActiveOptionsAlertId(null)}
          maxWidthClassName="max-w-4xl xl:max-w-[980px]"
          ariaLabel="Reroute trade-off desk"
          zIndexClassName="z-[1100]"
        >
          <div data-escape-layer="reroute" className="p-4 sm:p-6 max-h-[88vh] overflow-y-auto">
            <RerouteOptions
              alertId={activeOptionsAlertId}
              onApproved={handleDecisionExecuted}
              onClose={() => setActiveOptionsAlertId(null)}
            />
          </div>
        </AnimatedDialog>
      </div>
    </div>
  );
}

export default function AlertsPage() {
  return (
    <ErrorBoundary name="Disruption Alerts Desk">
      <Suspense fallback={null}>
        <AlertsPageContent />
      </Suspense>
    </ErrorBoundary>
  );
}
