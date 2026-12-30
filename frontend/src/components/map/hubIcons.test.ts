import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildChokepointIconSvg,
  buildPortIconSvg,
  buildRouteArrowSvg,
  buildWarehouseIconSvg,
  portIconId,
  routeArrowIconId,
  warehouseIconId,
} from './hubIcons';

describe('hubIcons — ports, warehouses, chokepoints & directional route arrows', () => {
  it('maps port statuses and warehouse facility types to unique icon IDs', () => {
    const portIds = new Set([
      portIconId('normal'),
      portIconId('active'),
      portIconId('congested'),
    ]);
    expect(portIds.size).toBe(3);

    expect(warehouseIconId('DISTRIBUTION_CENTER')).toBe('nf-hub-warehouse-depot');
    expect(warehouseIconId('INLAND_CONTAINER_DEPOT')).toBe('nf-hub-warehouse-icd');
    expect(warehouseIconId('RAIL_TERMINAL')).toBe('nf-hub-warehouse-icd');
    expect(warehouseIconId(undefined)).toBe('nf-hub-warehouse-depot');
  });

  it('produces unique non-SDF route arrow IDs for every mode and disrupted state', () => {
    const ids = new Set([
      routeArrowIconId('SEA', false),
      routeArrowIconId('AIR', false),
      routeArrowIconId('ROAD', false),
      routeArrowIconId('RAIL', false),
      routeArrowIconId('SEA', true),
    ]);
    expect(ids.size).toBe(5);
    expect(routeArrowIconId('RAIL', true)).toBe('nf-route-arrow-DISRUPTED');
  });

  it('generates distinct valid SVG markup for Light & Night port, warehouse, chokepoint, and arrow icons', () => {
    const portLightActive = buildPortIconSvg('light', 'active');
    const portNightCongested = buildPortIconSvg('night', 'congested');
    expect(portLightActive).toContain('viewBox="0 0 48 48"');
    expect(portLightActive).toContain('#2E6B9E');
    expect(portNightCongested).toContain('#E54D62');
    expect(portLightActive).not.toEqual(portNightCongested);

    const whDepot = buildWarehouseIconSvg('light', 'depot');
    const whIcd = buildWarehouseIconSvg('night', 'icd');
    expect(whDepot).toContain('viewBox="0 0 48 48"');
    expect(whDepot).toContain('#5F509D');
    expect(whIcd).toContain('#E09A48');
    expect(whDepot).not.toEqual(whIcd);

    const chokeLight = buildChokepointIconSvg('light');
    const chokeNight = buildChokepointIconSvg('night');
    expect(chokeLight).toContain('#A7531B');
    expect(chokeNight).toContain('#D4A032');

    const arrow = buildRouteArrowSvg('#2E6B9E', 'rgba(255,253,248,0.94)');
    expect(arrow).toContain('viewBox="0 0 28 28"');
    expect(arrow).toContain('#2E6B9E');
  });

  it('wires warehouses, mode-distinct routes, right-sized icons, and guarded 2D/3D switching in GlobeMap', () => {
    const globeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/GlobeMap.tsx'),
      'utf-8'
    );
    // Warehouses must NOT be hidden by default active_ports_only
    expect(globeSrc).not.toContain('if (warehousesFc?.features && !activePortsOnly)');
    expect(globeSrc).toContain('if (warehousesFc?.features)');
    // Uses real warehouse locode helper instead of raw warehouse_id as label
    expect(globeSrc).toContain('shortWarehouseLabel(whName, whLocode)');
    // Mode-distinct route layers
    expect(globeSrc).toContain("routesSeaCorridor: 'nf-routes-sea-corridor'");
    expect(globeSrc).toContain("routesRemainingRoad: 'nf-routes-remaining-road-line'");
    expect(globeSrc).toContain("routesRemainingRail: 'nf-routes-remaining-rail-line'");
    expect(globeSrc).toContain("routesRailTies: 'nf-routes-rail-ties'");
    expect(globeSrc).toContain("routesArrows: 'nf-routes-arrows'");
    // Ports use symbol icons instead of plain circle dots and NEVER get dropped behind labels/arrows
    expect(globeSrc).toMatch(/id:\s*LYR\.portsDot[\s\S]{0,60}type:\s*'symbol'/);
    expect(globeSrc).toMatch(/id:\s*LYR\.portsDot[\s\S]{0,520}'icon-allow-overlap':\s*true/);
    // Guarded 2D/3D effect must not re-fire on styleVersion ticks
    expect(globeSrc).toContain('appliedProjectionRef.current === projection && appliedSkyThemeRef.current === theme');
    expect(globeSrc).toContain('map.setMaxPitch(0)');
    expect(globeSrc).toContain('onWebglFallbackChange?.(Boolean(webglError))');
    // FallbackWorldMap supports region presets and fit bounds via onFlyToRef
    expect(globeSrc).toContain('onFlyToRef={(fn) => {');
    expect(globeSrc).toContain('fallbackFlyToRef.current?.(reg.center[0], reg.center[1], reg.zoom)');
  });
});
