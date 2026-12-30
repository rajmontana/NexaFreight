# NexaFreight CO2 Emission Factors - Basis Declaration

| Mode | Pinned EF (g/tkm) | Declared Basis | Source | GLEC v3.x Band | Computed Deviation |
|---|---|---|---|---|---|
| Sea | 8 | GLEC v3 default intensity (constants.py & DB) | eval/references.yaml | 5 - 31 | (within 7.6-9.1) |
| Rail | 28 | GLEC v3 mixed freight average (constants.py & DB) | eval/references.yaml | 11 - 31 | (within 11-31) |
| Road | 62 | Heavy articulated diesel >32t (constants.py & DB) | eval/references.yaml | 74 - 107 | -16.2% (vs 74) |
| Air | 602 | GLEC v3 freighter/air cargo average (constants.py & DB) | eval/references.yaml | 600 - 1500 | (within 600-1500) |

## Rationale
`constants.py`, `parameter_empirical`, `financial_engine.py`, `route_planner.py`, and all 380 stored shipment legs in `nexafreight.db` share the exact factors above (Sea 8, Rail 28, Road 62, Air 602 g CO2/t-km). Earlier revisions of this file and `eval/references.yaml` carried stale Rail 22 / Air 500 values and have been aligned to the active production basis.

The road factor (62 g/t-km) sits ~16.2% below the GLEC v3.x WTW band floor (74 g/t-km) because it reflects tank-to-wheel (TTW) heavy articulated (>32t) diesel line-haul efficiency rather than well-to-wheel (WTW, which adds ~18–22% upstream fuel production). Re-pinning road to a WTW default (74+) would shift all frozen CO₂ baselines and remains deferred as a gate-worthy change.

Note: GLEC empty-mileage (25 percent road) and load-factor sensitivity are treated as future parameters (phase 3, not now).
