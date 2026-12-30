"""Authoritative multimodal physical and ESG constants for NexaFreight Control Tower.

Emission factors are explicitly declared on a **tank-to-wheel (TTW)** basis
(g CO2 per tonne-km) to match stored shipment leg emissions and frozen goldens
(see ``backend/eval/co2_basis.md`` and ``backend/eval/references.yaml``):
- SEA:  Deep-sea container shipping (8.0 g CO2/t-km, TTW-equivalent modeled mid).
- ROAD: Heavy articulated diesel line-haul truck >32t (62.0 g CO2/t-km, TTW;
        GLEC v3.x WTW band is 74-107 g/t-km, ~16.2% above TTW due to upstream fuel).
- RAIL: Electric and diesel mixed freight train average (28.0 g CO2/t-km, TTW).
- AIR:  Dedicated freighter and air cargo average (602.0 g CO2/t-km, TTW).
"""

from __future__ import annotations

# Pinned USD/INR reference FX rate (ECB / Frankfurter snapshot 2026-09-27,
# see backend/eval/references.yaml -> fx_usd_inr). Single fallback source of truth.
DEFAULT_USD_INR: float = 95.8

# Declared CO2 accounting boundary shared across constants, API, and eval docs.
CO2_EMISSION_BASIS: str = "TTW"

# GLEC default intensity factors, TTW basis (g CO2 per tonne-km)
GLEC_CO2_G_PER_TONNE_KM: dict[str, float] = {
    "SEA": 8.0,
    "ROAD": 62.0,
    "RAIL": 28.0,
    "AIR": 602.0,
}

# Standard carbon price: USD 80 / tonne = USD 0.08 / kg CO2
CARBON_COST_PER_KG: float = 0.08
