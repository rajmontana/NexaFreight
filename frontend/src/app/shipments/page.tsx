'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/useAuthStore';
import ErrorBoundary from '@/components/ErrorBoundary';
import ShipmentManifestView from '@/components/ShipmentManifestView';
import ShipmentInspectorPanel from '@/components/ShipmentInspectorPanel';

function ShipmentsPageContent() {
  const router = useRouter();
  const { isAuthenticated, isHydrated, user } = useAuthStore();
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);

  useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isHydrated, isAuthenticated, router]);

  const handleCloseInspector = useCallback(() => {
    setSelectedShipmentId(null);
  }, []);

  if (!isHydrated || !isAuthenticated) return null;

  return (
    <div
      className="fixed inset-0 overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-loud)' }}
    >
      <div className="sm:pl-[58px] pb-[72px] sm:pb-0 h-full flex flex-col relative overflow-hidden">
        {/* Waybill Ledger (single clean header inside ShipmentManifestView; auto-compacts when peek drawer opens) */}
        <main className="flex-1 relative overflow-hidden">
          <ShipmentManifestView
            onSelectShipment={(id) => setSelectedShipmentId(id)}
            selectedShipmentId={selectedShipmentId}
            isCompacted={Boolean(selectedShipmentId)}
          />
        </main>

        {/* Right Peek Dossier Drawer */}
        <ShipmentInspectorPanel
          shipmentId={selectedShipmentId}
          onClose={handleCloseInspector}
          viewerRole={user?.role ?? 'VIEWER'}
        />
      </div>
    </div>
  );
}

export default function ShipmentsPage() {
  return (
    <ErrorBoundary name="Shipment Manifest Ledger">
      <ShipmentsPageContent />
    </ErrorBoundary>
  );
}
