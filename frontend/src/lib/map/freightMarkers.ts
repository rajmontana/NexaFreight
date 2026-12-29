export const CHARTROOM = {
  paper: '#F4F2EA',
  ink: '#1C1B18',
  cobalt: '#2E6B9E',
  cobaltPressed: '#1F4D74',
  hairline: '#D4D5D0',
} as const;

export const ASSET_PALETTE = {
  VESSEL: {
    fill: '#2E6B9E',
    ring: '#1C1B18',
  },
  TRUCK: {
    fill: '#0F6B5B',
    ring: '#1C1B18',
  },
  FLIGHT: {
    fill: '#A7531B',
    ring: '#1C1B18',
  },
  TRAIN: {
    fill: '#5F509D',
    ring: '#1C1B18',
  },
} as const;

export type FreightAsset = 'VESSEL' | 'TRUCK' | 'FLIGHT' | 'TRAIN';

export type MarkerState = 'nominal' | 'at_risk' | 'breached';

function ringFor(state: MarkerState): { stroke: string; dash: string; width: number } {
  switch (state) {
    case 'at_risk':
      return { stroke: CHARTROOM.ink, dash: '2 1.5', width: 1.25 };
    case 'breached':
      return { stroke: CHARTROOM.ink, dash: 'none', width: 2 };
    default:
      return { stroke: CHARTROOM.ink, dash: 'none', width: 1 };
  }
}

function bodyFor(asset: FreightAsset): string {
  const fill = ASSET_PALETTE[asset].fill;
  const cut = CHARTROOM.paper;

  switch (asset) {
    case 'VESSEL':
      return `
        <path d="M12 3.6 C11.2 5.0 8.4 7.2 8.4 9.0 V17.4 C8.4 18.8 9.4 19.6 12 19.6 C14.6 19.6 15.6 18.8 15.6 17.4 V9.0 C15.6 7.2 12.8 5.0 12 3.6 Z" fill="${fill}"/>
        <polygon points="12,4.4 11.2,6.2 12.8,6.2" fill="${cut}"/>
        <rect x="9.5" y="7.4" width="2.2" height="2.8" rx="0.3" fill="${cut}"/>
        <rect x="12.3" y="7.4" width="2.2" height="2.8" rx="0.3" fill="${cut}"/>
        <rect x="9.5" y="10.8" width="2.2" height="2.8" rx="0.3" fill="${cut}"/>
        <rect x="12.3" y="10.8" width="2.2" height="2.8" rx="0.3" fill="${cut}"/>
        <rect x="9.5" y="14.2" width="2.2" height="2.6" rx="0.3" fill="${cut}"/>
        <rect x="12.3" y="14.2" width="2.2" height="2.6" rx="0.3" fill="${cut}"/>
        <rect x="9.2" y="17.4" width="5.6" height="1.4" rx="0.3" fill="${cut}"/>
        <rect x="11.2" y="17.8" width="1.6" height="0.8" rx="0.2" fill="${fill}"/>
      `;
    case 'TRUCK':
      return `
        <path d="M8.2 4.2 C8.2 3.8 8.7 3.5 9.4 3.5 H14.6 C15.3 3.5 15.8 3.8 15.8 4.2 V8.2 H8.2 Z" fill="${fill}"/>
        <rect x="9.3" y="4.5" width="5.4" height="1.8" rx="0.3" fill="${cut}"/>
        <line x1="7.2" y1="5.8" x2="8.2" y2="5.8" stroke="${fill}" stroke-width="1.0" stroke-linecap="round"/>
        <line x1="15.8" y1="5.8" x2="16.8" y2="5.8" stroke="${fill}" stroke-width="1.0" stroke-linecap="round"/>
        <rect x="7.8" y="8.8" width="8.4" height="10.4" rx="0.8" fill="${fill}"/>
        <line x1="8.8" y1="11.2" x2="15.2" y2="11.2" stroke="${cut}" stroke-width="0.8"/>
        <line x1="8.8" y1="13.8" x2="15.2" y2="13.8" stroke="${cut}" stroke-width="0.8"/>
        <line x1="8.8" y1="16.4" x2="15.2" y2="16.4" stroke="${cut}" stroke-width="0.8"/>
      `;
    case 'TRAIN':
      return `
        <rect x="7.8" y="4.2" width="8.4" height="11.2" rx="1.2" fill="${fill}"/>
        <path d="M9.0 5.2 H15.0 V6.8 C15.0 7.2 14.6 7.5 14.2 7.5 H9.8 C9.4 7.5 9.0 7.2 9.0 6.8 Z" fill="${cut}"/>
        <circle cx="10.2" cy="6.2" r="0.5" fill="${fill}"/>
        <circle cx="13.8" cy="6.2" r="0.5" fill="${fill}"/>
        <rect x="8.8" y="8.6" width="6.4" height="2.4" rx="0.3" fill="${cut}"/>
        <line x1="10.4" y1="8.6" x2="10.4" y2="11.0" stroke="${fill}" stroke-width="0.6"/>
        <line x1="12.0" y1="8.6" x2="12.0" y2="11.0" stroke="${fill}" stroke-width="0.6"/>
        <line x1="13.6" y1="8.6" x2="13.6" y2="11.0" stroke="${fill}" stroke-width="0.6"/>
        <rect x="8.8" y="12.0" width="6.4" height="2.2" rx="0.3" fill="${cut}"/>
        <path d="M6.2 17.2 H17.8" stroke="${fill}" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M6.2 19.4 H17.8" stroke="${fill}" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="8.0" y1="16.5" x2="8.0" y2="20.1" stroke="${cut}" stroke-width="0.8"/>
        <line x1="10.7" y1="16.5" x2="10.7" y2="20.1" stroke="${cut}" stroke-width="0.8"/>
        <line x1="13.3" y1="16.5" x2="13.3" y2="20.1" stroke="${cut}" stroke-width="0.8"/>
        <line x1="16.0" y1="16.5" x2="16.0" y2="20.1" stroke="${cut}" stroke-width="0.8"/>
      `;
    case 'FLIGHT':
    default:
      return `
        <path d="M12 3.8 C11.3 3.8 10.8 4.6 10.8 5.6 V9.6 L4.6 13.8 V15.2 L10.8 12.8 V17.4 L8.6 19.0 V20.2 L12 19.5 L15.4 20.2 V19.0 L13.2 17.4 V12.8 L19.4 15.2 V13.8 L13.2 9.6 V5.6 C13.2 4.6 12.7 3.8 12 3.8 Z" fill="${fill}"/>
        <rect x="7.8" y="11.6" width="1.4" height="2.6" rx="0.5" fill="${cut}"/>
        <rect x="14.8" y="11.6" width="1.4" height="2.6" rx="0.5" fill="${cut}"/>
        <polygon points="12,4.8 11.4,6.4 12.6,6.4" fill="${cut}"/>
      `;
  }
}

export function freightMarkerHtml(
  asset: FreightAsset,
  heading = 0,
  state: MarkerState = 'nominal',
  size = 26
): string {
  const ring = ringFor(state);
  const rot = Number.isFinite(heading) ? heading : 0;
  const dashAttr = ring.dash === 'none' ? '' : ` stroke-dasharray="${ring.dash}"`;

  return (
    `<div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">` +
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" style="transform:rotate(${rot}deg);transform-origin:50% 50%;overflow:visible;">` +
        `<circle cx="12" cy="12" r="10.6" fill="${CHARTROOM.paper}" stroke="${ring.stroke}" stroke-width="${ring.width}"${dashAttr}/>` +
        bodyFor(asset) +
      `</svg>` +
    `</div>`
  );
}

export function freightNodeHtml(kind: 'PORT' | 'WAREHOUSE' | 'AIRPORT', size = 16): string {
  const s = size;
  const core = kind === 'PORT' ? CHARTROOM.cobalt : kind === 'AIRPORT' ? CHARTROOM.cobaltPressed : CHARTROOM.ink;
  const shape =
    kind === 'WAREHOUSE'
      ? `<rect x="3" y="3" width="10" height="10" fill="${core}"/>`
      : kind === 'AIRPORT'
        ? `<path d="M8 2.6 L13.4 13.4 H2.6 Z" fill="${core}"/>`
        : `<circle cx="8" cy="8" r="4.6" fill="${core}"/>`;

  return (
    `<div style="width:${s}px;height:${s}px;pointer-events:none;">` +
      `<svg width="${s}" height="${s}" viewBox="0 0 16 16">` +
        `<rect x="0.5" y="0.5" width="15" height="15" fill="${CHARTROOM.paper}" stroke="${CHARTROOM.hairline}" stroke-width="1"/>` +
        shape +
      `</svg>` +
    `</div>`
  );
}

export function flatCirclePaint(opts?: {
  radius?: number;
  color?: string;
  strokeColor?: string;
  strokeWidth?: number;
}): Record<string, unknown> {
  return {
    'circle-radius': opts?.radius ?? 4,
    'circle-color': opts?.color ?? CHARTROOM.cobalt,
    'circle-opacity': 1,
    'circle-stroke-width': opts?.strokeWidth ?? 1,
    'circle-stroke-color': opts?.strokeColor ?? CHARTROOM.ink,
    'circle-stroke-opacity': 0.55,
  };
}

export function drawFreightAssetIcon(
  ctx: CanvasRenderingContext2D,
  asset: FreightAsset,
  size = 32,
): void {
  const palette = ASSET_PALETTE[asset];
  const fill = palette.fill;
  const cut = CHARTROOM.paper;
  const scale = size / 24;

  ctx.save();
  ctx.scale(scale, scale);

  ctx.beginPath();
  ctx.arc(12, 12, 10.6, 0, Math.PI * 2);
  ctx.fillStyle = cut;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = palette.ring;
  ctx.stroke();

  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;

  switch (asset) {
    case 'VESSEL': {
      ctx.beginPath();
      ctx.moveTo(12, 3.6);
      ctx.bezierCurveTo(11.2, 5.0, 8.4, 7.2, 8.4, 9.0);
      ctx.lineTo(8.4, 17.4);
      ctx.bezierCurveTo(8.4, 18.8, 9.4, 19.6, 12, 19.6);
      ctx.bezierCurveTo(14.6, 19.6, 15.6, 18.8, 15.6, 17.4);
      ctx.lineTo(15.6, 9.0);
      ctx.bezierCurveTo(15.6, 7.2, 12.8, 5.0, 12, 3.6);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = cut;
      ctx.beginPath();
      ctx.moveTo(12, 4.4);
      ctx.lineTo(11.2, 6.2);
      ctx.lineTo(12.8, 6.2);
      ctx.closePath();
      ctx.fill();

      ctx.fillRect(9.5, 7.4, 2.2, 2.8);
      ctx.fillRect(12.3, 7.4, 2.2, 2.8);
      ctx.fillRect(9.5, 10.8, 2.2, 2.8);
      ctx.fillRect(12.3, 10.8, 2.2, 2.8);
      ctx.fillRect(9.5, 14.2, 2.2, 2.6);
      ctx.fillRect(12.3, 14.2, 2.2, 2.6);
      ctx.fillRect(9.2, 17.4, 5.6, 1.4);
      break;
    }
    case 'TRUCK': {
      ctx.beginPath();
      ctx.roundRect(8.2, 3.5, 7.6, 4.7, 0.8);
      ctx.fill();
      ctx.fillRect(7.8, 8.8, 8.4, 10.4);

      ctx.fillStyle = cut;
      ctx.fillRect(9.3, 4.5, 5.4, 1.8);
      ctx.strokeStyle = cut;
      ctx.lineWidth = 0.8;
      for (const y of [11.2, 13.8, 16.4]) {
        ctx.beginPath();
        ctx.moveTo(8.8, y);
        ctx.lineTo(15.2, y);
        ctx.stroke();
      }
      break;
    }
    case 'TRAIN': {
      ctx.beginPath();
      ctx.roundRect(7.8, 4.2, 8.4, 11.2, 1.2);
      ctx.fill();

      ctx.fillStyle = cut;
      ctx.fillRect(9.0, 5.2, 6.0, 2.1);
      ctx.fillRect(8.8, 8.6, 6.4, 2.4);
      ctx.fillRect(8.8, 12.0, 6.4, 2.2);

      ctx.strokeStyle = fill;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(6.2, 17.2);
      ctx.lineTo(17.8, 17.2);
      ctx.moveTo(6.2, 19.2);
      ctx.lineTo(17.8, 19.2);
      ctx.stroke();
      break;
    }
    case 'FLIGHT':
    default: {
      ctx.beginPath();
      ctx.moveTo(12, 3.8);
      ctx.lineTo(10.8, 5.6);
      ctx.lineTo(10.8, 9.6);
      ctx.lineTo(4.6, 13.8);
      ctx.lineTo(4.6, 15.2);
      ctx.lineTo(10.8, 12.8);
      ctx.lineTo(10.8, 17.4);
      ctx.lineTo(8.6, 19.0);
      ctx.lineTo(8.6, 20.2);
      ctx.lineTo(12, 19.5);
      ctx.lineTo(15.4, 20.2);
      ctx.lineTo(15.4, 19.0);
      ctx.lineTo(13.2, 17.4);
      ctx.lineTo(13.2, 12.8);
      ctx.lineTo(19.4, 15.2);
      ctx.lineTo(19.4, 13.8);
      ctx.lineTo(13.2, 9.6);
      ctx.lineTo(13.2, 5.6);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = cut;
      ctx.beginPath();
      ctx.moveTo(12, 4.8);
      ctx.lineTo(11.4, 6.4);
      ctx.lineTo(12.6, 6.4);
      ctx.closePath();
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}
