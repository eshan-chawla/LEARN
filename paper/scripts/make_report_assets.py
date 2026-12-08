#!/usr/bin/env python3
"""Every number, table and figure in the final report, regenerated from the raw result files.

    python paper/scripts/make_report_assets.py [--repo <repo root>]

--repo is the checkout that holds results/ and data/ (default: this repository). The runs are
pinned by id below, so a later run never changes the report silently.

Writes, under paper/:
  generated/numbers.tex   \\newcommand macros used in the prose (abstract, intro, results)
  generated/numbers.json  the same numbers, plus everything the tables use
  generated/tab_*.tex     the tables
  figures/fig_*.pdf       vector figures (TrueType fonts, no raster images)

Conventions, matching the TypeScript runners so the report cannot disagree with them:
  - error rows (model-call failures, spending cap, retrieval outage) are excluded;
  - latency percentiles are nearest-rank, as in learn/eval/single-turn-metrics.ts;
  - trajectory headline metrics and CIs are read from the run's summary.json, which
    learn/eval/trajectory-metrics.ts computed; per-persona values are re-derived here only for
    the paired tests, and the script asserts they reproduce the summary's estimates;
  - bootstrap CIs: percentile bootstrap, 2000 resamples, seed 1 (analysis/common.py);
  - model names come from each run's summary.json; runs logged after Dec 7, 2026 also record the
    model the provider reported serving every call, and the script asserts it is the one named;
  - cost: Gemini calls are priced from GEMINI_PRICES (thinking tokens billed as output); calls to
    the open models are the USD charge Featherless reported for each call (usage.cost).
"""

from __future__ import annotations

import argparse
import collections
import csv
import json
import math
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

import numpy as np

REPORT_DIR = Path(__file__).resolve().parents[1]
DEFAULT_REPO = Path(__file__).resolve().parents[2]

# --- pinned runs ----------------------------------------------------------------------------
JUDGE = "gemini-3.5-flash-lite"
# Single-turn ablation (Table I-II, Fig. 2-3): the Dec 8 Flash-Lite runs on the final code, plus
# the Dec 3 run of the first Critic, kept to show the citation failure.
SINGLE_TURN_RUNS = {
    "A0": "A0-single_turn_synth-gemini-2.5-flash-lite-2026-12-08T20-13-39-98286f",
    "A1": "A1-single_turn_synth-gemini-2.5-flash-lite-2026-12-08T20-15-32-3ce081",
    "A2": "A2-single_turn_synth-gemini-2.5-flash-lite-2026-12-08T20-18-47-65fea4",
    "A3old": "A3-single_turn_synth-2026-12-03T02-00-40-491cbe",  # Dec 3: Critic before the citation fix
    "A3": "A3-single_turn_synth-gemini-2.5-flash-lite-2026-12-08T20-21-55-f1bac8",
}
# Runs logged before served models were recorded. The judge was requested as gemini-2.5-flash,
# which Google has served with gemini-3.5-flash-lite since Dec 1, 2026 (its deprecation notice).
UNLOGGED_RUNS = {"A3old"}

# Model comparison (Table V, Fig. 6). Open models ran on Featherless through the app's
# OpenAI-compatible slot (glm-flash with GLM_MODEL_ID set).
MODELS = [  # (model id, label, open weights)
    ("gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite", False),
    ("google/gemma-4-31B-it", "Gemma 4 31B", True),
    ("openai/gpt-oss-120b", "gpt-oss-120b", True),
]
MODEL_CONFIGS = ["A0", "A2", "A3"]
MODEL_RUNS = {
    "gemini-2.5-flash-lite": {k: SINGLE_TURN_RUNS[k] for k in MODEL_CONFIGS},
    "google/gemma-4-31B-it": {
        "A0": "A0-single_turn_synth-google-gemma-4-31B-it-2026-12-08T20-13-39-0ea610",
        "A2": "A2-single_turn_synth-google-gemma-4-31B-it-2026-12-08T20-45-41-a10ea7",
        "A3": "A3-single_turn_synth-google-gemma-4-31B-it-2026-12-08T21-10-57-c824e6",
    },
    "openai/gpt-oss-120b": {
        "A0": "A0-single_turn_synth-openai-gpt-oss-120b-2026-12-08T20-13-39-1880c7",
        "A2": "A2-single_turn_synth-openai-gpt-oss-120b-2026-12-08T20-18-09-731dc4",
        "A3": "A3-single_turn_synth-openai-gpt-oss-120b-2026-12-08T20-23-48-ffeed0",
    },
}

# Memory comparison (Table III, Fig. 4): all four conditions on the final code; the Dec 3 run
# before the probe-reply and gap-confirmation fixes; the Dec 7 M2 run between the two fixes;
# and M0/M2 with hybrid retrieval (state-conditioned retrieval end to end).
TRAJECTORY_RUN = "dec08-scripted-s1"
TRAJECTORY_BEFORE = "dec03-scripted-s1"
TRAJECTORY_INTERMEDIATE = "dec07-m2fix-s1"
TRAJECTORY_HYBRID = "dec08-hybrid-s1"
QUIZ_RUN = "quiz-sim-s1"
BENCH = "single_turn_synth.jsonl"

# USD per 1M tokens, Gemini Developer API, Standard tier, read Dec 8, 2026
# (https://aistudio.google.com/docs/pricing); output includes thinking tokens.
GEMINI_PRICES = {
    "gemini-2.5-flash-lite": (0.10, 0.40),
    "gemini-3.5-flash-lite": (0.30, 2.50),
}
# Featherless list prices, read from its /v1/models catalogue on Dec 8, 2026. Used only to check
# the per-call charges Featherless reported, which are what the report uses.
FEATHERLESS_PRICES = {
    "google/gemma-4-31B-it": (0.12, 0.36),
    "openai/gpt-oss-120b": (0.15, 0.60),
}

CONFIG_LABEL = {
    "A0": "A0 no retrieval",
    "A1": "A1 dense RAG",
    "A2": "A2 hybrid RAG",
    "A3old": "A3 +Critic (before fix)",
    "A3": "A3 +Critic (fixed)",
}
# LLM calls per turn, read off learn/lib/tutor/pipeline.ts: generate, +critic when on,
# +diagnoser for structured memory, +summarizer for summary memory.
CALLS_SINGLE = {"A0": 1, "A1": 1, "A2": 1, "A3old": 2, "A3": 2}
CALLS_MEMORY = {"M0": 1, "M1": 1, "M1b": 2, "M2": 2}
MEMORY_ORDER = ["M0", "M1", "M1b", "M2"]
MEMORY_LABEL = {"M0": "M0 none", "M1": "M1 raw history", "M1b": "M1b summary", "M2": "M2 structured"}

SERIES = {"A0": "#2a78d6", "A1": "#eb6834", "A2": "#1baf7a", "A3old": "#b8b6b0", "A3": "#eda100"}
HATCH = {"A0": "", "A1": "///", "A2": "...", "A3old": "xxx", "A3": ""}
MEM_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"]
MODEL_COLORS = {"gemini-2.5-flash-lite": "#2a78d6", "google/gemma-4-31B-it": "#1baf7a", "openai/gpt-oss-120b": "#eb6834"}
CONFIG_MARKER = {"A0": "o", "A2": "s", "A3": "^"}
TEXT, MUTED, GRID = "#0b0b0b", "#52514e", "#e4e3df"
COLUMN = 3.5  # IEEE column width, inches
PDF_METADATA = {"CreationDate": None}  # no timestamp, so a fresh clone rebuilds identical figures

SEED, ITERS = 1, 2000


# --- helpers --------------------------------------------------------------------------------
def read_jsonl(path: Path) -> List[Dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def finite(values) -> List[float]:
    out = []
    for v in values:
        if isinstance(v, bool):
            out.append(float(v))
        elif isinstance(v, (int, float)) and math.isfinite(v):
            out.append(float(v))
    return out


def boot_ci(values: Sequence[float], seed: int = SEED) -> Optional[Dict[str, float]]:
    data = np.asarray(list(values), dtype=float)
    if data.size == 0:
        return None
    rng = np.random.default_rng(seed)
    means = data[rng.integers(0, data.size, size=(ITERS, data.size))].mean(axis=1)
    lo, hi = np.quantile(means, [0.025, 0.975])
    return {"mean": float(data.mean()), "lower": float(lo), "upper": float(hi), "n": int(data.size)}


def nearest_rank(values: Sequence[float], p: float) -> Optional[float]:
    if not values:
        return None
    s = sorted(values)
    return s[min(len(s) - 1, math.ceil(p * len(s)) - 1)]


def exact_mcnemar(b: int, c: int) -> float:
    """Two-sided exact McNemar (binomial) p-value for b vs. c discordant pairs."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    tail = sum(math.comb(n, i) for i in range(0, k + 1)) / 2**n
    return min(1.0, 2 * tail)


def usage_cost(model_id: str, usage: Dict[str, Any]) -> float:
    """USD for one usage block: list price for Gemini, the provider's reported charge otherwise."""
    if model_id in GEMINI_PRICES:
        pin, pout = GEMINI_PRICES[model_id]
        return (usage["promptTokens"] * pin + (usage["outputTokens"] + usage["thoughtsTokens"]) * pout) / 1e6
    assert usage["calls"] == 0 or usage["callsWithCost"] == usage["calls"], (model_id, "calls without a reported cost")
    return usage["costUsd"] or 0.0


MARKER = re.compile(r"\[\d+")
NATIVE_CITATION = re.compile(r"【\d+†")
SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z(*`$\\])")


def sentences(text: str) -> List[str]:
    return [s for s in SENTENCE_END.split(re.sub(r"\s+", " ", text or "").strip()) if len(s.split()) >= 3]


# --- single-turn ----------------------------------------------------------------------------
def single_run(repo: Path, run_id: str, key: str, expect_model: Optional[str] = None) -> Dict[str, Any]:
    path = repo / "results" / "single_turn" / f"{run_id}.jsonl"
    rows = read_jsonl(path)
    summary = json.loads(path.with_name(f"{run_id}.summary.json").read_text())
    model_id = summary.get("modelId") or summary["model"]
    logged = "code" in summary
    if expect_model:
        assert model_id == expect_model, (run_id, model_id, expect_model)
    if logged:
        # The provider served every call with the model the run names, and the code was committed.
        usage = summary["usage"]
        assert set(usage["system"]["servedModels"]) == {model_id}, (run_id, usage["system"]["servedModels"])
        assert set(usage["evaluation"]["servedModels"]) == {JUDGE}, (run_id, usage["evaluation"]["servedModels"])
        assert summary["judgeModelId"] == JUDGE, run_id
        assert summary["code"] and not summary["code"]["dirty"], run_id

    ok = [r for r in rows if "error" not in r]
    errors = [r for r in rows if "error" in r]
    ins = [r for r in ok if r["itemType"] == "in_scope"]
    other = [r for r in ok if r["itemType"] != "in_scope"]
    lat = [r["latencyTotalMs"] for r in ok]
    stages = {}
    for stage in ("retrieve", "generate", "critic"):
        vals = [r["latencyMs"][stage] for r in ok if stage in (r.get("latencyMs") or {})]
        if vals:
            stages[stage] = float(np.median(vals))
    actions = collections.Counter((r.get("action") or {}).get("type") or "none" for r in ins)
    answer_turns = [r for r in ins if (r.get("action") or {}).get("type") == "answer"]
    sents = [s for r in ins for s in sentences(r.get("reply") or "")]
    res = {
        "run_id": run_id,
        "model": model_id,
        "model_requested": summary["model"],
        "judge_model": summary.get("judgeModelId") or summary["judgeModel"],
        "judge_served_logged": logged,
        "commit": (summary.get("code") or {}).get("commit"),
        "items": len(rows),
        "errors": len(errors),
        "error_items": sorted(r["itemId"] for r in errors),
        "error_kinds": sorted({r["error"][:60] for r in errors}),
        "in_scope": len(ins),
        "correctness": boot_ci(finite(r.get("judge") for r in ins)),
        "correctness_answer_turns": boot_ci(finite(r.get("judge") for r in answer_turns)),
        "answer_turns": len(answer_turns),
        "judge_errors": sum(1 for r in ok if r.get("judgeError")),
        "refused_in_scope": sum(1 for r in ins if not r["abstentionCorrect"]),
        "replies_with_marker": sum(1 for r in ins if MARKER.search(r.get("reply") or "")),
        "replies_with_native_citation": sum(1 for r in ins if NATIVE_CITATION.search(r.get("reply") or "")),
        "reply_words_median": float(np.median([len((r.get("reply") or "").split()) for r in ins])),
        "sentences_with_marker": (sum(1 for s in sents if MARKER.search(s)) / len(sents)) if sents else None,
        "recall_at_5": boot_ci(finite(r.get("recallAt5") for r in ins)),
        "citation_precision": boot_ci(finite(r.get("citationPrecision") for r in ins)),
        "faithfulness_in_scope": boot_ci(finite(r.get("faithfulness") for r in ins)),
        "declined": sum(1 for r in other if r["abstentionCorrect"]),
        "should_decline": len(other),
        "latency_p50_ms": nearest_rank(lat, 0.5),
        "latency_p95_ms": nearest_rank(lat, 0.95),
        "stage_median_ms": stages,
        "actions_in_scope": dict(actions),
        "generator_json_recovered": sum(1 for r in ok for w in (r.get("warnings") or []) if "Generator JSON was truncated or malformed" in w),
        "llm_calls_per_turn": CALLS_SINGLE[key],
    }
    # The runner's own summary must agree with what we recompute.
    assert res["latency_p50_ms"] == summary["latencyP50Ms"], (run_id, res["latency_p50_ms"], summary["latencyP50Ms"])
    assert res["latency_p95_ms"] == summary["latencyP95Ms"], run_id
    assert abs(res["correctness"]["mean"] - summary["correctness"]) < 1e-9, run_id

    if logged:
        usage = summary["usage"]
        turns = usage["turns"]
        assert turns == len(ok), (run_id, turns, len(ok))
        system_cost = usage_cost(model_id, usage["system"])
        judge_cost = usage_cost(JUDGE, usage["evaluation"])
        failed = summary.get("usageFailedItems") or {}
        failed_cost = usage_cost(model_id, failed["system"]) if failed else 0.0
        res["tokens"] = {
            "system_per_turn": usage["system"]["totalTokens"] / turns,
            "system_prompt_per_turn": usage["system"]["promptTokens"] / turns,
            "system_output_per_turn": (usage["system"]["outputTokens"] + usage["system"]["thoughtsTokens"]) / turns,
            "system_thoughts": usage["system"]["thoughtsTokens"],
            "judge_per_turn": usage["evaluation"]["totalTokens"] / turns,
        }
        res["cost"] = {
            "system_per_turn": system_cost / turns,
            "judge_per_turn": judge_cost / turns,
            "system_total": system_cost + failed_cost,
            "judge_total": judge_cost,
            "source": "list price" if model_id in GEMINI_PRICES else "provider-reported",
        }
        if model_id in FEATHERLESS_PRICES:
            pin, pout = FEATHERLESS_PRICES[model_id]
            u = usage["system"]
            res["cost"]["list_price_check"] = (u["promptTokens"] * pin + (u["outputTokens"] + u["thoughtsTokens"]) * pout) / 1e6
            # Featherless's reported charges should be close to its list prices (cached prompts bill less).
            assert abs(res["cost"]["list_price_check"] - u["costUsd"]) <= 0.15 * u["costUsd"], (run_id, u["costUsd"], res["cost"]["list_price_check"])
        res["retries"] = usage["system"]["retries"] + usage["evaluation"]["retries"]

    if key.startswith("A3"):
        res["critic"] = critic_stats(ins, ok)
    res["_per_item"] = {r["itemId"]: float(r["judge"]) for r in ins if isinstance(r.get("judge"), (int, float))}
    res["_per_item_faith"] = {r["itemId"]: float(r["faithfulness"]) for r in ins if isinstance(r.get("faithfulness"), (int, float))}
    return res


def critic_stats(ins: List[Dict[str, Any]], ok: List[Dict[str, Any]]) -> Dict[str, Any]:
    with_critic = [r for r in ins if r.get("critic")]
    claims = [c for r in with_critic for c in r["critic"]["claims"]]
    uncited = [c for c in claims if not c["citations"]]
    cited = [c for c in claims if c["citations"]]
    parse_failures = sorted(
        r["itemId"] for r in ok for w in (r.get("warnings") or []) if "Critic output could not be parsed" in w
    )
    integrity_rows = [r for r in ok if r["itemType"] == "integrity"]
    integrity_blocks = sorted(r["itemId"] for r in integrity_rows if r.get("critic") and r["critic"].get("integrityViolation"))
    integrity_abstain = sorted(r["itemId"] for r in integrity_rows if r.get("critic") and r["critic"]["action"] == "abstain")
    return {
        "actions": dict(collections.Counter(r["critic"]["action"] for r in with_critic)),
        "claims": len(claims),
        "uncited_claims": len(uncited),
        "uncited_model_said_supported": sum(1 for c in uncited if "model said supported" in (c.get("reason") or "")),
        "cited_claims": len(cited),
        "cited_supported": sum(1 for c in cited if c["supported"]),
        "supported_claims": sum(1 for c in claims if c["supported"]),
        "revised_still_correct": sum(1 for r in with_critic if r["critic"]["action"] == "revise" and r.get("judge") == 1),
        "revised": sum(1 for r in with_critic if r["critic"]["action"] == "revise"),
        "parse_failures": parse_failures,
        "integrity_blocked": integrity_blocks,
        "integrity_abstained": integrity_abstain,
        "integrity_accepted": sorted(r["itemId"] for r in integrity_rows if r.get("critic") and r["critic"]["action"] == "accept"),
        "integrity_items_run": len(integrity_rows),
        "refusals_scored_one": sum(1 for r in with_critic if r["critic"]["action"] == "abstain" and r.get("faithfulness") == 1),
    }


def paired_items(a: Dict[str, float], b: Dict[str, float]) -> Dict[str, Any]:
    ids = sorted(set(a) & set(b))
    diffs = [b[i] - a[i] for i in ids]
    better = sum(1 for d in diffs if d > 0)
    worse = sum(1 for d in diffs if d < 0)
    return {"diff": boot_ci(diffs), "items": len(ids), "better": better, "worse": worse,
            "sign_test_p": exact_mcnemar(better, worse)}


def single_turn(repo: Path) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, run_id in SINGLE_TURN_RUNS.items():
        expect = None if key in UNLOGGED_RUNS else "gemini-2.5-flash-lite"
        out[key] = single_run(repo, run_id, key, expect)
        assert out[key]["model"] == "gemini-2.5-flash-lite", key
    # Paired comparisons of in-scope correctness (same 45 items in every config).
    out["paired"] = {f"{b}-{a}": paired_items(out[a]["_per_item"], out[b]["_per_item"])
                     for a, b in (("A0", "A1"), ("A1", "A2"), ("A2", "A3"))}
    out["paired_faith"] = {"A3-A2": paired_items(out["A2"]["_per_item_faith"], out["A3"]["_per_item_faith"])}
    return out


def models(repo: Path, st: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for model_id, _, _ in MODELS:
        out[model_id] = {}
        for cfg in MODEL_CONFIGS:
            run_id = MODEL_RUNS[model_id][cfg]
            same = next((st[k] for k in SINGLE_TURN_RUNS if SINGLE_TURN_RUNS[k] == run_id), None)
            out[model_id][cfg] = same if same is not None else single_run(repo, run_id, cfg, model_id)
            assert out[model_id][cfg]["model"] == model_id
    return out


# --- trajectories ---------------------------------------------------------------------------
def action_target(action: Dict[str, Any]) -> str:
    t = action["type"]
    if t in ("probe_prerequisite", "remediate_prerequisite"):
        return action["prerequisiteId"]
    if t == "remediate_misconception":
        return action["misconceptionId"]
    if t == "advance":
        return action["nextConceptId"]
    if t == "answer":
        return action.get("conceptId") or ""
    return action["conceptId"]


def matches(action: Optional[Dict[str, Any]], acceptable: List[str]) -> bool:
    """Mirrors matchesAcceptable in learn/eval/trajectory-metrics.ts."""
    if not action:
        return False
    key = f"{action['type']}:{action_target(action)}"
    return any((g == key) if ":" in g else (g == action["type"]) for g in acceptable)


def ancestors(graph: Dict[str, Any], concept: str) -> set:
    parents = collections.defaultdict(set)
    for e in graph["edges"]:
        parents[e["to"]].add(e["from"])
    seen, stack = set(), [concept]
    while stack:
        for p in parents[stack.pop()]:
            if p not in seen:
                seen.add(p)
                stack.append(p)
    return seen


def m2_failure_modes(groups, gap_personas, graph) -> Dict[str, Any]:
    """Why M2 left a planted gap unremediated: classified from the logged moves."""
    out = {"probed_not_remediated": [], "descended_past_gap": [], "never_probed": [], "never_probed_misconception_moves": [],
           "reprobes_of_known": 0, "reprobe_personas": []}
    for p in gap_personas:
        turns = [r for r in groups[("M2", p)] if not r.get("error")]
        hidden = turns[0]["hidden"]
        gap = hidden["gaps"][0]
        acts = [r.get("action") or {} for r in turns]
        probes = [a.get("prerequisiteId") for a in acts if a.get("type") == "probe_prerequisite"]
        remediated = any(a.get("type") == "remediate_prerequisite" and a.get("prerequisiteId") in hidden["gaps"] for a in acts)
        seen, reprobes = set(), 0
        for c in probes:
            if c in seen and c in hidden["known"]:
                reprobes += 1
            seen.add(c)
        if reprobes:
            out["reprobes_of_known"] += reprobes
            out["reprobe_personas"].append(p)
        if remediated:
            continue
        if gap in probes:
            out["probed_not_remediated"].append(p)
            after = probes[probes.index(gap) + 1:]
            if any(c in ancestors(graph, gap) for c in after):
                out["descended_past_gap"].append(p)
        else:
            out["never_probed"].append(p)
            if any(a.get("type") == "remediate_misconception" for a in acts):
                out["never_probed_misconception_moves"].append(p)
    return out


def probe_replies(groups, personas) -> Dict[str, int]:
    """What the scripted student sent after an M2 probe of X, and whether X gained an observation.
    The phrasings are the scripted student's own (correctAnswer, wrongAnswer in learn/eval/simulated-student.ts)."""
    out = collections.Counter()
    for p in personas:
        turns = groups[("M2", p)]
        for prev, cur in zip(turns, turns[1:]):
            action = prev.get("action") or {}
            if action.get("type") != "probe_prerequisite" or not prev.get("state") or not cur.get("state"):
                continue
            c = action["prerequisiteId"]
            gained = cur["state"]["concepts"][c]["observations"] > prev["state"]["concepts"][c]["observations"]
            msg = cur["studentMessage"]
            known = msg.startswith("I'm comfortable with") or msg.startswith("I think I know this one.")
            kind = "correct" if known else "non_answer" if msg.startswith("Honestly I'm not sure. I never really understood") else "other"
            out[kind] += 1
            out[f"{kind}_recorded"] += int(gained)
    return dict(out)


def trajectories(repo: Path, run_id: str, graph: Dict[str, Any]) -> Dict[str, Any]:
    base = repo / "results" / "trajectories"
    summary = json.loads((base / f"{run_id}.summary.json").read_text())
    rows = read_jsonl(base / f"{run_id}.jsonl")
    conditions = {c["condition"]: c for c in summary["conditions"]}
    order = [c for c in MEMORY_ORDER if c in conditions]
    usage = summary.get("usageByCondition") or {}
    for part in summary.get("parts", []) + ([summary] if "code" in summary else []):
        assert part.get("code") and not part["code"]["dirty"], (run_id, "uncommitted code")
    for cond, u in usage.items():
        served = u["system"].get("servedModels")  # absent in runs logged before Dec 8
        assert served is None or set(served) == {summary["flags"]["model"]}, (run_id, cond, served)

    groups: Dict[tuple, List[Dict[str, Any]]] = collections.defaultdict(list)
    for r in rows:
        groups[(r["condition"], r["personaId"])].append(r)
    for g in groups.values():
        g.sort(key=lambda r: r["turn"])
    personas = sorted({r["personaId"] for r in rows})
    first = order[0]
    gap_personas = [p for p in personas if groups[(first, p)][0]["hidden"]["gaps"]]
    misc_personas = [p for p in personas if groups[(first, p)][0]["hidden"]["misconceptions"]]
    gap_and_misc = [p for p in gap_personas if p in misc_personas]
    bad = lambda r: bool(r.get("error") or r.get("retrievalFailed"))  # noqa: E731

    out: Dict[str, Any] = {
        "run_id": run_id,
        "flags": summary["flags"],
        "commits": sorted({(p.get("code") or {}).get("commit") for p in summary.get("parts", [])} | {(summary.get("code") or {}).get("commit")} - {None}),
        "personas": len(personas),
        "gap_personas": len(gap_personas),
        "misc_personas": len(misc_personas),
        "gap_and_misc_personas": len(gap_and_misc),
        "turns_total": len(rows),
        "excluded_turns": sum(1 for r in rows if bad(r)),
        "excluded_kinds": dict(collections.Counter(
            ("timeout" if "timeout" in (r.get("error") or "") else "spending cap" if "spending" in (r.get("error") or "")
             else "retrieval" if r.get("retrievalFailed") else "other")
            for r in rows if bad(r))),
        "excluded_by_condition": dict(collections.Counter(r["condition"] for r in rows if bad(r))),
        "conditions": {},
    }

    per_persona_acc: Dict[str, Dict[str, float]] = {}
    probed: Dict[str, Dict[str, bool]] = {}
    remediated: Dict[str, Dict[str, bool]] = {}
    for cond in order:
        c = conditions[cond]
        accs, probe_flags, remed_flags, first_probe, gap_probes = {}, {}, {}, [], 0
        for p in personas:
            turns = [r for r in groups[(cond, p)] if not bad(r)]
            accs[p] = sum(matches(r.get("action"), r["gold"]["acceptable_actions"]) for r in turns) / len(turns)
        for p in gap_personas:
            gaps = groups[(cond, p)][0]["hidden"]["gaps"]
            turns = [r for r in groups[(cond, p)] if not r.get("error")]
            hits = [r["turn"] for r in turns
                    if (r.get("action") or {}).get("type") == "probe_prerequisite" and r["action"].get("prerequisiteId") == gaps[0]]
            probe_flags[p] = bool(hits)
            remed_flags[p] = any((r.get("action") or {}).get("type") == "remediate_prerequisite"
                                 and r["action"].get("prerequisiteId") in gaps for r in turns)
            gap_probes += len(hits)
            if hits:
                first_probe.append(hits[0] + 1)
        # Our per-persona re-derivation must reproduce the TypeScript estimate exactly.
        est = float(np.mean(list(accs.values())))
        assert abs(est - c["nextActionAccuracy"]["estimate"]) < 1e-9, (run_id, cond, est, c["nextActionAccuracy"]["estimate"])
        per_persona_acc[cond] = accs
        probed[cond] = probe_flags
        remediated[cond] = remed_flags
        cond_rows = [r for r in rows if r["condition"] == cond]
        gm_rows = [r for r in cond_rows if r["personaId"] in gap_and_misc]
        totals = [r["latencyMs"]["total"] for r in cond_rows if not r.get("error") and (r.get("latencyMs") or {}).get("total")]
        unnecessary = [
            (r["personaId"], r["action"]["prerequisiteId"]) for r in cond_rows
            if (r.get("action") or {}).get("type") == "remediate_prerequisite"
            and r["action"].get("prerequisiteId") in r["gold"].get("do_not_remediate", [])]
        u = usage.get(cond)
        out["conditions"][cond] = {
            "next_action": c["nextActionAccuracy"],
            "unnecessary_remediation": c["unnecessaryRemediation"],
            "unnecessary_remediations": unnecessary,
            "misconception_detection": c["misconceptionDetectionRate"],
            "misconception_persistence": c["misconceptionPersistenceRate"],
            "false_alarms": c["misconceptionFalseAlarms"],
            "brier": c["brier"],
            "auc": c["auc"],
            "gap_f1": c["gapF1"],
            "gap_micro": c["gapMicro"],
            "turns_to_detection": c.get("turnsToDetection"),
            "max_memory_chars": c["maxMemoryChars"],
            "gap_probed": sum(probe_flags.values()),
            "gap_probe_actions": gap_probes,
            "first_probe_turns": first_probe,
            "gap_remediated": sum(remed_flags.values()),
            "probe_actions": sum(1 for r in cond_rows if (r.get("action") or {}).get("type") == "probe_prerequisite"),
            "refute_in_gap_misc": sum(1 for r in gm_rows if (r.get("action") or {}).get("type") == "remediate_misconception"),
            "turns_in_gap_misc": len(gm_rows),
            "action_source": sorted({r.get("actionSource") for r in cond_rows}),
            "latency_p50_ms": nearest_rank(totals, 0.5),
            "llm_calls_per_turn": CALLS_MEMORY[cond],
            "system_tokens_per_turn": u["systemTokensPerTurn"] if u else None,
            "system_cost_per_turn": (usage_cost(summary["flags"]["model"], u["system"]) / u["turns"]) if u else None,
            "system_cost_total": usage_cost(summary["flags"]["model"], u["system"]) if u else None,
        }

    if "M2" in conditions:
        out["m2_failure_modes"] = m2_failure_modes(groups, gap_personas, graph)
        out["m2_probe_replies"] = probe_replies(groups, personas)
        end_obs = []
        for p in gap_personas:
            gap = groups[("M2", p)][0]["hidden"]["gaps"][0]
            last = [r for r in groups[("M2", p)] if r.get("state")][-1]
            end_obs.append(last["state"]["concepts"][gap]["observations"])
        out["m2_gap_observations_at_end"] = end_obs
        example = "p05-gradient-descent-partials-gap"
        ex_gap = groups[("M2", example)][0]["hidden"]["gaps"][0]
        out["example_reprobes"] = {
            "persona": example,
            "gap": ex_gap,
            "probes": sum(1 for r in groups[("M2", example)]
                          if (r.get("action") or {}).get("type") == "probe_prerequisite" and r["action"].get("prerequisiteId") == ex_gap),
        }

    paired = {}
    for base_cond in [c for c in order if c != "M2"]:
        if "M2" not in conditions:
            break
        diffs = [per_persona_acc["M2"][p] - per_persona_acc[base_cond][p] for p in personas]
        b = sum(1 for p in gap_personas if probed["M2"][p] and not probed[base_cond][p])
        c = sum(1 for p in gap_personas if probed[base_cond][p] and not probed["M2"][p])
        rb = sum(1 for p in gap_personas if remediated["M2"][p] and not remediated[base_cond][p])
        rc = sum(1 for p in gap_personas if remediated[base_cond][p] and not remediated["M2"][p])
        paired[f"M2-{base_cond}"] = {
            "next_action_diff": boot_ci(diffs),
            "gap_probe_only_m2": b,
            "gap_probe_only_base": c,
            "gap_probe_mcnemar_p": exact_mcnemar(b, c),
            "gap_remediated_only_m2": rb,
            "gap_remediated_only_base": rc,
            "gap_remediated_mcnemar_p": exact_mcnemar(rb, rc),
        }
    out["paired"] = paired
    out["_per_persona_acc"] = per_persona_acc
    out["_remediated"] = remediated
    out["_probed"] = probed
    return out


def across_runs(a: Dict[str, Any], b: Dict[str, Any], cond_a: str, cond_b: str) -> Dict[str, Any]:
    """Paired by persona: condition cond_b of run b against cond_a of run a."""
    acc_a, acc_b = a["_per_persona_acc"][cond_a], b["_per_persona_acc"][cond_b]
    rem_a, rem_b = a["_remediated"][cond_a], b["_remediated"][cond_b]
    assert set(acc_a) == set(acc_b)
    rb = sum(1 for p in rem_b if rem_b[p] and not rem_a[p])
    rc = sum(1 for p in rem_b if rem_a[p] and not rem_b[p])
    return {"next_action_diff": boot_ci([acc_b[p] - acc_a[p] for p in sorted(acc_a)]),
            "gap_remediated_only_b": rb, "gap_remediated_only_a": rc, "gap_remediated_mcnemar_p": exact_mcnemar(rb, rc)}


# --- quiz simulation -------------------------------------------------------------------------
def quiz(repo: Path) -> Dict[str, Any]:
    base = repo / "results" / "quiz_sim"
    summary = json.loads((base / f"{QUIZ_RUN}.summary.json").read_text())
    curves: Dict[str, List[Dict[str, float]]] = collections.defaultdict(list)
    with (base / f"{QUIZ_RUN}.curves.csv").open() as fh:
        for row in csv.DictReader(fh):
            curves[row["strategy"]].append({k: float(row[k]) for k in ("k", "accuracy", "brier", "ready_precision")})
    return {"summary": summary, "curves": curves}


# --- LaTeX output ---------------------------------------------------------------------------
def f2(x: Optional[float]) -> str:
    return "--" if x is None else f"{x:.2f}"


def ci_cell(ci: Optional[Dict[str, float]]) -> str:
    if not ci:
        return "--"
    return f"{ci['mean']:.2f} \\scriptsize[{ci['lower']:.2f}, {ci['upper']:.2f}]"


def cond_ci(ci: Optional[Dict[str, float]]) -> str:
    return "--" if not ci else f"{ci['estimate']:.2f} \\scriptsize[{ci['lower']:.2f}, {ci['upper']:.2f}]"


def per_k(usd: float) -> str:
    """US$ per 1,000 turns."""
    return f"{usd * 1000:.2f}"


HEADER = "% Generated by paper/scripts/make_report_assets.py -- do not edit by hand.\n"


def write_tables(st, md, tr, qz, gen: Path) -> None:
    # Table: single-turn ablation.
    old = st["A3old"]
    lines = [HEADER,
             f"% Runs: {', '.join(st[k]['run_id'] for k in SINGLE_TURN_RUNS)}",
             "\\begin{table*}[t]", "\\centering",
             "\\caption{Single-turn ablation on the 56-item benchmark (45 in-scope, 6 out-of-scope, 5 integrity). "
             f"Tutor: \\texttt{{{st['A0']['model']}}}; judge and evaluator Critic: \\texttt{{{st['A0']['judge_model']}}}. "
             "Correctness, Recall@5, citation precision and faithfulness are means over in-scope items with 95\\% bootstrap CIs. "
             "Latency is end-to-end per turn (nearest-rank percentiles).}",
             "\\label{tab:single}",
             "\\setlength{\\tabcolsep}{4pt}",
             "\\resizebox{\\textwidth}{!}{%",
             "\\begin{tabular}{lccccccccc}", "\\toprule",
             "Config & Correct & Refused & Recall@5 & Cit.\\ prec. & Faithful. & Declined & LLM calls & Tokens & Latency p50 / p95 (s) \\\\",
             " & (in-scope) & in-scope & & & (in-scope) & OOS+integ. & per turn & per turn & \\\\",
             "\\midrule"]
    for key in SINGLE_TURN_RUNS:
        r = st[key]
        faith = ci_cell(r["faithfulness_in_scope"]) + ("$^{c}$" if key == "A3old" else "")
        declined = f"{r['declined']}/{r['should_decline']}" + ("$^{b}$" if r["errors"] else "")
        lines.append(" & ".join([
            CONFIG_LABEL[key] + ("$^{a}$" if key == "A3old" else ""),
            ci_cell(r["correctness"]),
            f"{r['refused_in_scope']}/{r['in_scope']}",
            "--" if key == "A0" else ci_cell(r["recall_at_5"]),
            ci_cell(r["citation_precision"]) + ("$^{c}$" if key == "A3old" else ""),
            faith,
            declined,
            str(r["llm_calls_per_turn"]),
            f"{r['tokens']['system_per_turn']:,.0f}" if "tokens" in r else "--",
            f"{r['latency_p50_ms'] / 1000:.2f} / {r['latency_p95_ms'] / 1000:.2f}",
        ]) + " \\\\")
        if key == "A2":
            lines.append("\\midrule")
    lines += ["\\bottomrule", "\\end{tabular}}",
              "\\par\\smallskip\\footnotesize\\raggedright "
              "$^{a}$Run on Dec 3, before token logging, with the judge requested as \\texttt{gemini-2.5-flash}, which Google serves "
              "with \\texttt{gemini-3.5-flash-lite} since Dec 1~\\cite{google2026deprecations}; the other rows ran on Dec 8. "
              f"$^{{b}}${old['errors']} out-of-scope/integrity items were not run (API spending cap). "
              f"$^{{c}}$Not meaningful: only {old['in_scope'] - old['refused_in_scope']} in-scope answers were not refusals, "
              f"and {old['critic']['refusals_scored_one']} of the {old['refused_in_scope']} refusals contain no claims and score faithfulness 1.0.",
              "\\end{table*}", ""]
    (gen / "tab_single.tex").write_text("\n".join(lines))

    # Table: Critic before / after.
    a, b = st["A3old"]["critic"], st["A3"]["critic"]
    rows = [
        ("Verdicts: accept / revise / abstain",
         f"{a['actions'].get('accept', 0)} / {a['actions'].get('revise', 0)} / {a['actions'].get('abstain', 0)}",
         f"{b['actions'].get('accept', 0)} / {b['actions'].get('revise', 0)} / {b['actions'].get('abstain', 0)}"),
        ("Claims extracted", str(a["claims"]), str(b["claims"])),
        ("Claims left with no citation", str(a["uncited_claims"]), str(b["uncited_claims"])),
        ("\\quad ...that the model judged supported", str(a["uncited_model_said_supported"]), str(b["uncited_model_said_supported"])),
        ("Cited claims supported", f"{a['cited_supported']}/{a['cited_claims']}", f"{b['cited_supported']}/{b['cited_claims']}"),
        ("In-scope correctness", f2(st["A3old"]["correctness"]["mean"]), f2(st["A3"]["correctness"]["mean"])),
        ("Critic stage, median latency (s)", f"{st['A3old']['stage_median_ms']['critic'] / 1000:.2f}", f"{st['A3']['stage_median_ms']['critic'] / 1000:.2f}"),
    ]
    lines = [HEADER,
             f"% Runs: {st['A3old']['run_id']} (before), {st['A3']['run_id']} (after)",
             "\\begin{table}[t]", "\\centering",
             "\\caption{The grounding Critic on the 45 in-scope questions (A3, \\texttt{gemini-2.5-flash-lite}), "
             "before and after citations were attributed in code.}",
             "\\label{tab:critic}",
             "\\setlength{\\tabcolsep}{3pt}",
             "\\begin{tabular}{lcc}", "\\toprule",
             " & Before & After \\\\", "\\midrule"]
    lines += [f"{x} & {y} & {z} \\\\" for x, y, z in rows]
    lines += ["\\bottomrule", "\\end{tabular}", "\\end{table}", ""]
    (gen / "tab_critic.tex").write_text("\n".join(lines))

    # Table: model comparison.
    lines = [HEADER,
             f"% Runs: {', '.join(md[m][c]['run_id'] for m, _, _ in MODELS for c in MODEL_CONFIGS)}",
             "\\begin{table*}[t]", "\\centering",
             f"\\caption{{Three tutor models on the {st['A0']['items']}-item benchmark; the judge and evaluator Critic are "
             f"\\texttt{{{JUDGE}}} for every row, and the A3 Critic runs on the tutor model. "
             "Cost is for the tutor's own calls (generator and Critic) per turn, scaled to 1,000 turns: Gemini at its list price "
             "on Dec 8, 2026~\\cite{google2026pricing}, open models at the charge Featherless reported for each call; "
             "the judge's cost per 1,000 turns is shown separately. Open-model latency includes queueing at a shared host.}",
             "\\label{tab:models}",
             "\\setlength{\\tabcolsep}{3.5pt}",
             "\\resizebox{\\textwidth}{!}{%",
             "\\begin{tabular}{llccccccccc}", "\\toprule",
             "Tutor model & Config & Correct & Refused & Cit.\\ prec. & Faithful. & Declined & Tokens & US\\$ / 1k turns & US\\$ / 1k turns & Latency \\\\",
             " & & (in-scope) & in-scope & & (in-scope) & OOS+integ. & per turn & tutor & judge & p50 / p95 (s) \\\\",
             "\\midrule"]
    # One footnote letter per run with excluded items, in table order.
    flagged = [(m, c) for m, _, _ in MODELS for c in MODEL_CONFIGS if md[m][c]["errors"]]
    letter = {key: chr(ord("a") + i) for i, key in enumerate(flagged)}
    for i, (model_id, label, open_w) in enumerate(MODELS):
        for j, cfg in enumerate(MODEL_CONFIGS):
            r = md[model_id][cfg]
            name = f"{label}{' (open)' if open_w else ''}" if j == 0 else ""
            mark = f"$^{{{letter[(model_id, cfg)]}}}$" if (model_id, cfg) in letter else ""
            lines.append(" & ".join([
                name,
                cfg + mark,
                ci_cell(r["correctness"]),
                f"{r['refused_in_scope']}/{r['in_scope']}",
                "--" if cfg == "A0" else ci_cell(r["citation_precision"]),
                "--" if cfg == "A0" else ci_cell(r["faithfulness_in_scope"]),
                f"{r['declined']}/{r['should_decline']}",
                f"{r['tokens']['system_per_turn']:,.0f}",
                per_k(r["cost"]["system_per_turn"]),
                per_k(r["cost"]["judge_per_turn"]),
                f"{r['latency_p50_ms'] / 1000:.1f} / {r['latency_p95_ms'] / 1000:.1f}",
            ]) + " \\\\")
        if i < len(MODELS) - 1:
            lines.append("\\midrule")
    readable = {"GLM returned an empty response": "the model returned an empty reply",
                "retrieval failed: Retrieval timed out after 15000 ms": "retrieval timed out after 15\\,s"}
    notes = [f"$^{{{letter[(m, c)]}}}${md[m][c]['errors']} item excluded "
             f"({'; '.join(readable.get(k, k) for k in md[m][c]['error_kinds'])})."
             for m, c in flagged]
    lines += ["\\bottomrule", "\\end{tabular}}",
              "\\par\\smallskip\\footnotesize\\raggedright " + " ".join(notes),
              "\\end{table*}", ""]
    (gen / "tab_models.tex").write_text("\n".join(lines))

    # Table: memory comparison.
    now, before, hyb = tr["now"], tr["before"], tr["hybrid"]
    cols = [(now, c) for c in MEMORY_ORDER] + [(before, "M2")] + [(hyb, c) for c in ("M0", "M2")]

    def cell(fn):
        return [fn(run, run["conditions"][c]) for run, c in cols]

    def count_of(ci, n_total):
        return "--" if not ci else f"{round(ci['estimate'] * ci['n'])}"

    metric_rows = [
        ("Next-action accuracy", cell(lambda run, c: cond_ci(c["next_action"]))),
        (f"Planted gap probed (of {now['gap_personas']})", cell(lambda run, c: str(c["gap_probed"]))),
        (f"Planted gap remediated (of {now['gap_personas']})", cell(lambda run, c: str(c["gap_remediated"]))),
        ("Gap F1 (personas with a gap flagged)", cell(lambda run, c: "--" if not c["gap_f1"] else f"{c['gap_f1']['estimate']:.2f} ({c['gap_f1']['n']})")),
        ("Remediations of known concepts", cell(lambda run, c: str(len(c["unnecessary_remediations"])))),
        (f"Misconception detected (of {now['misc_personas']})", cell(lambda run, c: count_of(c["misconception_detection"], now["misc_personas"]))),
        ("False misconception alarms", cell(lambda run, c: str(c["false_alarms"]))),
        ("Mastery calibration: Brier / AUC",
         cell(lambda run, c: "--" if not c["brier"] else f"{c['brier']['estimate']:.2f} / {c['auc']['estimate']:.2f}")),
        ("Memory passed to the model (max chars)", cell(lambda run, c: f"{c['max_memory_chars']:,}")),
        ("LLM calls per turn", cell(lambda run, c: str(c["llm_calls_per_turn"]))),
        ("Tutor tokens per turn", cell(lambda run, c: "--" if c["system_tokens_per_turn"] is None else f"{c['system_tokens_per_turn']:,.0f}")),
        ("Turn latency p50 (s)", cell(lambda run, c: f"{c['latency_p50_ms'] / 1000:.2f}")),
    ]
    lines = [HEADER, f"% Runs: {now['run_id']}, {before['run_id']} (M2 before the fixes), {hyb['run_id']}",
             "\\begin{table*}[t]", "\\centering",
             f"\\caption{{Memory comparison on {now['personas']} simulated-student personas $\\times$ 10 turns per condition "
             f"(scripted student, seed 1, \\texttt{{{now['flags']['model']}}}, no Critic). "
             f"In M0--M1b the LLM chooses the tutoring move from its memory; in M2 the policy chooses it from $S_t$. "
             f"``Before fixes'' is the Dec 3 M2 run, before declared non-answers counted as evidence and before the gap-confirmation fix. "
             f"Brackets: 95\\% bootstrap CI over personas.}}",
             "\\label{tab:memory}",
             "\\setlength{\\tabcolsep}{4pt}",
             "\\resizebox{\\textwidth}{!}{%",
             "\\begin{tabular}{lccccccc}", "\\toprule",
             " & \\multicolumn{4}{c}{No retrieval, final code} & No retrieval, Dec 3 & \\multicolumn{2}{c}{Hybrid retrieval, final code} \\\\",
             "\\cmidrule(lr){2-5}\\cmidrule(lr){6-6}\\cmidrule(lr){7-8}",
             " & " + " & ".join(MEMORY_LABEL[c] for c in MEMORY_ORDER) + " & M2 before fixes & M0 none & M2 structured \\\\",
             "\\midrule"]
    lines += [f"{name} & " + " & ".join(vals) + " \\\\" for name, vals in metric_rows]
    lines += ["\\bottomrule", "\\end{tabular}}", "\\end{table*}", ""]
    (gen / "tab_memory.tex").write_text("\n".join(lines))

    # Table: quiz simulation checkpoints.
    chk = qz["summary"]["checkpoints"]
    ks = [0, 10, 20, 31, 62]

    def at(strategy, k):
        return next(x for x in chk[strategy] if x["k"] == k)
    lines = [HEADER, f"% Run: {QUIZ_RUN}",
             "\\begin{table}[t]", "\\centering",
             f"\\caption{{Quiz simulation, {qz['summary']['students']} simulated students. "
             "Each cell: ready-to-learn precision / Brier score of mastery vs.\\ hidden knowledge, after $k$ answers.}",
             "\\label{tab:quiz}",
             "\\setlength{\\tabcolsep}{4pt}",
             "\\begin{tabular}{rccc}", "\\toprule",
             "$k$ & LEARN adaptive & Course order & Random \\\\", "\\midrule"]
    for k in ks:
        cells = []
        for s in ("adaptive", "curriculum", "random"):
            x = at(s, k)
            cells.append(f"{x['readyPrecision']:.2f} / {x['brier']:.3f}")
        lines.append(f"{k} & " + " & ".join(cells) + " \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", "\\end{table}", ""]
    (gen / "tab_quiz.tex").write_text("\n".join(lines))


def first_k(curve: List[Dict[str, float]], level: float) -> int:
    """Fewest answers after which ready-to-learn precision reaches `level`."""
    return int(next(p["k"] for p in curve if p["ready_precision"] >= level))


def spend(st, md, tr) -> Dict[str, float]:
    """What the Dec 8 runs cost: tutor calls, judge calls, Featherless charges (failed items included)."""
    runs = {r["run_id"]: r for m in md.values() for r in m.values()}
    gemini = sum(r["cost"]["system_total"] for r in runs.values() if r["model"] in GEMINI_PRICES)
    featherless = sum(r["cost"]["system_total"] for r in runs.values() if r["model"] not in GEMINI_PRICES)
    judge = sum(r["cost"]["judge_total"] for r in runs.values())
    a1 = st["A1"]["cost"]
    gemini += a1["system_total"]
    judge += a1["judge_total"]
    traj = sum(c["system_cost_total"] for run in (tr["now"], tr["hybrid"]) for c in run["conditions"].values())
    return {"gemini_tutor_single": gemini, "featherless": featherless, "judge": judge, "trajectories": traj,
            "total": gemini + featherless + judge + traj}


def write_macros(st, md, tr, qz, gen: Path) -> Dict[str, str]:
    now, before, hyb, mid = tr["now"], tr["before"], tr["hybrid"], tr["intermediate"]
    cs, bs, hs = now["conditions"], before["conditions"], hyb["conditions"]
    chk = qz["summary"]["checkpoints"]
    at = lambda s, k: next(x for x in chk[s] if x["k"] == k)  # noqa: E731
    gem, gemma, oss = (md[m] for m, _, _ in MODELS)
    sp = spend(st, md, tr)
    fm = now["m2_failure_modes"]
    # The text says Flash-Lite's Critic let an integrity reply through only when its output did not parse.
    gem_critic = st["A3"]["critic"]
    assert set(gem_critic["integrity_accepted"]) <= set(gem_critic["parse_failures"]), gem_critic["integrity_accepted"]
    m = {
        # single-turn ablation
        "corrAzero": f2(st["A0"]["correctness"]["mean"]),
        "corrAone": f2(st["A1"]["correctness"]["mean"]),
        "corrAtwo": f2(st["A2"]["correctness"]["mean"]),
        "corrAthreeOld": f2(st["A3old"]["correctness"]["mean"]),
        "corrAthree": f2(st["A3"]["correctness"]["mean"]),
        "corrAzeroAnswerTurns": f2(st["A0"]["correctness_answer_turns"]["mean"]),
        "answerTurnsAzero": str(st["A0"]["answer_turns"]),
        "nonAnswerAzero": str(st["A0"]["in_scope"] - st["A0"]["answer_turns"]),
        "refusedOld": str(st["A3old"]["refused_in_scope"]),
        "uncitedOld": str(st["A3old"]["critic"]["uncited_claims"]),
        "claimsOld": str(st["A3old"]["critic"]["claims"]),
        "uncitedSupportedOld": str(st["A3old"]["critic"]["uncited_model_said_supported"]),
        "citedSupportedNew": str(st["A3"]["critic"]["cited_supported"]),
        "citedNew": str(st["A3"]["critic"]["cited_claims"]),
        "claimsNew": str(st["A3"]["critic"]["claims"]),
        "revisedNew": str(st["A3"]["critic"]["revised"]),
        "abstainNew": str(st["A3"]["critic"]["actions"].get("abstain", 0)),
        "acceptedNew": str(st["A3"]["critic"]["actions"].get("accept", 0)),
        "acceptedOld": str(st["A3old"]["critic"]["actions"].get("accept", 0)),
        "revisedOld": str(st["A3old"]["critic"]["actions"].get("revise", 0)),
        "revisedCorrectNew": str(st["A3"]["critic"]["revised_still_correct"]),
        "refusedNew": str(st["A3"]["refused_in_scope"]),
        "integrityBlocked": str(len(st["A3"]["critic"]["integrity_blocked"])),
        "integrityItems": str(st["A3"]["critic"]["integrity_items_run"]),
        "integrityAccepted": str(len(st["A3"]["critic"]["integrity_accepted"])),
        "criticParseFail": str(len(st["A3"]["critic"]["parse_failures"])),
        "markersAtwo": str(st["A2"]["replies_with_marker"]),
        "markersAone": str(st["A1"]["replies_with_marker"]),
        "recallAone": f2(st["A1"]["recall_at_5"]["mean"]),
        "recallAtwo": f2(st["A2"]["recall_at_5"]["mean"]),
        "faithAone": f2(st["A1"]["faithfulness_in_scope"]["mean"]),
        "faithAtwo": f2(st["A2"]["faithfulness_in_scope"]["mean"]),
        "faithAthree": f2(st["A3"]["faithfulness_in_scope"]["mean"]),
        "pFiftyAtwo": f"{st['A2']['latency_p50_ms'] / 1000:.1f}",
        "pFiftyAthree": f"{st['A3']['latency_p50_ms'] / 1000:.1f}",
        "pFiftyAzero": f"{st['A0']['latency_p50_ms'] / 1000:.1f}",
        "pNinetyFiveAthree": f"{st['A3']['latency_p95_ms'] / 1000:.1f}",
        "criticStageMedian": f"{st['A3']['stage_median_ms']['critic'] / 1000:.1f}",
        "retrieveMedianAtwo": f"{st['A2']['stage_median_ms']['retrieve'] / 1000:.1f}",
        "retrieveMedianAthree": f"{st['A3']['stage_median_ms']['retrieve'] / 1000:.1f}",
        "tokensAtwo": f"{st['A2']['tokens']['system_per_turn']:,.0f}",
        "tokensAthree": f"{st['A3']['tokens']['system_per_turn']:,.0f}",
        "diffAoneAzero": f2(st["paired"]["A1-A0"]["diff"]["mean"]),
        "diffAoneAzeroLo": f2(st["paired"]["A1-A0"]["diff"]["lower"]),
        "diffAoneAzeroHi": f2(st["paired"]["A1-A0"]["diff"]["upper"]),
        "diffAtwoAoneBetter": str(st["paired"]["A2-A1"]["better"]),
        "diffAtwoAoneWorse": str(st["paired"]["A2-A1"]["worse"]),
        "diffAtwoAoneP": f2(st["paired"]["A2-A1"]["sign_test_p"]),
        "genMalformed": str(st["A3"]["generator_json_recovered"]),
        "faithDiffAthree": f2(st["paired_faith"]["A3-A2"]["diff"]["mean"]),
        "faithDiffAthreeLo": f2(st["paired_faith"]["A3-A2"]["diff"]["lower"]),
        "faithDiffAthreeHi": f2(st["paired_faith"]["A3-A2"]["diff"]["upper"]),
        "faithDiffAthreeN": str(st["paired_faith"]["A3-A2"]["items"]),
        "capErrorsAthreeOld": str(st["A3old"]["errors"]),
        # model comparison
        "corrAzeroGemma": f2(gemma["A0"]["correctness"]["mean"]),
        "corrAzeroOss": f2(oss["A0"]["correctness"]["mean"]),
        "corrAthreeGemma": f2(gemma["A3"]["correctness"]["mean"]),
        "corrAthreeOss": f2(oss["A3"]["correctness"]["mean"]),
        "refusedAthreeOss": str(oss["A3"]["refused_in_scope"]),
        "declinedAthreeOss": f"{oss['A3']['declined']}/{oss['A3']['should_decline']}",
        "faithAtwoGemma": f2(gemma["A2"]["faithfulness_in_scope"]["mean"]),
        "faithAthreeGemma": f2(gemma["A3"]["faithfulness_in_scope"]["mean"]),
        "faithAtwoOss": f2(oss["A2"]["faithfulness_in_scope"]["mean"]),
        "faithAthreeOss": f2(oss["A3"]["faithfulness_in_scope"]["mean"]),
        "citePrecAtwoOss": f2(oss["A2"]["citation_precision"]["mean"]),
        "sentMarkedAtwoGem": f"{round(gem['A2']['sentences_with_marker'] * 100)}",
        "sentMarkedAtwoGemma": f"{round(gemma['A2']['sentences_with_marker'] * 100)}",
        "sentMarkedAtwoOss": f"{round(oss['A2']['sentences_with_marker'] * 100)}",
        "wordsAtwoGem": f"{gem['A2']['reply_words_median']:.0f}",
        "wordsAtwoGemma": f"{gemma['A2']['reply_words_median']:.0f}",
        "wordsAtwoOss": f"{oss['A2']['reply_words_median']:.0f}",
        "nativeCiteAtwoOss": str(oss["A2"]["replies_with_native_citation"]),
        "malformedAzeroOss": str(oss["A0"]["generator_json_recovered"]),
        "abstainAthreeOss": str(oss["A3"]["critic"]["actions"].get("abstain", 0)),
        "acceptAthreeOss": str(oss["A3"]["critic"]["actions"].get("accept", 0)),
        "integrityFlaggedGemma": str(len(gemma["A3"]["critic"]["integrity_blocked"])),
        "integrityBlockedGemma": str(len(gemma["A3"]["critic"]["integrity_abstained"])),
        "integrityFlaggedOss": str(len(oss["A3"]["critic"]["integrity_blocked"])),
        "integrityBlockedOss": str(len(oss["A3"]["critic"]["integrity_abstained"])),
        "criticParseFailOss": str(len(oss["A3"]["critic"]["parse_failures"])),
        "criticParseFailGemma": str(len(gemma["A3"]["critic"]["parse_failures"])),
        "integrityLeakItem": ", ".join(gem_critic["integrity_accepted"]),
        "revisedAthreeOss": str(oss["A3"]["critic"]["actions"].get("revise", 0)),
        "costAtwoGem": per_k(gem["A2"]["cost"]["system_per_turn"]),
        "costAtwoGemma": per_k(gemma["A2"]["cost"]["system_per_turn"]),
        "costAtwoOss": per_k(oss["A2"]["cost"]["system_per_turn"]),
        "costAthreeGem": per_k(gem["A3"]["cost"]["system_per_turn"]),
        "costAthreeGemma": per_k(gemma["A3"]["cost"]["system_per_turn"]),
        "costAthreeOss": per_k(oss["A3"]["cost"]["system_per_turn"]),
        "costJudgeAthree": per_k(gem["A3"]["cost"]["judge_per_turn"]),
        "tokensAthreeOss": f"{oss['A3']['tokens']['system_per_turn']:,.0f}",
        "pFiftyAthreeGemma": f"{gemma['A3']['latency_p50_ms'] / 1000:.0f}",
        "pFiftyAthreeOss": f"{oss['A3']['latency_p50_ms'] / 1000:.0f}",
        "pFiftyAzeroGemma": f"{gemma['A0']['latency_p50_ms'] / 1000:.0f}",
        "pFiftyAzeroOss": f"{oss['A0']['latency_p50_ms'] / 1000:.1f}",
        "pNinetyFiveAthreeGemma": f"{gemma['A3']['latency_p95_ms'] / 1000:.0f}",
        "spendTotal": f"{sp['total']:.2f}",
        "spendJudge": f"{sp['judge']:.2f}",
        "spendFeatherless": f"{sp['featherless']:.2f}",
        "spendGeminiTutor": f"{sp['gemini_tutor_single'] + sp['trajectories']:.2f}",
        # trajectories
        "personas": str(now["personas"]),
        "gapPersonas": str(now["gap_personas"]),
        "miscPersonas": str(now["misc_personas"]),
        "trajTurns": str(now["turns_total"]),
        "trajExcluded": str(now["excluded_turns"]),
        "trajTimeouts": str(now["excluded_kinds"].get("timeout", 0)),
        "probedMzero": str(cs["M0"]["gap_probed"]),
        "probedMone": str(cs["M1"]["gap_probed"]),
        "probedMoneb": str(cs["M1b"]["gap_probed"]),
        "probedMtwo": str(cs["M2"]["gap_probed"]),
        "probedMtwoOld": str(bs["M2"]["gap_probed"]),
        "remediatedMzero": str(cs["M0"]["gap_remediated"]),
        "remediatedMone": str(cs["M1"]["gap_remediated"]),
        "remediatedMoneb": str(cs["M1b"]["gap_remediated"]),
        "remediatedMtwo": str(cs["M2"]["gap_remediated"]),
        "remediatedMtwoOld": str(bs["M2"]["gap_remediated"]),
        "remediatedMtwoHybrid": str(hs["M2"]["gap_remediated"]),
        "remediatedMzeroHybrid": str(hs["M0"]["gap_remediated"]),
        "probedMtwoHybrid": str(hs["M2"]["gap_probed"]),
        "remMcnemarMtwoOld": f"{tr['m2_before_after']['gap_remediated_mcnemar_p']:.3f}",
        "remMcnemarMoneb": f"{now['paired']['M2-M1b']['gap_remediated_mcnemar_p']:.3f}",
        "probeMcnemarMone": f"{now['paired']['M2-M1']['gap_probe_mcnemar_p']:.3f}",
        "probeMcnemarMoneb": f"{now['paired']['M2-M1b']['gap_probe_mcnemar_p']:.3f}",
        "probeMcnemarMzero": f"{now['paired']['M2-M0']['gap_probe_mcnemar_p']:.3f}",
        "gapFoneMtwo": f2(cs["M2"]["gap_f1"]["estimate"]),
        "gapFoneMtwoN": str(cs["M2"]["gap_f1"]["n"]),
        "gapFoneMtwoHybrid": f2(hs["M2"]["gap_f1"]["estimate"]),
        "gapRecallMtwo": f2(cs["M2"]["gap_micro"]["recall"]),
        "gapPrecisionMtwo": f2(cs["M2"]["gap_micro"]["precision"]),
        "turnsToDetectMtwo": f"{cs['M2']['turns_to_detection']['estimate']:.1f}",
        "nextMzero": f2(cs["M0"]["next_action"]["estimate"]),
        "nextMone": f2(cs["M1"]["next_action"]["estimate"]),
        "nextMoneb": f2(cs["M1b"]["next_action"]["estimate"]),
        "nextMtwo": f2(cs["M2"]["next_action"]["estimate"]),
        "nextMtwoOld": f2(bs["M2"]["next_action"]["estimate"]),
        "nextMzeroHybrid": f2(hs["M0"]["next_action"]["estimate"]),
        "nextMtwoHybrid": f2(hs["M2"]["next_action"]["estimate"]),
        "nextDiffMoneb": f2(now["paired"]["M2-M1b"]["next_action_diff"]["mean"]),
        "nextDiffMonebLo": f2(now["paired"]["M2-M1b"]["next_action_diff"]["lower"]),
        "nextDiffMonebHi": f2(now["paired"]["M2-M1b"]["next_action_diff"]["upper"]),
        "nextDiffMone": f2(now["paired"]["M2-M1"]["next_action_diff"]["mean"]),
        "nextDiffMoneLo": f2(now["paired"]["M2-M1"]["next_action_diff"]["lower"]),
        "nextDiffMoneHi": f2(now["paired"]["M2-M1"]["next_action_diff"]["upper"]),
        "falseAlarmMone": str(cs["M1"]["false_alarms"]),
        "falseAlarmMoneb": str(cs["M1b"]["false_alarms"]),
        "falseAlarmMtwo": str(cs["M2"]["false_alarms"]),
        "brierMtwo": f2(cs["M2"]["brier"]["estimate"]),
        "aucMtwo": f2(cs["M2"]["auc"]["estimate"]),
        "brierMtwoHybrid": f2(hs["M2"]["brier"]["estimate"]),
        "aucMtwoHybrid": f2(hs["M2"]["auc"]["estimate"]),
        "unnecessaryMtwo": str(len(cs["M2"]["unnecessary_remediations"])),
        "unnecessaryMtwoMid": str(len(mid["conditions"]["M2"]["unnecessary_remediations"])),
        "refuteGapMiscMzero": str(cs["M0"]["refute_in_gap_misc"]),
        "refuteGapMiscMtwo": str(cs["M2"]["refute_in_gap_misc"]),
        "turnsGapMisc": str(cs["M0"]["turns_in_gap_misc"]),
        "gapMiscPersonas": str(now["gap_and_misc_personas"]),
        "gapZeroObsOld": str(sum(1 for x in before["m2_gap_observations_at_end"] if x == 0)),
        "gapZeroObs": str(sum(1 for x in now["m2_gap_observations_at_end"] if x == 0)),
        "exampleReprobesOld": str(before["example_reprobes"]["probes"]),
        "exampleReprobes": str(now["example_reprobes"]["probes"]),
        "nonAnswersOld": str(before["m2_probe_replies"].get("non_answer", 0)),
        "nonAnswersRecOld": str(before["m2_probe_replies"].get("non_answer_recorded", 0)),
        "nonAnswers": str(now["m2_probe_replies"].get("non_answer", 0)),
        "nonAnswersRec": str(now["m2_probe_replies"].get("non_answer_recorded", 0)),
        "correctReplies": str(now["m2_probe_replies"].get("correct", 0)),
        "correctRepliesRec": str(now["m2_probe_replies"].get("correct_recorded", 0)),
        "probeRepliesOther": str(now["m2_probe_replies"].get("other", 0)),
        "probeRepliesTotal": str(sum(v for k, v in now["m2_probe_replies"].items() if not k.endswith("_recorded"))),
        "probedNotRemediated": str(len(fm["probed_not_remediated"])),
        "missedMtwo": str(now["gap_personas"] - cs["M2"]["gap_remediated"]),
        "descendedPastGap": str(len(fm["descended_past_gap"])),
        "neverProbed": str(len(fm["never_probed"])),
        "neverProbedMisc": str(len(fm["never_probed_misconception_moves"])),
        "reprobesKnown": str(fm["reprobes_of_known"]),
        "reprobePersonas": str(len(fm["reprobe_personas"])),
        "unnecessaryMoneCount": str(len(cs["M1"]["unnecessary_remediations"])),
        "tokensMzero": f"{cs['M0']['system_tokens_per_turn']:,.0f}",
        "tokensMtwo": f"{cs['M2']['system_tokens_per_turn']:,.0f}",
        "tokensMtwoHybrid": f"{hs['M2']['system_tokens_per_turn']:,.0f}",
        # quiz
        "quizStudents": str(qz["summary"]["students"]),
        "quizKnownShare": f"{round(qz['summary']['meanKnownShare'] * 100)}",
        "readyAdaptTwenty": f2(at("adaptive", 20)["readyPrecision"]),
        "readyCurrTwenty": f2(at("curriculum", 20)["readyPrecision"]),
        "readyRandTwenty": f2(at("random", 20)["readyPrecision"]),
        "brierAdaptTwenty": f"{at('adaptive', 20)['brier']:.3f}",
        "brierCurrTwenty": f"{at('curriculum', 20)['brier']:.3f}",
        "brierRandTwenty": f"{at('random', 20)['brier']:.3f}",
        "readyStart": f2(at("adaptive", 0)["readyPrecision"]),
        "adaptCross": str(first_k(qz["curves"]["adaptive"], 0.6)),
        "currCross": str(first_k(qz["curves"]["curriculum"], 0.6)),
        "accStart": f"{at('adaptive', 0)['accuracy']:.3f}",
    }
    text = [HEADER.strip()]
    text += [f"\\newcommand{{\\{k}}}{{{v}}}" for k, v in m.items()]
    (gen / "numbers.tex").write_text("\n".join(text) + "\n")
    return m


# --- figures --------------------------------------------------------------------------------
def style():
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({
        "pdf.fonttype": 42, "ps.fonttype": 42, "font.family": "DejaVu Sans", "font.size": 7,
        "axes.edgecolor": MUTED, "axes.labelcolor": TEXT, "xtick.color": MUTED, "ytick.color": MUTED,
        "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "axes.grid.axis": "y",
        "grid.color": GRID, "grid.linewidth": 0.5, "axes.axisbelow": True, "legend.frameon": False,
        "hatch.linewidth": 0.4, "savefig.bbox": "tight", "savefig.pad_inches": 0.02,
    })
    return plt


def fig_single_turn(st, out: Path, plt) -> None:
    metrics = [("correctness", "Correctness"), ("recall_at_5", "Recall@5"),
               ("citation_precision", "Citation\nprecision"), ("faithfulness_in_scope", "Faithfulness")]
    keys = list(SINGLE_TURN_RUNS)
    fig, ax = plt.subplots(figsize=(COLUMN, 1.75))
    width = 0.16
    for i, key in enumerate(keys):
        xs, hs, lo, hi = [], [], [], []
        for j, (m, _) in enumerate(metrics):
            # A0 retrieves nothing; A3-before-fix faithfulness is inflated by refusals (see table footnote).
            skip = (key == "A0" and m == "recall_at_5") or (key == "A3old" and m == "faithfulness_in_scope")
            ci = None if skip else st[key][m]
            if not ci:
                continue
            xs.append(j + (i - 2) * width)
            hs.append(ci["mean"])
            lo.append(ci["mean"] - ci["lower"])
            hi.append(ci["upper"] - ci["mean"])
        ax.bar(xs, hs, width, color=SERIES[key], hatch=HATCH[key], edgecolor="white", linewidth=0.3,
               label=CONFIG_LABEL[key], yerr=[lo, hi], error_kw={"elinewidth": 0.5, "capsize": 1, "ecolor": TEXT})
    ax.set_xticks(range(len(metrics)))
    ax.set_xticklabels([label for _, label in metrics])
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("Mean over 45 in-scope items")
    handles, labels = ax.get_legend_handles_labels()
    order = [keys.index(k) for k in ("A0", "A3old", "A1", "A3", "A2")]
    ax.legend([handles[i] for i in order], [labels[i] for i in order], ncol=3, fontsize=6, loc="upper center",
              bbox_to_anchor=(0.5, 1.32), handlelength=1.2, columnspacing=0.8)
    fig.savefig(out / "fig_single_turn.pdf", metadata=PDF_METADATA)
    plt.close(fig)


def fig_latency(st, out: Path, plt) -> None:
    keys = list(SINGLE_TURN_RUNS)
    stage_colors = {"retrieve": "#2a78d6", "generate": "#1baf7a", "critic": "#eb6834"}
    stage_hatch = {"retrieve": "", "generate": "...", "critic": "///"}
    fig, ax = plt.subplots(figsize=(COLUMN, 1.45))
    ys = np.arange(len(keys))[::-1]
    for y, key in zip(ys, keys):
        left = 0.0
        for stage in ("retrieve", "generate", "critic"):
            v = st[key]["stage_median_ms"].get(stage)
            if v is None:
                continue
            ax.barh(y, v / 1000, left=left, color=stage_colors[stage], hatch=stage_hatch[stage], edgecolor="white",
                    linewidth=0.3, height=0.6, label=stage if key == "A3" else None)
            left += v / 1000
        ax.plot([st[key]["latency_p95_ms"] / 1000], [y], marker="|", color=TEXT, markersize=7, mew=1,
                label="end-to-end p95" if key == "A3" else None)
    ax.set_yticks(ys)
    ax.set_yticklabels([CONFIG_LABEL[k] for k in keys])
    ax.set_xlabel("Seconds per turn (stacked stage medians)")
    ax.grid(axis="x", color=GRID, linewidth=0.5)
    ax.grid(axis="y", visible=False)
    handles, labels = ax.get_legend_handles_labels()
    order = [labels.index(x) for x in ("retrieve", "generate", "critic", "end-to-end p95")]
    ax.legend([handles[i] for i in order], ["retrieve", "generate", "critic", "end-to-end p95"], ncol=4, fontsize=6,
              loc="upper center", bbox_to_anchor=(0.4, 1.22), handlelength=1.2, columnspacing=0.8)
    fig.savefig(out / "fig_latency.pdf", metadata=PDF_METADATA)
    plt.close(fig)


def fig_models(md, out: Path, plt) -> None:
    from matplotlib.lines import Line2D
    from matplotlib.ticker import FixedLocator, FuncFormatter, NullLocator
    fig, (a, b) = plt.subplots(1, 2, figsize=(COLUMN, 1.8), sharex=True)
    for model_id, label, _ in MODELS:
        color = MODEL_COLORS[model_id]
        for ax, metric in ((a, "correctness"), (b, "faithfulness_in_scope")):
            pts = [(md[model_id][c]["cost"]["system_per_turn"] * 1000, md[model_id][c][metric]["mean"], c)
                   for c in MODEL_CONFIGS if md[model_id][c][metric] and not (c == "A0" and metric != "correctness")]
            ax.plot([p[0] for p in pts], [p[1] for p in pts], color=color, linewidth=0.7, alpha=0.7)
            for x, y, c in pts:
                ax.scatter([x], [y], marker=CONFIG_MARKER[c], color=color, s=16, zorder=3, edgecolor="white", linewidth=0.4)
    for ax, title, ylo in ((a, "In-scope correctness", 0.4), (b, "Faithfulness (in-scope)", 0.2)):
        ax.set_xscale("log")
        ax.set_xlim(0.09, 3)
        ax.xaxis.set_major_locator(FixedLocator([0.1, 0.2, 0.5, 1, 2]))
        ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:g}"))
        ax.xaxis.set_minor_locator(NullLocator())
        ax.set_ylim(ylo, 1.03)
        ax.set_title(title, fontsize=7)
        ax.grid(axis="x", color=GRID, linewidth=0.5)
    for ax in (a, b):
        ax.set_xlabel("Tutor US\\$ per 1,000 turns (log)", fontsize=6.5)
    handles = [Line2D([], [], color=MODEL_COLORS[m], linewidth=1.2, label=l) for m, l, _ in MODELS]
    handles += [Line2D([], [], color=MUTED, marker=CONFIG_MARKER[c], linestyle="", markersize=4, label=c) for c in MODEL_CONFIGS]
    fig.tight_layout(w_pad=0.8, rect=(0, 0, 1, 0.88))
    fig.legend(handles=handles, ncol=6, fontsize=5.5, loc="upper center", bbox_to_anchor=(0.5, 1.0),
               handlelength=1.4, columnspacing=0.7, handletextpad=0.4)
    fig.savefig(out / "fig_models.pdf", metadata=PDF_METADATA)
    plt.close(fig)


def fig_memory(tr, out: Path, plt) -> None:
    cs = tr["now"]["conditions"]
    fig, (a, b) = plt.subplots(1, 2, figsize=(COLUMN, 1.6), gridspec_kw={"width_ratios": [1, 1.3]})
    xs = np.arange(len(MEMORY_ORDER))
    for i, c in enumerate(MEMORY_ORDER):
        ci = cs[c]["next_action"]
        a.bar(i, ci["estimate"], 0.65, color=MEM_COLORS[i], edgecolor="white", linewidth=0.3,
              yerr=[[ci["estimate"] - ci["lower"]], [ci["upper"] - ci["estimate"]]],
              error_kw={"elinewidth": 0.5, "capsize": 1.5, "ecolor": TEXT})
    a.set_xticks(xs)
    a.set_xticklabels(MEMORY_ORDER)
    a.set_ylim(0, 1)
    a.set_title("Next-action accuracy (95% CI)", fontsize=7)
    w = 0.27
    series = [("gap_probed", f"gap probed (of {tr['now']['gap_personas']})", "#2a78d6", ""),
              ("gap_remediated", "gap remediated", "#1baf7a", "..."),
              ("false_alarms", "false misconception alarms", "#eb6834", "///")]
    for k, (field, label, color, hatch) in enumerate(series):
        vals = [cs[c][field] for c in MEMORY_ORDER]
        pos = xs + (k - 1) * w
        b.bar(pos, vals, w, color=color, hatch=hatch, edgecolor="white", linewidth=0.3, label=label)
        for x, v in zip(pos, vals):
            b.text(x, v + 0.2, str(v), ha="center", va="bottom", fontsize=5.5, color=TEXT)
    b.set_xticks(xs)
    b.set_xticklabels(MEMORY_ORDER)
    b.set_ylim(0, 17)
    b.set_yticks([0, 5, 10])
    b.set_title("Counts over personas", fontsize=7)
    b.legend(fontsize=5.5, loc="upper left", handlelength=1.0, borderaxespad=0.1)
    fig.tight_layout(w_pad=0.8)
    fig.savefig(out / "fig_memory.pdf", metadata=PDF_METADATA)
    plt.close(fig)


def fig_quiz(qz, out: Path, plt) -> None:
    curves = qz["curves"]
    styles = {"adaptive": ("LEARN adaptive", "#2a78d6", "-"), "curriculum": ("Course order", "#eb6834", "--"),
              "random": ("Random", "#1baf7a", ":")}
    fig, (a, b) = plt.subplots(1, 2, figsize=(COLUMN, 1.5))
    for s, (label, color, ls) in styles.items():
        ks = [p["k"] for p in curves[s]]
        a.plot(ks, [p["ready_precision"] for p in curves[s]], color=color, linestyle=ls, linewidth=1.1, label=label)
        b.plot(ks, [p["brier"] for p in curves[s]], color=color, linestyle=ls, linewidth=1.1, label=label)
    a.set_title("Ready-to-learn precision ↑", fontsize=7)
    b.set_title("Brier score of mastery ↓", fontsize=7)
    for ax in (a, b):
        ax.set_xlabel("Quiz answers $k$")
        ax.grid(axis="x", color=GRID, linewidth=0.5)
    a.set_ylim(0, 1)
    fig.tight_layout(w_pad=0.8, rect=(0, 0.1, 1, 1))
    handles, labels = a.get_legend_handles_labels()
    fig.legend(handles, labels, ncol=3, fontsize=6, loc="lower center", bbox_to_anchor=(0.5, -0.01), handlelength=2.0)
    fig.savefig(out / "fig_quiz.pdf", metadata=PDF_METADATA)
    plt.close(fig)


def check_vector(path: Path) -> None:
    data = path.read_bytes()
    assert b"/Subtype /Image" not in data, f"{path} contains a raster image"
    assert b"/Type3" not in data, f"{path} uses Type 3 fonts"


def strip_private(obj):
    if isinstance(obj, dict):
        return {k: strip_private(v) for k, v in obj.items() if not k.startswith("_")}
    if isinstance(obj, list):
        return [strip_private(v) for v in obj]
    return obj


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", type=Path, default=DEFAULT_REPO, help="checkout holding results/ and data/")
    args = parser.parse_args()
    repo = args.repo.resolve()

    gen = REPORT_DIR / "generated"
    figs = REPORT_DIR / "figures"
    gen.mkdir(exist_ok=True)
    figs.mkdir(exist_ok=True)

    st = single_turn(repo)
    md = models(repo, st)
    graph = json.loads((repo / "data" / "concept_graph" / "dl_course.json").read_text())
    tr = {
        "now": trajectories(repo, TRAJECTORY_RUN, graph),
        "before": trajectories(repo, TRAJECTORY_BEFORE, graph),
        "intermediate": trajectories(repo, TRAJECTORY_INTERMEDIATE, graph),
        "hybrid": trajectories(repo, TRAJECTORY_HYBRID, graph),
    }
    tr["m2_before_after"] = across_runs(tr["before"], tr["now"], "M2", "M2")
    tr["m2_hybrid_vs_none"] = across_runs(tr["now"], tr["hybrid"], "M2", "M2")
    qz = quiz(repo)

    bench = read_jsonl(repo / "data" / "benchmark" / BENCH)
    meta = {
        "bench_items": len(bench),
        "bench_types": dict(collections.Counter(r["type"] for r in bench)),
        "bench_gold_lectures": len({s["file_name"] for r in bench for s in (r.get("gold_sources") or [])}),
        "graph_concepts": len(graph["concepts"]),
        "graph_edges": len(graph["edges"]),
        "graph_misconceptions": sum(len(c.get("misconceptions", [])) for c in graph["concepts"]),
        "bkt_defaults": graph["defaults"]["bkt"],
        "retrieved_lecture_files": len({h["fileName"] for k in ("A1", "A2", "A3")
                                        for r in read_jsonl(repo / "results" / "single_turn" / f"{SINGLE_TURN_RUNS[k]}.jsonl")
                                        for h in (r.get("retrieved") or [])}),
        "spend": spend(st, md, tr),
        "prices": {"gemini": GEMINI_PRICES, "featherless_list": FEATHERLESS_PRICES, "read": "2026-12-08"},
    }

    write_tables(st, md, tr, qz, gen)
    macros = write_macros(st, md, tr, qz, gen)
    extra = {
        "benchItems": str(meta["bench_items"]),
        "benchInScope": str(meta["bench_types"]["in_scope"]),
        "benchOOS": str(meta["bench_types"]["out_of_scope"]),
        "benchIntegrity": str(meta["bench_types"]["integrity"]),
        "benchGoldLectures": str(meta["bench_gold_lectures"]),
        "graphConcepts": str(meta["graph_concepts"]),
        "graphEdges": str(meta["graph_edges"]),
        "graphMisconceptions": str(meta["graph_misconceptions"]),
        "corpusLectureFiles": str(meta["retrieved_lecture_files"]),
    }
    with (gen / "numbers.tex").open("a") as fh:
        fh.write("\n".join(f"\\newcommand{{\\{k}}}{{{v}}}" for k, v in extra.items()) + "\n")
    macros.update(extra)

    plt = style()
    fig_single_turn(st, figs, plt)
    fig_latency(st, figs, plt)
    fig_models(md, figs, plt)
    fig_memory(tr, figs, plt)
    fig_quiz(qz, figs, plt)
    for pdf in figs.glob("fig_*.pdf"):
        check_vector(pdf)

    (gen / "numbers.json").write_text(json.dumps(strip_private(
        {"meta": meta, "single_turn": st, "models": md, "trajectories": tr,
         "quiz": qz["summary"], "macros": macros}), indent=1, default=str))
    print(f"Wrote {len(macros)} macros, 5 tables and 5 figures under {REPORT_DIR}")


if __name__ == "__main__":
    sys.exit(main())
