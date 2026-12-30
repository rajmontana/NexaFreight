/**
 * Cross-milestone component prop contracts & shared panel types (SPEC §8.1).
 * M1 owns this file so M2, M3, and M4 can compile independently without drift.
 */

export type ThemeMode = 'light' | 'night';

export type TransportModeFilter = 'ALL' | 'SEA' | 'AIR' | 'ROAD' | 'RAIL';

export type MapProjection = 'globe' | 'mercator';

export type LayerToggleKey =
  | 'maritime'
  | 'routes'
  | 'ports'
  | 'active_ports_only'
  | 'disruptions'
  | 'flights'
  | 'weather'
  | 'day_night';

export const DEFAULT_ACTIVE_LAYERS: Record<LayerToggleKey, boolean> = {
  maritime: true,
  routes: true,
  ports: true,
  active_ports_only: true,
  disruptions: true,
  weather: false,
  flights: false,
  day_night: false,
};

export interface RouteLegKPI {
  sequence: number;
  mode: string;
  from_locode: string;
  to_locode: string;
  from_node_id: number;
  to_node_id: number;
  departure_at: string;
  arrival_at: string;
  transit_h: number;
  cost_usd: number;
  co2_kg: number;
  reliability: number;
  provenance: string;
}

export interface RoutePlanResult {
  plan_id: number | null;
  rank: number;
  recommended: boolean;
  rationale: string;
  priority: string;
  plan_type: string;
  total_cost_usd: number;
  total_time_h: number;
  total_co2_kg: number;
  reliability_score: number;
  risk_index: number;
  score: number;
  provenance: string;
  legs: RouteLegKPI[];
}

export interface ShipmentInspectorPanelProps {
  shipmentId: string | null;
  onClose: () => void;
  /** Bump to force a reload of every panel block (e.g. after a decision). */
  refreshKey?: number;
  /** Signed-in user's role — financials hidden for VIEWER. */
  viewerRole?: string;
}

export interface AlertCenterProps {
  /** Poll interval in ms (default 30s). Set to 0 to disable polling. */
  pollIntervalMs?: number;
  /** Bump to force an immediate reload of the queue. */
  refreshKey?: number;
  /** Called when the user asks to open the alert's shipment inspector. */
  onOpenInspector?: (shipmentId: string) => void;
  /** Called when the user wants the scored reroute-option drawer for an alert. */
  onOpenOptions?: (alertId: string) => void;
  /** Called when the user asks to fly the map camera to the alert's shipment. */
  onFlyTo?: (shipmentId: string) => void;
  /** Called whenever the open alert count updates from the backend. */
  onOpenCountChange?: (count: number) => void;
  /** Called when the user closes an embedded alert queue panel. */
  onClose?: () => void;
  /** Render directly inside a host drawer without its own floating button or nested sheet. */
  embedded?: boolean;
  /** Rendering quality: reused for feed strip. */
  compact?: boolean;
  /** Open the new-report drawer by default. */
  defaultOpen?: boolean;
}

export interface RerouteOptionsProps {
  /** Alert id — replaced whenever the operator opens a different alert. */
  alertId: string | null;
  /** Fired when an approve-and-execute completed (refresh map + alerts). */
  onApproved?: () => void;
  /** Close handler (dismiss drawer). */
  onClose?: () => void;
  /** Append mock outcome notes to the audit view (dev flag). */
  showMockOutcome?: boolean;
}

export interface GlobeMapEntityClickPayload {
  type?: string;
  id?: string;
  shipmentId?: string;
}

export interface GlobeMapProps {
  activeLayers: Record<string, boolean>;
  projection: MapProjection;
  theme: ThemeMode;
  selectedShipmentId?: string | null;
  timelineProgress?: number;
  modeFilter?: TransportModeFilter;
  flyToLocation?: { lat: number; lng: number; zoom?: number; ts: number } | null;
  onEntityClick?: (entity: GlobeMapEntityClickPayload | null) => void;
  onEntityCountChange?: (count: number) => void;
  onMouseCoords?: (coords: { lat: number; lng: number }) => void;
  onViewStateChange?: (vs: { zoom: number; latitude: number }) => void;
}
