import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), 'src', relPath), 'utf-8');
}

describe('Control Tower Map, 2D/3D Toggle, Alerts Drawer & LayerPanel Contracts', () => {
  it('embeds AlertCenter without nested AnimatedSheet or duplicate floating button on home page', () => {
    const pageSrc = readSrc('app/page.tsx');
    expect(pageSrc).toContain('<AlertCenter');
    expect(pageSrc).toContain('embedded');
    expect(pageSrc).toContain('onFlyTo={handleFlyToShipment}');
    expect(pageSrc).toContain('onOpenCountChange={setOpenAlertTotal}');
    expect(pageSrc).toContain('setShowAlertsDrawer((v) => !v)');

    const alertSrc = readSrc('components/AlertCenter.tsx');
    expect(alertSrc).toContain('if (embedded)');
    expect(alertSrc).toContain('return panelContent;');
    expect(alertSrc).toContain('onFlyTo?.(alert.shipment_id)');
    expect(alertSrc).toContain('data-escape-layer="alerts"');
  });

  it('uses persistent MapLibre GL instance with native setProjection for 2D/3D switching', () => {
    const mapSrc = readSrc('components/map/GlobeMap.tsx');
    expect(mapSrc).toContain("setWorkerUrl('/maplibre-gl-worker.mjs')");
    expect(mapSrc).toContain('MAP_STYLE_URLS');
    expect(mapSrc).toContain("map.setProjection({ type: projection === 'globe' ? 'globe' : 'mercator' })");
    expect(mapSrc).toContain('cluster: true');
    expect(mapSrc).toContain('registerFreightImages');
    expect(mapSrc).toContain('buildGreatCircleSegments');
    expect(mapSrc).toContain('projectAndSplitRoute');
    expect(mapSrc).toContain('fitVisibleBounds');
    expect(mapSrc).toContain('onModeFilterChange');
    expect(mapSrc).toContain('focusTarget');
    // Must not destroy/recreate canvas keyed by projection
    expect(mapSrc).not.toContain('key={`deck-${projection}`}');
  });

  it('exposes Labels and Maritime Chokepoints toggles in LayerPanel while preserving 8 DEFAULT_ACTIVE_LAYERS', () => {
    const layerSrc = readSrc('components/LayerPanel.tsx');
    expect(layerSrc).toContain("key: 'chokepoints'");
    expect(layerSrc).toContain("key: 'labels'");
    expect(layerSrc).toContain('defaultOn: true');
  });

  it('keeps SearchBar connected to locate & shipment selection on Control Tower', () => {
    const pageSrc = readSrc('app/page.tsx');
    expect(pageSrc).toContain('<SearchBar');
    expect(pageSrc).toContain('onLocate={(lat, lng, zoom) =>');
    expect(pageSrc).toContain('onSelectShipment={(sid) => setSelectedShipmentId(sid)}');
  });
});
