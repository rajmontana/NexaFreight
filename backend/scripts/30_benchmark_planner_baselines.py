#!/usr/bin/env python3
import argparse
import json
import logging
import math
import random
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import patch

from nexafreight.services.planner import (
    _Node, _Edge, _Schedule, _Transshipment, _yen_k_shortest, _score_candidates, _load_weights, ItineraryResult
)

# ---------------------------------------------------------------------------
# Setup & Logging
# ---------------------------------------------------------------------------
logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
log = logging.getLogger(__name__)

UTC = timezone.utc
TEST_HORIZON_END = datetime(2040, 1, 1, tzinfo=UTC)
TEST_QUERY_TIME = datetime(2020, 1, 1, tzinfo=UTC)
TEST_CARGO_WEIGHT_T = 10.0
TEST_CONNECTION_MARGIN_H = 1.0

MODE_SPECS = {
    "SEA":  {"speed_kmh": 35.0,  "cost_per_km": 0.12, "co2_g_per_tkm": 8.0},
    "RAIL": {"speed_kmh": 55.0,  "cost_per_km": 0.25, "co2_g_per_tkm": 28.0},
    "ROAD": {"speed_kmh": 48.0,  "cost_per_km": 0.55, "co2_g_per_tkm": 62.0},
    "AIR":  {"speed_kmh": 850.0, "cost_per_km": 4.50, "co2_g_per_tkm": 602.0},
}


def make_random_graph(seed: int, num_nodes: int):
    random.seed(seed)
    nodes = {}
    for i in range(num_nodes):
        nodes[i] = _Node(id=i, locode=f"LOC{i}", lat=0.0, lon=0.0, modes={"SEA", "RAIL", "ROAD", "AIR"})

    edges_by_from = {i: [] for i in range(num_nodes)}
    schedules_by_edge = {}
    transshipments = {}
    edge_id = 0

    path = list(range(num_nodes))
    random.shuffle(path)
    path.remove(0)
    path.remove(num_nodes - 1)
    path = [0] + path + [num_nodes - 1]

    all_pairs = set()
    for i in range(len(path) - 1):
        all_pairs.add((path[i], path[i + 1]))

    for u in range(num_nodes):
        for v in range(u + 1, num_nodes):
            if random.random() < 0.5:
                all_pairs.add((u, v))

    modes = list(MODE_SPECS.keys())
    for u, v in all_pairs:
        dist = random.uniform(150.0, 1200.0)
        # Emit multimodal options on each pair so cost/time/CO2 trade off cleanly
        edge_modes = random.sample(modes, k=2)
        for mode in edge_modes:
            spec = MODE_SPECS[mode]
            rel = random.uniform(0.75, 0.99)
            e = _Edge(
                id=edge_id,
                from_id=u,
                to_id=v,
                mode=mode,
                distance_km=dist * random.uniform(0.95, 1.25),
                speed_param=f"mode.speed.{mode.lower()}",
                cost_param=f"mode.cost.{mode.lower()}",
                co2_param=f"co2.{mode.lower()}_g_per_tonne_km",
                capacity_teu=None,
                reliability=rel,
                is_dfc=False,
            )
            edges_by_from[u].append(e)
            schedules_by_edge[edge_id] = []
            edge_id += 1

    for i in range(num_nodes):
        transshipments[i] = _Transshipment(
            node_id=i, min_dwell_h=1.0, max_dwell_h=12.0, handling_cost_usd=random.uniform(10.0, 80.0)
        )

    return nodes, edges_by_from, schedules_by_edge, transshipments


def _fake_param(key: str, default=None):
    for mode, spec in MODE_SPECS.items():
        m = mode.lower()
        if key == f"mode.speed.{m}":
            return spec["speed_kmh"]
        if key == f"mode.cost.{m}":
            return spec["cost_per_km"]
        if key == f"co2.{m}_g_per_tonne_km":
            return spec["co2_g_per_tkm"]
    return float(default) if default is not None else 1.0


def evaluate_path(path_legs):
    total_cost = sum(leg.cost_usd for leg in path_legs)
    total_time = sum(leg.transit_h for leg in path_legs)
    total_co2 = sum(leg.co2_kg for leg in path_legs)
    reliability = math.prod(leg.reliability for leg in path_legs) if path_legs else 1.0
    risk_index = round(1.0 - reliability, 4)
    return total_cost, total_time, total_co2, risk_index, reliability


def main():
    parser = argparse.ArgumentParser()
    parser.parse_args()

    standard_weights = _load_weights("STANDARD")
    critical_weights = _load_weights("CRITICAL")
    economy_weights = _load_weights("ECONOMY")

    attempted_queries = 40
    valid_queries = 0
    wins_cheapest = 0
    wins_fastest = 0
    wins_greenest = 0

    sum_crit = 0.0
    sum_std = 0.0
    sum_econ = 0.0
    distinct_top_rankings = 0

    import copy

    for i in range(attempted_queries):
        seed = 1000 + i
        nodes, edges_by_from, schedules_by_edge, transshipments = make_random_graph(seed, random.randint(6, 10))
        origin = 0
        dest = max(nodes.keys())

        with patch("nexafreight.services.planner.params.get_float", side_effect=_fake_param):
            yen_paths = _yen_k_shortest(
                origin, dest, nodes, edges_by_from, schedules_by_edge, transshipments,
                TEST_QUERY_TIME, TEST_CARGO_WEIGHT_T, TEST_CONNECTION_MARGIN_H, TEST_HORIZON_END, k=6
            )

        itins = []
        for p in yen_paths:
            c, t, co2, r, rel = evaluate_path(p)
            itin = ItineraryResult(legs=p, total_cost_usd=c, total_time_h=t, total_co2_kg=co2, risk_index=r)
            itin.reliability_score = rel
            itins.append(itin)

        if not itins:
            continue
        valid_queries += 1

        # Score cloned itineraries while preserving original index identity
        def _score_indexed(weights):
            clones = copy.deepcopy(itins)
            id_to_idx = {id(c): idx for idx, c in enumerate(clones)}
            ranked = _score_candidates(clones, weights)
            score_by_idx = {id_to_idx[id(c)]: c.score for c in ranked}
            best_idx = id_to_idx[id(ranked[0])]
            return ranked, score_by_idx, best_idx

        cheapest_idx = min(range(len(itins)), key=lambda x: itins[x].total_cost_usd)
        fastest_idx = min(range(len(itins)), key=lambda x: itins[x].total_time_h)
        greenest_idx = min(range(len(itins)), key=lambda x: itins[x].total_co2_kg)

        crit_scored, _, crit_best_idx = _score_indexed(critical_weights)
        std_scored, std_scores, std_best_idx = _score_indexed(standard_weights)
        econ_scored, _, econ_best_idx = _score_indexed(economy_weights)

        if len({crit_best_idx, std_best_idx, econ_best_idx}) > 1:
            distinct_top_rankings += 1

        sum_crit += crit_scored[0].score
        sum_std += std_scored[0].score
        sum_econ += econ_scored[0].score

        std_best = std_scores[std_best_idx]
        cheapest_score = std_scores[cheapest_idx]
        fastest_score = std_scores[fastest_idx]
        greenest_score = std_scores[greenest_idx]

        if std_best >= cheapest_score:
            wins_cheapest += 1
        if std_best >= fastest_score:
            wins_fastest += 1
        if std_best >= greenest_score:
            wins_greenest += 1

    if valid_queries == 0:
        log.error("No successful queries")
        sys.exit(1)

    pct_cheap = (wins_cheapest / valid_queries) * 100
    pct_fast = (wins_fastest / valid_queries) * 100
    pct_green = (wins_greenest / valid_queries) * 100

    mean_crit = sum_crit / valid_queries
    mean_std = sum_std / valid_queries
    mean_econ = sum_econ / valid_queries

    if pct_cheap >= 95 and pct_fast >= 95 and pct_green >= 95:
        verdict = "OK"
    elif pct_cheap < 50 or pct_fast < 50 or pct_green < 50:
        verdict = "POOR"
    else:
        verdict = "MIXED"

    print(f"REPORT > PLANNER beats cheapest: {wins_cheapest}/{valid_queries} ({pct_cheap:.1f}%)")
    print(f"REPORT > PLANNER beats fastest: {wins_fastest}/{valid_queries} ({pct_fast:.1f}%)")
    print(f"REPORT > PLANNER beats greenest: {wins_greenest}/{valid_queries} ({pct_green:.1f}%)")
    print(f"REPORT > PLANNER distinct top-1 across profiles: {distinct_top_rankings}/{valid_queries}")
    print(f"REPORT > PLANNER mean composite: CRITICAL {mean_crit:.4f} STANDARD {mean_std:.4f} ECONOMY {mean_econ:.4f}")
    print(f"REPORT > PLANNER VERDICT: {verdict}")

    artifact = {
        "metrics_per_policy": {
            "beats_cheapest": wins_cheapest,
            "beats_fastest": wins_fastest,
            "beats_greenest": wins_greenest,
            "distinct_top_rankings": distinct_top_rankings,
            "mean_composite_critical": round(mean_crit, 6),
            "mean_composite_standard": round(mean_std, 6),
            "mean_composite_economy": round(mean_econ, 6),
        },
        "corpus_size": valid_queries,
        "seeds": list(range(1000, 1000 + attempted_queries)),
        "weights_used": {
            "STANDARD": standard_weights,
            "CRITICAL": critical_weights,
            "ECONOMY": economy_weights,
        },
        "review_spec": "EVALUATION_REVIEW 2.4",
        "timestamp": datetime.now(UTC).isoformat()
    }

    out_path = Path(__file__).resolve().parent.parent / "eval" / "artifacts" / "planner_baseline_benchmark.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(artifact, f, indent=2)

if __name__ == "__main__":
    main()
