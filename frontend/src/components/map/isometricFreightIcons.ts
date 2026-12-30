import type { ThemeMode } from '@/types/panels';
import type { TransportModeKey } from './globeMath';

export type IconFacing = 'right' | 'left';
export type IconVariant = 'normal' | 'disrupted' | 'selected';

const COS30 = 0.8660254;
const SIN30 = 0.5;

export interface IsoProjector {
  pt: (x: number, y: number, z: number) => [number, number];
  poly: (pts: ReadonlyArray<[number, number, number]>) => string;
}

function makeIsoProjector(
  cx: number,
  cy: number,
  scale: number,
  facing: IconFacing = 'right'
): IsoProjector {
  const dir = facing === 'right' ? 1 : -1;
  const pt = (x: number, y: number, z: number): [number, number] => [
    Number((cx + dir * (x + y) * COS30 * scale).toFixed(2)),
    Number((cy + (x - y) * SIN30 * scale - z * scale).toFixed(2)),
  ];
  const poly = (pts: ReadonlyArray<[number, number, number]>): string =>
    pts
      .map(([x, y, z]) => {
        const [sx, sy] = pt(x, y, z);
        return `${sx},${sy}`;
      })
      .join(' ');
  return { pt, poly };
}

function svgPoly(points: string, fill: string, extra = ''): string {
  return `<polygon points="${points}" fill="${fill}"${extra ? ` ${extra}` : ''}/>`;
}

function isoBox(
  p: IsoProjector,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  colors: { top: string; front: string; side: string; stroke?: string }
): string {
  const strokeAttr = colors.stroke
    ? `stroke="${colors.stroke}" stroke-width="0.45" stroke-linejoin="round"`
    : '';
  // Side face (y = y0, facing viewer-left on right-facing sprites)
  const sideFace = p.poly([
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y0, z1],
    [x0, y0, z1],
  ]);
  // Front face (x = x1, facing viewer-right on right-facing sprites)
  const frontFace = p.poly([
    [x1, y0, z0],
    [x1, y1, z0],
    [x1, y1, z1],
    [x1, y0, z1],
  ]);
  // Top face (z = z1)
  const topFace = p.poly([
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ]);
  return [
    svgPoly(sideFace, colors.side, strokeAttr),
    svgPoly(frontFace, colors.front, strokeAttr),
    svgPoly(topFace, colors.top, strokeAttr),
  ].join('');
}

function isoWheel(
  p: IsoProjector,
  wx: number,
  wy: number,
  wz: number,
  rx: number,
  rz: number,
  depth = 0.48
): string {
  // Draw an isometric elliptical wheel sitting on plane y = wy
  const segs = 12;
  const outerPts: string[] = [];
  const backPts: string[] = [];
  const rimPts: string[] = [];
  const hubPts: string[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const [ox, oy] = p.pt(wx + ca * rx, wy, wz + sa * rz);
    const [bx, by] = p.pt(wx + ca * rx, wy + depth, wz + sa * rz);
    const [mx, my] = p.pt(wx + ca * rx * 0.56, wy - 0.02, wz + sa * rz * 0.56);
    const [hx, hy] = p.pt(wx + ca * rx * 0.28, wy - 0.04, wz + sa * rz * 0.28);
    outerPts.push(`${ox},${oy}`);
    backPts.push(`${bx},${by}`);
    rimPts.push(`${mx},${my}`);
    hubPts.push(`${hx},${hy}`);
  }
  return [
    svgPoly(backPts.join(' '), '#1B222C'),
    svgPoly(outerPts.join(' '), '#293340'),
    svgPoly(rimPts.join(' '), '#D8E0E8'),
    svgPoly(hubPts.join(' '), '#5A6B7F'),
  ].join('');
}

export const ISO_FORWARD_TILT_DEG = 30;

/**
 * Determines crisp East/West isometric facing from a geographic bearing (0..360°).
 * Keeps vehicles permanently upright on the map without flipping roofs upside-down.
 */
export function facingForHeading(headingDeg: number | null | undefined): IconFacing {
  if (headingDeg == null || !Number.isFinite(headingDeg)) return 'right';
  const norm = ((headingDeg % 360) + 360) % 360;
  return norm >= 180 ? 'left' : 'right';
}

/**
 * Computes upright facing + clockwise rotation so a 30° isometric freight sprite
 * aligns straight along its corridor bearing without flipping upside-down.
 *
 * - `rotateDeg`: MapLibre `icon-rotate` (pre-mirrored canvas image, CW degrees).
 * - `svgInnerRotateDeg`: SVG rotation nested inside `scale(facing === 'left' ? -1 : 1, 1)`.
 */
export function orientationForHeading(headingDeg: number | null | undefined): {
  facing: IconFacing;
  rotateDeg: number;
  svgInnerRotateDeg: number;
} {
  if (headingDeg == null || !Number.isFinite(headingDeg)) {
    return { facing: 'right', rotateDeg: 0, svgInnerRotateDeg: 0 };
  }
  const norm = ((headingDeg % 360) + 360) % 360;
  const facing: IconFacing = norm >= 180 ? 'left' : 'right';
  const rad = (norm * Math.PI) / 180;
  const vx = Math.sin(rad);
  const vy = -Math.cos(rad);
  const screenDeg = (Math.atan2(vy, Math.abs(vx)) * 180) / Math.PI;
  const svgInnerRotateDeg =
    Math.max(-55, Math.min(55, Math.round(screenDeg - ISO_FORWARD_TILT_DEG))) || 0;
  return {
    facing,
    rotateDeg: (facing === 'right' ? svgInnerRotateDeg : -svgInnerRotateDeg) || 0,
    svgInnerRotateDeg,
  };
}

export function isometricIconId(
  mode: TransportModeKey,
  facing: IconFacing,
  variant: IconVariant
): string {
  return `nf-iso-${mode}-${facing}-${variant}`;
}

export const MODE_ACCENT_HEX: Record<TransportModeKey, { light: string; night: string }> = {
  ROAD: { light: '#D89012', night: '#F4B41A' },
  SEA: { light: '#24457E', night: '#509CFF' },
  AIR: { light: '#5F509D', night: '#8B7FD4' },
  RAIL: { light: '#C85E1E', night: '#F08A3C' },
};

function renderRoadTruckBody(facing: IconFacing): string {
  const p = makeIsoProjector(31.5, 41.5, 4.9, facing);
  const parts: string[] = [];

  // Far-side wheel peek under chassis
  parts.push(isoWheel(p, -2.1, 1.55, 0.92, 0.88, 0.88, 0.42));
  parts.push(isoWheel(p, 2.05, 1.55, 0.92, 0.88, 0.88, 0.42));

  // Soft ground contact shadow directly beneath truck
  const shadow = p.poly([
    [-4.35, -2.2, 0],
    [3.85, -2.2, 0],
    [3.85, 2.2, 0],
    [-4.35, 2.2, 0],
  ]);
  parts.unshift(svgPoly(shadow, 'rgba(18, 25, 38, 0.16)'));

  // Lower dark slate chassis rail & bumper skirt (subtle rim for Night legibility)
  parts.push(
    isoBox(p, -4.15, 3.65, -1.85, 1.85, 0.72, 1.48, {
      top: '#46566A',
      front: '#2A3544',
      side: '#354355',
      stroke: 'rgba(130, 155, 185, 0.35)',
    })
  );

  // Rear cargo box (signature crisp light slate-blue / off-white from reference truck)
  parts.push(
    isoBox(p, -4.15, 0.88, -1.98, 1.98, 1.45, 5.05, {
      top: '#F1F4F7',
      front: '#C4D2DC',
      side: '#8BAAC0',
      stroke: 'rgba(42, 56, 72, 0.18)',
    })
  );
  // Subtle vertical rib line on cargo box side
  const [rb0x, rb0y] = p.pt(-1.65, -1.99, 1.58);
  const [rb1x, rb1y] = p.pt(-1.65, -1.99, 4.92);
  parts.push(
    `<line x1="${rb0x}" y1="${rb0y}" x2="${rb1x}" y2="${rb1y}" stroke="rgba(255,255,255,0.42)" stroke-width="0.6"/>`
  );

  // Warm sunlit amber-yellow cab (direct homage to reference truck)
  parts.push(
    isoBox(p, 1.05, 3.62, -1.86, 1.86, 1.45, 3.92, {
      top: '#FFD74A',
      front: '#F4B41A',
      side: '#D68E10',
      stroke: 'rgba(140, 82, 6, 0.16)',
    })
  );
  // Subtle roof fairing cap
  parts.push(
    isoBox(p, 1.18, 3.12, -1.64, 1.64, 3.9, 4.22, {
      top: '#FFE275',
      front: '#F7BE2C',
      side: '#DC9514',
    })
  );

  // Cab side window (deep maritime navy with light highlight)
  const sideWin = p.poly([
    [1.45, -1.88, 2.55],
    [3.18, -1.88, 2.55],
    [3.18, -1.88, 3.58],
    [1.45, -1.88, 3.58],
  ]);
  parts.push(svgPoly(sideWin, '#2B4974', 'stroke="#1E3352" stroke-width="0.35" stroke-linejoin="round"'));
  const sideGlint = p.poly([
    [1.75, -1.9, 2.75],
    [2.32, -1.9, 2.75],
    [2.58, -1.9, 3.45],
    [2.0, -1.9, 3.45],
  ]);
  parts.push(svgPoly(sideGlint, 'rgba(145, 195, 240, 0.34)'));

  // Front windshield
  const frontWin = p.poly([
    [3.64, -1.48, 2.55],
    [3.64, 1.48, 2.55],
    [3.64, 1.48, 3.6],
    [3.64, -1.48, 3.6],
  ]);
  parts.push(svgPoly(frontWin, '#2B4974', 'stroke="#1E3352" stroke-width="0.35" stroke-linejoin="round"'));
  const frontGlint = p.poly([
    [3.66, -1.1, 2.7],
    [3.66, -0.15, 2.7],
    [3.66, 0.35, 3.48],
    [3.66, -0.62, 3.48],
  ]);
  parts.push(svgPoly(frontGlint, 'rgba(155, 205, 248, 0.36)'));

  // Front grille + crisp white headlights
  const grille = p.poly([
    [3.65, -0.82, 1.56],
    [3.65, 0.82, 1.56],
    [3.65, 0.82, 2.15],
    [3.65, -0.82, 2.15],
  ]);
  parts.push(svgPoly(grille, '#26303B'));
  const hlLeft = p.poly([
    [3.66, -1.62, 1.62],
    [3.66, -1.04, 1.62],
    [3.66, -1.04, 2.16],
    [3.66, -1.62, 2.16],
  ]);
  const hlRight = p.poly([
    [3.66, 1.04, 1.62],
    [3.66, 1.62, 1.62],
    [3.66, 1.62, 2.16],
    [3.66, 1.04, 2.16],
  ]);
  parts.push(svgPoly(hlLeft, '#FFFFFF'));
  parts.push(svgPoly(hlRight, '#F4F8FC'));

  // Front protruding bumper lip
  parts.push(
    isoBox(p, 3.5, 3.92, -1.94, 1.94, 0.82, 1.24, {
      top: '#4A5A6E',
      front: '#26313F',
      side: '#334153',
      stroke: 'rgba(130, 155, 185, 0.32)',
    })
  );

  // Crisp near-side isometric wheels
  parts.push(isoWheel(p, -2.18, -2.02, 0.92, 0.92, 0.92, 0.45));
  parts.push(isoWheel(p, 2.08, -2.02, 0.92, 0.92, 0.92, 0.45));

  return parts.join('');
}

function renderSeaShipBody(facing: IconFacing): string {
  const p = makeIsoProjector(31.5, 42.5, 4.0, facing);
  const parts: string[] = [];

  // Anti-fouling terracotta waterline hull (pointed bow at +x)
  const lowerSide = p.poly([
    [-5.15, -1.9, 0.0],
    [3.05, -1.9, 0.0],
    [5.15, 0.0, 0.0],
    [5.35, 0.0, 0.76],
    [3.15, -2.05, 0.76],
    [-5.2, -2.05, 0.76],
  ]);
  const lowerBow = p.poly([
    [5.15, 0.0, 0.0],
    [3.05, 1.9, 0.0],
    [3.15, 2.05, 0.76],
    [5.35, 0.0, 0.76],
  ]);
  parts.push(svgPoly(lowerSide, '#B84842', 'stroke="rgba(255,210,205,0.22)" stroke-width="0.35"'));
  parts.push(svgPoly(lowerBow, '#D25A52'));

  // Main maritime slate-blue hull (lifted slightly so it never disappears on Night ocean)
  const upperSide = p.poly([
    [-5.2, -2.05, 0.76],
    [3.15, -2.05, 0.76],
    [5.35, 0.0, 0.76],
    [5.6, 0.0, 2.08],
    [3.25, -2.18, 2.02],
    [-5.25, -2.18, 2.02],
  ]);
  const upperBow = p.poly([
    [5.35, 0.0, 0.76],
    [3.15, 2.05, 0.76],
    [3.25, 2.18, 2.02],
    [5.6, 0.0, 2.08],
  ]);
  const deck = p.poly([
    [-5.25, -2.18, 2.02],
    [3.25, -2.18, 2.02],
    [5.6, 0.0, 2.08],
    [3.25, 2.18, 2.02],
    [-5.25, 2.18, 2.02],
  ]);
  parts.push(svgPoly(upperSide, '#274E90', 'stroke="rgba(165,205,255,0.28)" stroke-width="0.4"'));
  parts.push(svgPoly(upperBow, '#3566B2'));
  parts.push(svgPoly(deck, '#5A85C4', 'stroke="rgba(220,238,255,0.48)" stroke-width="0.48"'));

  // Clean symmetric white waterline wake tick behind hull edge
  const [w0x, w0y] = p.pt(-4.8, -2.15, 0.05);
  const [w1x, w1y] = p.pt(3.15, -2.15, 0.05);
  const [w2x, w2y] = p.pt(5.55, 0.0, 0.05);
  parts.push(
    `<polyline points="${w0x},${w0y} ${w1x},${w1y} ${w2x},${w2y}" fill="none" stroke="rgba(200,232,255,0.58)" stroke-width="0.85" stroke-linecap="round" stroke-linejoin="round"/>`
  );

  // Stacked colorful ISO containers on deck (back row first for painter order!)
  const containerCols = [
    { x0: -2.55, x1: -0.25, y0: 0.1, y1: 1.78, z0: 2.0, z1: 3.1, c: { top: '#7EC4B8', front: '#2A9D8F', side: '#1F7A6F' } },
    { x0: -2.55, x1: -0.25, y0: -1.78, y1: -0.08, z0: 2.0, z1: 3.1, c: { top: '#F59A8E', front: '#D95F54', side: '#B8473D' } },
    { x0: -2.55, x1: -0.25, y0: 0.1, y1: 1.78, z0: 3.12, z1: 4.18, c: { top: '#FFE17A', front: '#F4B41A', side: '#D28E10' } },
    { x0: 0.05, x1: 2.55, y0: 0.1, y1: 1.78, z0: 2.0, z1: 3.1, c: { top: '#9CC1DC', front: '#5D8AA8', side: '#446D8A' } },
    { x0: 0.05, x1: 2.55, y0: -1.78, y1: -0.08, z0: 2.0, z1: 3.1, c: { top: '#FFE17A', front: '#F4B41A', side: '#D28E10' } },
    { x0: 0.05, x1: 2.55, y0: -1.78, y1: -0.08, z0: 3.12, z1: 4.18, c: { top: '#7EC4B8', front: '#2A9D8F', side: '#1F7A6F' } },
  ];
  for (const box of containerCols) {
    parts.push(isoBox(p, box.x0, box.x1, box.y0, box.y1, box.z0, box.z1, box.c));
  }

  // Aft white bridge superstructure tower
  parts.push(
    isoBox(p, -4.95, -2.95, -1.72, 1.72, 2.0, 4.45, {
      top: '#F4F7FA',
      front: '#D2DCE4',
      side: '#B3C3D1',
      stroke: 'rgba(28, 54, 102, 0.18)',
    })
  );
  // Bridge wing deck
  parts.push(
    isoBox(p, -4.55, -2.75, -1.95, 1.95, 4.45, 5.45, {
      top: '#FFFFFF',
      front: '#DCE5EC',
      side: '#BCCAD6',
    })
  );
  // Bridge windows
  const bridgeWin = p.poly([
    [-2.73, -1.62, 4.78],
    [-2.73, 1.62, 4.78],
    [-2.73, 1.62, 5.2],
    [-2.73, -1.62, 5.2],
  ]);
  parts.push(svgPoly(bridgeWin, '#2B4974'));
  // Funnel stack (warm coral-amber maritime funnel)
  parts.push(
    isoBox(p, -4.72, -3.72, -0.58, 0.58, 5.45, 6.45, {
      top: '#243040',
      front: '#E06D3B',
      side: '#BE5328',
    })
  );

  return parts.join('');
}

function renderAirPlaneBody(facing: IconFacing): string {
  const p = makeIsoProjector(31.5, 36.0, 4.15, facing);
  const parts: string[] = [];

  // Far swept wing (with crisp contour so plane never fades on Light maps)
  const farWing = p.poly([
    [1.15, 0.85, 0.15],
    [-1.65, 5.95, 0.52],
    [-2.75, 5.85, 0.45],
    [-1.25, 0.85, 0.0],
  ]);
  parts.push(svgPoly(farWing, '#C8D6E4', 'stroke="rgba(67,54,122,0.42)" stroke-width="0.5" stroke-linejoin="round"'));
  const farWinglet = p.poly([
    [-1.65, 5.95, 0.52],
    [-2.12, 6.1, 1.42],
    [-2.75, 5.85, 0.45],
  ]);
  parts.push(svgPoly(farWinglet, '#5F509D'));

  // Far horizontal tailplane
  const farTail = p.poly([
    [-3.15, 0.55, 0.3],
    [-4.75, 2.65, 0.45],
    [-5.4, 2.55, 0.38],
    [-4.55, 0.5, 0.18],
  ]);
  parts.push(svgPoly(farTail, '#BACAD9', 'stroke="rgba(67,54,122,0.38)" stroke-width="0.4"'));

  // Compact far engine nacelle (tapered capsule, matches near engine)
  const [fe0x, fe0y] = p.pt(0.75, 2.55, -0.32);
  const [fe1x, fe1y] = p.pt(-0.65, 2.55, -0.32);
  parts.push(
    `<line x1="${fe1x}" y1="${fe1y}" x2="${fe0x}" y2="${fe0y}" stroke="#4B3E82" stroke-width="3.2" stroke-linecap="round"/>` +
      `<circle cx="${fe0x}" cy="${fe0y}" r="1.45" fill="#232B38" stroke="#D8E0E8" stroke-width="0.45"/>`
  );

  // Fuselage main body (crisp pearl-white top, cool slate shadow, subtle contour for Light maps)
  parts.push(
    isoBox(p, -4.55, 3.35, -0.92, 0.92, -0.52, 1.28, {
      top: '#F5F8FB',
      front: '#D7E2EC',
      side: '#8BA2B9',
      stroke: 'rgba(58, 49, 102, 0.36)',
    })
  );
  // Violet + Amber cargo cheatline stripe along side
  const stripe = p.poly([
    [-4.4, -0.94, 0.16],
    [3.3, -0.94, 0.16],
    [3.3, -0.94, 0.54],
    [-4.4, -0.94, 0.54],
  ]);
  parts.push(svgPoly(stripe, '#5F509D'));
  const goldStripe = p.poly([
    [-4.4, -0.95, 0.55],
    [3.3, -0.95, 0.55],
    [3.3, -0.95, 0.72],
    [-4.4, -0.95, 0.72],
  ]);
  parts.push(svgPoly(goldStripe, '#F4B41A'));

  // Rounded smooth aerodynamic nose cone at +x
  const [n0x, n0y] = p.pt(3.35, -0.92, 1.28);
  const [nTipX, nTipY] = p.pt(5.2, 0.0, 0.25);
  const [nBotX, nBotY] = p.pt(3.35, -0.92, -0.52);
  const [nTopBackX, nTopBackY] = p.pt(3.35, 0.92, 1.28);
  const [nCtrlX, nCtrlY] = p.pt(4.65, 0.0, 1.12);
  parts.push(
    `<path d="M ${nBotX},${nBotY} Q ${nCtrlX},${(nTipY + nBotY) * 0.5 + 1.2} ${nTipX},${nTipY} Q ${nCtrlX},${nCtrlY} ${n0x},${n0y} Z" fill="#8BA2B9" stroke="rgba(58,49,102,0.34)" stroke-width="0.45"/>` +
      `<path d="M ${n0x},${n0y} Q ${nCtrlX},${nCtrlY} ${nTipX},${nTipY} L ${nTopBackX},${nTopBackY} Z" fill="#F4F7FB" stroke="rgba(58,49,102,0.28)" stroke-width="0.4"/>`
  );

  // Cockpit windshield (crisp wraparound)
  const cockpit = p.poly([
    [3.52, -0.76, 0.72],
    [4.42, -0.22, 0.5],
    [4.42, 0.36, 0.62],
    [3.52, 0.52, 0.98],
  ]);
  parts.push(svgPoly(cockpit, '#27426A'));

  // Tall swept vertical tail fin in NexaFreight Violet + Amber cap
  const tailFin = p.poly([
    [-2.75, -0.18, 1.25],
    [-4.9, -0.18, 1.2],
    [-5.65, -0.18, 3.95],
    [-4.45, -0.18, 3.95],
  ]);
  parts.push(svgPoly(tailFin, '#5F509D', 'stroke="#3C2F72" stroke-width="0.45" stroke-linejoin="round"'));
  const tailTip = p.poly([
    [-4.32, -0.2, 3.45],
    [-5.52, -0.2, 3.45],
    [-5.65, -0.2, 3.95],
    [-4.45, -0.2, 3.95],
  ]);
  parts.push(svgPoly(tailTip, '#F4B41A'));

  // Near horizontal tailplane
  const nearTail = p.poly([
    [-3.25, -0.62, 0.32],
    [-4.85, -2.75, 0.48],
    [-5.5, -2.62, 0.38],
    [-4.55, -0.62, 0.22],
  ]);
  parts.push(svgPoly(nearTail, '#DCE5ED', 'stroke="rgba(67,54,122,0.42)" stroke-width="0.42"'));

  // Near swept wing (crisp contour for Light mode legibility)
  const nearWing = p.poly([
    [1.15, -0.82, 0.08],
    [-1.8, -5.95, 0.48],
    [-2.9, -5.8, 0.38],
    [-1.25, -0.82, -0.04],
  ]);
  parts.push(svgPoly(nearWing, '#E2EBF2', 'stroke="rgba(67,54,122,0.45)" stroke-width="0.5" stroke-linejoin="round"'));
  const nearWinglet = p.poly([
    [-1.8, -5.95, 0.48],
    [-2.28, -6.12, 1.42],
    [-2.9, -5.8, 0.38],
  ]);
  parts.push(svgPoly(nearWinglet, '#4A3C84'));

  // Compact tapered near cylindrical engine nacelle under wing
  const [ne0x, ne0y] = p.pt(0.75, -2.65, -0.35);
  const [ne1x, ne1y] = p.pt(-0.68, -2.65, -0.35);
  parts.push(
    `<line x1="${ne1x}" y1="${ne1y}" x2="${ne0x}" y2="${ne0y}" stroke="#5F509D" stroke-width="3.6" stroke-linecap="round"/>` +
      `<circle cx="${ne0x}" cy="${ne0y}" r="1.65" fill="#232B38" stroke="#E2EBF2" stroke-width="0.5"/>`
  );

  return parts.join('');
}

function renderRailTrainBody(facing: IconFacing): string {
  const p = makeIsoProjector(31.5, 42.5, 4.25, facing);
  const parts: string[] = [];

  // Subtle trimmed twin steel rails (mid-slate so readable on Light & Night without crowding ring)
  const [r1a, r1b] = p.pt(-5.6, -1.35, 0);
  const [r1c, r1d] = p.pt(4.95, -1.35, 0);
  const [r2a, r2b] = p.pt(-5.6, 1.35, 0);
  const [r2c, r2d] = p.pt(4.95, 1.35, 0);
  parts.push(
    `<line x1="${r1a}" y1="${r1b}" x2="${r1c}" y2="${r1d}" stroke="#7B8EA5" stroke-width="1.0" stroke-linecap="round"/>` +
      `<line x1="${r2a}" y1="${r2b}" x2="${r2c}" y2="${r2d}" stroke="#7B8EA5" stroke-width="1.0" stroke-linecap="round"/>`
  );

  // Rear freight flatcar
  parts.push(
    isoBox(p, -5.5, -1.15, -1.65, 1.65, 0.72, 1.25, {
      top: '#3B4654',
      front: '#222A35',
      side: '#2B3543',
    })
  );
  // Intermodal container on flatcar (crisp slate-blue with bright top)
  parts.push(
    isoBox(p, -5.3, -1.35, -1.52, 1.52, 1.25, 3.62, {
      top: '#C7DAE8',
      front: '#5D8AA8',
      side: '#456D89',
      stroke: 'rgba(30, 44, 62, 0.2)',
    })
  );
  // Subtle container door vertical rib
  const [ct0x, ct0y] = p.pt(-3.35, -1.54, 1.4);
  const [ct1x, ct1y] = p.pt(-3.35, -1.54, 3.45);
  parts.push(
    `<line x1="${ct0x}" y1="${ct0y}" x2="${ct1x}" y2="${ct1y}" stroke="rgba(255,255,255,0.4)" stroke-width="0.6"/>`
  );

  // Heavy knuckle coupler bar
  parts.push(
    isoBox(p, -1.15, -0.45, -0.35, 0.35, 0.85, 1.25, {
      top: '#4A5768',
      front: '#202731',
      side: '#2E3947',
    })
  );

  // Lead diesel-electric locomotive undercarriage
  parts.push(
    isoBox(p, -0.48, 4.65, -1.68, 1.68, 0.72, 1.38, {
      top: '#3B4654',
      front: '#1E252F',
      side: '#27313E',
    })
  );
  // Locomotive main body (warm burnt ochre + sunlit roof)
  parts.push(
    isoBox(p, -0.48, 4.55, -1.65, 1.65, 1.38, 4.18, {
      top: '#F4994E',
      front: '#D86924',
      side: '#B85018',
      stroke: 'rgba(110, 40, 6, 0.2)',
    })
  );
  // Safety-yellow stripe along side & front nose chevron
  const sideStripe = p.poly([
    [-0.48, -1.67, 1.42],
    [4.55, -1.67, 1.42],
    [4.55, -1.67, 1.92],
    [-0.48, -1.67, 1.92],
  ]);
  const noseStripe = p.poly([
    [4.57, -1.65, 1.42],
    [4.57, 1.65, 1.42],
    [4.57, 1.65, 2.08],
    [4.57, -1.65, 2.08],
  ]);
  parts.push(svgPoly(sideStripe, '#FFD447'));
  parts.push(svgPoly(noseStripe, '#FFD447'));

  // Locomotive roof cowling / exhaust hatch (lighter slate so crisp on Night)
  parts.push(
    isoBox(p, 0.25, 3.65, -1.2, 1.2, 4.18, 4.55, {
      top: '#5B6E86',
      front: '#324154',
      side: '#435368',
      stroke: 'rgba(200,220,240,0.28)',
    })
  );

  // Side cab window + wraparound front windshield
  const sideWin = p.poly([
    [2.6, -1.67, 2.68],
    [4.12, -1.67, 2.68],
    [4.12, -1.67, 3.68],
    [2.6, -1.67, 3.68],
  ]);
  parts.push(svgPoly(sideWin, '#2B4974', 'stroke="#1D3352" stroke-width="0.35"'));

  const frontWin = p.poly([
    [4.57, -1.3, 2.7],
    [4.57, 1.3, 2.7],
    [4.57, 1.3, 3.72],
    [4.57, -1.3, 3.72],
  ]);
  parts.push(svgPoly(frontWin, '#2B4974', 'stroke="#1D3352" stroke-width="0.35"'));
  const frontGlint = p.poly([
    [4.59, -0.95, 2.86],
    [4.59, -0.05, 2.86],
    [4.59, 0.35, 3.58],
    [4.59, -0.55, 3.58],
  ]);
  parts.push(svgPoly(frontGlint, 'rgba(155, 205, 248, 0.36)'));

  // Twin bright headlights
  const hl1 = p.poly([
    [4.58, -1.15, 2.18],
    [4.58, -0.68, 2.18],
    [4.58, -0.68, 2.52],
    [4.58, -1.15, 2.52],
  ]);
  const hl2 = p.poly([
    [4.58, 0.68, 2.18],
    [4.58, 1.15, 2.18],
    [4.58, 1.15, 2.52],
    [4.58, 0.68, 2.52],
  ]);
  parts.push(svgPoly(hl1, '#FFFFFF'));
  parts.push(svgPoly(hl2, '#FFFFFF'));

  // Beefed-up bogie wheels (flatcar + locomotive) matching truck visual weight
  for (const wx of [-4.45, -2.15, 0.65, 3.45]) {
    parts.push(isoWheel(p, wx, -1.76, 0.72, 0.72, 0.72, 0.42));
  }

  return parts.join('');
}

function renderVehicleBody(mode: TransportModeKey, facing: IconFacing): string {
  switch (mode) {
    case 'ROAD':
      return renderRoadTruckBody(facing);
    case 'SEA':
      return renderSeaShipBody(facing);
    case 'AIR':
      return renderAirPlaneBody(facing);
    case 'RAIL':
      return renderRailTrainBody(facing);
  }
}

/**
 * Generates a crisp standalone 64×64 transparent SVG of an isometric 3D freight vehicle
 * (suitable for the Legend, UI cards, and static public/icons/freight/*.svg files).
 */
export function buildIsometricFreightSvg(
  mode: TransportModeKey,
  facing: IconFacing = 'right'
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${renderVehicleBody(mode, facing)}</svg>`;
}

/**
 * Generates a full map-marker 64×64 SVG with subtle status pedestal/halo so vehicles
 * stay super legible over Light Liberty streets/rivers and Night Dark tiles alike.
 */
export function buildIsometricMapMarkerSvg(
  mode: TransportModeKey,
  theme: ThemeMode,
  facing: IconFacing,
  variant: IconVariant
): string {
  const isNight = theme === 'night';
  const modeColor = MODE_ACCENT_HEX[mode][theme];
  const crimson = isNight ? '#E54D62' : '#B63245';

  let base = '';
  if (variant === 'selected') {
    base =
      `<circle cx="32" cy="33" r="27.5" fill="${modeColor}" fill-opacity="${isNight ? 0.28 : 0.16}" stroke="${isNight ? '#FFFFFF' : '#1C1B18'}" stroke-width="2.6"/>` +
      `<circle cx="32" cy="33" r="23" fill="${isNight ? 'rgba(13,22,42,0.88)' : 'rgba(255,255,255,0.94)'}" stroke="${modeColor}" stroke-width="1.8"/>`;
  } else if (variant === 'disrupted') {
    base =
      `<circle cx="32" cy="33" r="27" fill="${crimson}" fill-opacity="${isNight ? 0.30 : 0.18}" stroke="${crimson}" stroke-width="2.4"/>` +
      `<circle cx="32" cy="33" r="22.5" fill="${isNight ? 'rgba(36,14,22,0.90)' : 'rgba(255,248,248,0.95)'}" stroke="${crimson}" stroke-width="1.4" stroke-opacity="0.78"/>`;
  } else {
    base =
      `<ellipse cx="32" cy="48.5" rx="19" ry="6.2" fill="${isNight ? 'rgba(4,9,20,0.52)' : 'rgba(28,27,24,0.16)'}"/>` +
      `<circle cx="32" cy="33" r="22.5" fill="${isNight ? 'rgba(12,20,38,0.78)' : 'rgba(255,253,248,0.92)'}" stroke="${isNight ? modeColor : 'rgba(42,56,72,0.26)'}" stroke-width="${isNight ? 1.8 : 1.3}"/>`;
  }

  // Subtle crisp alert pip badge in top-right corner when disrupted
  const pip =
    variant === 'disrupted'
      ? `<circle cx="51" cy="13" r="8" fill="${crimson}" stroke="#FFFFFF" stroke-width="2.1"/>` +
        `<rect x="49.8" y="8.4" width="2.4" height="5.4" rx="1.2" fill="#FFFFFF"/>` +
        `<circle cx="51" cy="16.4" r="1.3" fill="#FFFFFF"/>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${base}<g transform="translate(32,32.5) scale(0.76) translate(-32,-32)">${renderVehicleBody(mode, facing)}</g>${pip}</svg>`;
}

export interface DecodedFreightSprite {
  id: string;
  image: HTMLImageElement;
}

const spriteCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadSvgImage(svg: string, size = 128): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  const key = `${size}:${svg}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;

  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image(size, size);
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  spriteCache.set(key, p);
  return p;
}

/**
 * Decodes and returns all 24 high-DPI (128×128, pixelRatio: 2) isometric sprites
 * (4 modes × 2 East/West facings × 3 status variants) ready for MapLibre addImage.
 */
export async function loadAllIsometricMapSprites(
  theme: ThemeMode
): Promise<DecodedFreightSprite[]> {
  const modes: TransportModeKey[] = ['SEA', 'AIR', 'ROAD', 'RAIL'];
  const facings: IconFacing[] = ['right', 'left'];
  const variants: IconVariant[] = ['normal', 'disrupted', 'selected'];

  const tasks: Array<Promise<DecodedFreightSprite | null>> = [];
  for (const mode of modes) {
    for (const facing of facings) {
      for (const variant of variants) {
        const id = isometricIconId(mode, facing, variant);
        const svg = buildIsometricMapMarkerSvg(mode, theme, facing, variant);
        tasks.push(loadSvgImage(svg, 128).then((image) => (image ? { id, image } : null)));
      }
    }
  }
  const results = await Promise.all(tasks);
  return results.filter((x): x is DecodedFreightSprite => x !== null);
}
