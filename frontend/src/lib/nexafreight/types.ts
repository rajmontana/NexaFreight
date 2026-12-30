export type UserRole = 'ADMIN' | 'OPERATOR' | 'VIEWER'

export type TransportMode = 'SEA' | 'AIR' | 'ROAD' | 'RAIL'

export type ShipmentStatus =
  | 'PLANNED'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'DELAYED'
  | 'CANCELLED'

export type LegStatus =
  | 'PLANNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REPLACED'
  | 'CANCELLED'

export type Provenance =
  | 'REAL'
  | 'REPLAYED'
  | 'DERIVED'
  | 'CALIBRATED'
  | 'SIMULATED'
  | 'MOCK'

export type OrderSlaStatus = 'ON_TIME' | 'AT_RISK' | 'LATE'

export interface LoginRequest {
  email: string
  password: string
}

export interface UserProfile {
  email: string
  full_name: string
  role: string
  is_active: boolean
}

export interface LoginResponse {
  access_token: string
  token_type: string
  user: UserProfile
  expires_in: number
}

export interface User {
  id: number
  email: string
  role: UserRole
  full_name: string | null
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  size: number
  total_pages: number
}

export interface ShipmentListItem {
  id: string
  origin: string | null
  destination: string | null
  mode: TransportMode
  status: ShipmentStatus
  strictest_sla_deadline: string | null
  revised_eta: string | null
  estimated_cost?: number | null
}

export interface VesselInfo {
  name: string
  mmsi: number
}

export type RouteQuality = 'high' | 'medium' | 'low' | 'unknown' | 'PRECISE' | 'APPROXIMATE' | string

export type GeoJSONGeometry = GeoJSON.Geometry

export interface Leg {
  id: number | string
  leg_type?: string
  sequence?: number
  sequence_number?: number
  mode: TransportMode
  status?: LegStatus
  route_version?: number
  origin?: string
  destination?: string
  geometry?: GeoJSON.Geometry | null
  route_geometry?: GeoJSON.Geometry | null
  route_quality?: RouteQuality
  planned_departure: string
  planned_arrival: string
  actual_departure?: string | null
  actual_arrival?: string | null
  distance_km?: number | null
  co2_kg?: number | null
  provenance?: Provenance | string
  vessel?: VesselInfo | null
  flight_number?: string | null
}

export interface LegDetail extends Leg {
  id: number
  sequence_number: number
  status: LegStatus
  route_version: number
  origin: string
  destination: string
  provenance: Provenance
}

export interface OrderSummary {
  id: number | string
  order_number?: string
  sla_deadline: string
  revenue?: number
  sla_status?: OrderSlaStatus
}

export type Order = OrderSummary

export interface ShipmentEvent {
  id?: string | number
  timestamp: string
  type?: string
  event_type?: string
  message?: string
  description?: string
  actor?: string | null
}

export type Event = ShipmentEvent

export interface ShipmentDetail extends ShipmentListItem {
  reference?: string
  dest?: string
  destination: string
  cargo_class?: string
  route_version?: number
  container_count?: number
  provenance?: string
  legs: Leg[]
  orders: Order[]
  events?: Event[]
}

export interface RouteFeatureProperties {
  leg_id?: string
  shipment_id?: string
  mode?: TransportMode | string
  status?: LegStatus | string
  provenance?: Provenance | string
  sequence?: number
  route_quality?: RouteQuality
  [key: string]: unknown
}

export type RouteFeature = GeoJSON.Feature<GeoJSON.Geometry, RouteFeatureProperties>

export type RouteFeatureCollection = GeoJSON.FeatureCollection

export interface Port {
  id: number | string
  un_locode: string
  locode?: string
  name: string
  lat: number
  lon: number
  latitude?: number
  longitude?: number
  country_code?: string
  congestion_index: number | null
  vessel_count?: number | null
  rolling_90d_avg?: number | null
  provenance?: string
}

export interface PortFeatureProperties {
  port_id: string
  location_id?: string | null
  un_locode?: string
  locode?: string
  name: string
  congestion_index: number | null
  provenance?: string
  [key: string]: unknown
}

export type PortFeature = GeoJSON.Feature<GeoJSON.Point, PortFeatureProperties>

export type PortFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point, PortFeatureProperties>

export interface WarehouseFeatureProperties {
  warehouse_id: string
  name: string
  locode?: string
  facility_type?: string
  type_description?: string
  transport_mode?: string
  status?: string
}

export type WarehouseFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point, WarehouseFeatureProperties>

export interface PositionReport {
  asset_type: 'VESSEL' | 'TRUCK' | 'FLIGHT' | 'SEA' | 'ROAD' | 'AIR' | string
  asset_id: string
  lat: number
  lon: number
  latitude?: number
  longitude?: number
  speed_knots: number | null
  heading_deg: number | null
  provenance: 'REAL' | 'REPLAYED' | 'SIMULATED' | Provenance | string
  source: string
  timestamp: string
  recorded_at?: string
  reported_at?: string | null
}

export interface PositionOut {
  asset_id: string
  asset_type: TransportMode | string
  latitude: number
  longitude: number
  lat?: number | null
  lon?: number | null
  speed_knots?: number | null
  heading_deg?: number | null
  provenance: Provenance | string
  recorded_at: string
  reported_at?: string | null
  source: string
}

export interface FeedHealth {
  adapter_name: string
  is_healthy: boolean
  last_success_at: string | null
  messages_received: number
  provenance: 'REAL' | 'REPLAYED' | 'SIMULATED' | Provenance | string
}

export type FeedHealthOut = FeedHealth

export interface FeedHealthResponse {
  adapters: FeedHealth[]
}

export type RiskBand = 'LOW' | 'MEDIUM' | 'HIGH'

export interface MLResponseBase {
  model_version: string
  schema_version: string
  provenance: 'DERIVED' | string
  context: Record<string, unknown> | null
}

export interface MLPredictionRequest {
  shipping_mode: 'AIR' | 'SEA' | 'RAIL' | 'ROAD' | string
  cargo_class: 'STANDARD' | 'HIGH_VALUE' | 'REFRIGERATED' | string
  revenue: number
  shipping_cost: number
  scheduled_shipping_days: number
  order_country: string
  customer_country: string
  product_price: number
  order_profit: number
  sla_month: number
  sla_weekday: number
  sla_quarter: number
  total_distance_km: number
  leg_count: number
}

export interface DelayPrediction extends MLResponseBase {
  probability: number
  risk_band: RiskBand
}

export interface EtaPrediction extends MLResponseBase {
  p10_eta_days: number
  p50_eta_days: number
  p85_eta_days: number
  confidence_interval_width: number
}

export interface DemandForecastSeriesPoint {
  ds: string
  yhat: number
  yhat_lower: number | null
  yhat_upper: number | null
  is_forecast: boolean
}

export interface DemandForecastResponse extends MLResponseBase {
  category: string
  region: string
  series: DemandForecastSeriesPoint[]
  horizon_snapshot: string
}

export interface ForecastUnavailable {
  detail: {
    error_code: 'UNKNOWN_LANE'
    message: string
    provenance: 'SYSTEM'
  }
}

export interface MLErrorResponse {
  error_code: string
  message: string
  provenance: string
}

export type AlertSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'

export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'

export type DisruptionType =
  | 'VESSEL_DELAY'
  | 'PORT_CONGESTION'
  | 'WEATHER'
  | 'MANUAL'

export type DisruptionStatus = 'ACTIVE' | 'RESOLVED'

export type DecisionAction = 'ACCEPT_DELAY' | 'REROUTE' | 'SPLIT_SHIPMENT'

export interface Disruption {
  id: string
  shipment_id: string
  leg_id?: number | null
  disruption_type: DisruptionType
  status: DisruptionStatus
  description?: string | null
  detected_at?: string | null
  resolved_at?: string | null
}

export interface DisruptionsResponse {
  disruptions: Disruption[]
}

export interface DisruptionCreate {
  shipment_id: string
  disruption_type: DisruptionType
  delay_hours?: number | null
  description?: string | null
}

export interface Alert {
  id: string
  shipment_id: string
  disruption_id?: string | null
  disruption_type?: DisruptionType | null
  severity: AlertSeverity
  status: AlertStatus
  financial_exposure: number
  created_at?: string | null
  acknowledged_by?: string | null
  provenance: Provenance | string
  source?: string | null
}

export interface AlertsResponse {
  alerts: Alert[]
  total?: number
  open_count?: number
  total_exposure_usd?: number
  open_exposure_usd?: number
}

export interface SlaBreach {
  order_id?: number | null
  order_number?: string | null
  revenue_usd: number
  days_late: number
  penalty_usd: number
  sla_deadline?: string | null
}

export interface AlertDetail extends Alert {
  disruption?: Disruption | null
  sla_breach_details?: SlaBreach[] | null
  description?: string | null
  detected_at?: string | null
}

export interface AcknowledgeRequest {
  user_id: number
}

export interface RerouteOption {
  option_key: string
  action: DecisionAction
  display_name: string
  description: string
  revised_eta?: string | null
  cost_delta_usd: number
  sla_penalty_usd: number
  demurrage_usd: number
  carbon_cost_usd: number
  co2_delta_kg: number
  sla_breaches: number
  total_impact_usd: number
  recommended: boolean
  assumptions: string[]
}

export interface RerouteOptionsResponse {
  options: RerouteOption[]
}

export interface ApproveResponse {
  decision_id: string
  action: DecisionAction
  chosen_option_key: string
  provenance: Provenance | string
}

export interface Decision {
  id: string
  alert_id?: string | null
  shipment_id?: string | null
  action: DecisionAction
  chosen_option_key: string
  financial_impact: number
  route_version_before?: number | null
  route_version_after?: number | null
  approved_by?: string | null
  approved_at?: string | null
  provenance: Provenance | string
}

export interface DecisionsResponse {
  decisions: Decision[]
}

export interface ShipmentSummary {
  id: string
  status: ShipmentStatus
  mode: TransportMode
  origin?: string | null
  destination?: string | null
}

export interface AnalyticsSummaryResponse {
  total_shipments: number
  in_transit: number
  delivered: number
  delayed: number
  sla_breach_count: number
  open_alerts: number
  summary_by_status: Record<string, number>
  shipments: ShipmentSummary[]
  provenance: Provenance | string
}

export interface WindowSlice {
  period: 'day' | 'week' | 'month'
  shipments: number
  total_revenue: number
  total_shipping_cost: number
  decided_margin: number
  undecided_revenue: number
  undecided_pending_sla_est: number
  undecided_pending_demurrage_est: number
  undecided_total_pending_est: number
  upcoming_shipments?: number
  upcoming_pending_sla_est?: number
  upcoming_pending_demurrage_est?: number
  upcoming_pending_est?: number
  overdue_unsettled_shipments?: number
  overdue_unsettled_pending_sla_est?: number
  overdue_unsettled_pending_demurrage_est?: number
  overdue_unsettled_pending_est?: number
}

export interface AnalyticsFinancialRow {
  shipment_id: string
  mode: TransportMode
  status: ShipmentStatus
  revenue_usd: number
  shipping_cost_usd: number
  sla_penalty_usd: number
  demurrage_usd: number
  freight_cost_usd: number
  carbon_cost_usd: number
  total_costs_usd: number
  margin_usd: number
  margin_pct: number | null
}

export interface AnalyticsFinancialResponse {
  day: WindowSlice
  week: WindowSlice
  month: WindowSlice
  rows: AnalyticsFinancialRow[]
  provenance: Provenance | string
}

export interface SlaRow {
  shipment_id: string
  sla_status: OrderSlaStatus
  days_to_deadline: number | null
  disrupted: boolean
  disruption_description?: string | null
  delay_days: number | null
}

export interface AnalyticsSlaResponse {
  rows: SlaRow[]
  provenance: Provenance | string
}

export interface EsgRow {
  shipment_id: string
  mode: TransportMode
  kg_co2: number
  kg_co2e_per_container: number
  vs_air_co2_saving_pct: number | null
  vs_air_freight_delta_pct: number | null
}

export interface AnalyticsEsgResponse {
  rows: EsgRow[]
  route_breakdown: Record<string, number>
  provenance: Provenance | string
}

export interface ShipmentPredictResponse {
  shipment_id: string
  delay_p50_hours: number
  sla_risk_level: 'ON_TIME' | 'LOW' | 'MEDIUM' | 'HIGH' | 'BREACH' | string
  model_version?: string | null
  provenance: 'DERIVED' | 'FALLBACK' | Provenance | string
}

export interface FinancialOrder {
  order_number: string
  revenue: number
  shipping_cost: number
  sla_status: OrderSlaStatus
}

export interface PnlSnapshot {
  revenue_usd: number
  shipping_cost_usd: number
  sla_penalty_usd: number
  demurrage_usd: number
  freight_cost_usd: number
  carbon_cost_usd: number
  total_costs_usd: number
  margin_usd: number
  margin_pct: number | null
  warnings: string[]
}

export interface ShipmentFinancialsResponse {
  shipment_id: string
  container_count: number
  container_weight_t: number
  orders: FinancialOrder[]
  pnl: PnlSnapshot
  provenance: Provenance | string
}

export interface CopilotAskResponse {
  answer: string
  source: 'llm' | 'rules' | 'rules_fallback'
  provenance: Provenance | string
}
