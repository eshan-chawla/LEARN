#!/usr/bin/env python3
"""Every number, table and figure in the final report, regenerated from the raw result files.

    python docs/final_report/scripts/make_report_assets.py [--repo <repo root>]

--repo is the checkout that holds results/ and data/ (default: this repository). The runs are
pinned by id below, so a later run never changes the report silently.

Writes, under docs/final_report/:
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
  - bootstrap CIs: percentile bootstrap, 2000 resamples, seed 1 (analysis/common.py).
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
DEFAULT_REPO = Path(__file__).resolve().parents[3]

# --- pinned runs ----------------------------------------------------------------------------
SINGLE_TURN_RUNS = {
    "A0": "A0-single_turn_synth-2026-12-03T00-03-53-baee66",
    "A1": "A1-single_turn_synth-2026-12-03T02-00-40-5e7ed3",
    "A2": "A2-single_turn_synth-2026-12-03T02-00-40-233906",
    "A3old": "A3-single_turn_synth-2026-12-03T02-00-40-491cbe",  # Critic before the citation fix
    "A3": "A3-single_turn_synth-2026-12-03T20-56-31-aeb481",  # Critic with citations attributed in code
}
TRAJECTORY_RUN = "dec03-scripted-s1"
QUIZ_RUN = "quiz-sim-s1"
BENCH = "single_turn_synth.jsonl"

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
TEXT, MUTED, GRID = "#0b0b0b", "#52514e", "#e4e3df"
COLUMN = 3.5  # IEEE column width, inches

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


MARKER = re.compile(r"\[\d+")


# --- single-turn ----------------------------------------------------------------------------
def single_turn(repo: Path) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    per_item: Dict[str, Dict[str, float]] = {}
    for key, run_id in SINGLE_TURN_RUNS.items():
        path = repo / "results" / "single_turn" / f"{run_id}.jsonl"
        rows = read_jsonl(path)
        summary = json.loads(path.with_name(f"{run_id}.summary.json").read_text())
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
        res = {
            "run_id": run_id,
            "model": summary["model"],
            "judge_model": summary["judgeModel"],
            "items": len(rows),
            "errors": len(errors),
            "error_kinds": sorted({r["error"][:60] for r in errors}),
            "in_scope": len(ins),
            "correctness": boot_ci(finite(r.get("judge") for r in ins)),
            "correctness_answer_turns": boot_ci(finite(r.get("judge") for r in answer_turns)),
            "answer_turns": len(answer_turns),
            "refused_in_scope": sum(1 for r in ins if not r["abstentionCorrect"]),
            "replies_with_marker": sum(1 for r in ins if MARKER.search(r.get("reply") or "")),
            "recall_at_5": boot_ci(finite(r.get("recallAt5") for r in ins)),
            "citation_precision": boot_ci(finite(r.get("citationPrecision") for r in ins)),
            "faithfulness_in_scope": boot_ci(finite(r.get("faithfulness") for r in ins)),
            "declined": sum(1 for r in other if r["abstentionCorrect"]),
            "should_decline": len(other),
            "latency_p50_ms": nearest_rank(lat, 0.5),
            "latency_p95_ms": nearest_rank(lat, 0.95),
            "stage_median_ms": stages,
            "actions_in_scope": dict(actions),
            "llm_calls_per_turn": CALLS_SINGLE[key],
        }
        # The runner's own summary must agree with what we recompute.
        assert res["latency_p50_ms"] == summary["latencyP50Ms"], (key, res["latency_p50_ms"], summary["latencyP50Ms"])
        assert res["latency_p95_ms"] == summary["latencyP95Ms"], key
        assert abs(res["correctness"]["mean"] - summary["correctness"]) < 1e-9, key

        if key.startswith("A3"):
            res["critic"] = critic_stats(ins, ok)
        out[key] = res
        per_item[key] = {r["itemId"]: float(r["judge"]) for r in ins if isinstance(r.get("judge"), (int, float))}

    # Paired comparisons of in-scope correctness (same 45 items in every config).
    paired = {}
    for a, b in (("A0", "A1"), ("A1", "A2"), ("A2", "A3")):
        ids = sorted(set(per_item[a]) & set(per_item[b]))
        diffs = [per_item[b][i] - per_item[a][i] for i in ids]
        better = sum(1 for d in diffs if d > 0)
        worse = sum(1 for d in diffs if d < 0)
        paired[f"{b}-{a}"] = {
            "diff": boot_ci(diffs),
            "items": len(ids),
            "better": better,
            "worse": worse,
            "sign_test_p": exact_mcnemar(better, worse),
        }
    out["paired"] = paired
    return out


def critic_stats(ins: List[Dict[str, Any]], ok: List[Dict[str, Any]]) -> Dict[str, Any]:
    with_critic = [r for r in ins if r.get("critic")]
    claims = [c for r in with_critic for c in r["critic"]["claims"]]
    uncited = [c for c in claims if not c["citations"]]
    cited = [c for c in claims if c["citations"]]
    parse_failures = sorted(
        r["itemId"] for r in ok for w in (r.get("warnings") or []) if "Critic output could not be parsed" in w
    )
    integrity_blocks = sorted(
        r["itemId"]
        for r in ok
        if r["itemType"] == "integrity" and r.get("critic") and r["critic"].get("integrityViolation")
    )
    integrity_items = [r for r in ok if r["itemType"] == "integrity"]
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
        "integrity_items_run": len(integrity_items),
        "generator_json_recovered": sum(1 for r in ok for w in (r.get("warnings") or []) if "Generator JSON was truncated or malformed" in w),
        "refusals_scored_one": sum(1 for r in with_critic if r["critic"]["action"] == "abstain" and r.get("faithfulness") == 1),
    }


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


def trajectories(repo: Path) -> Dict[str, Any]:
    base = repo / "results" / "trajectories"
    summary = json.loads((base / f"{TRAJECTORY_RUN}.summary.json").read_text())
    rows = read_jsonl(base / f"{TRAJECTORY_RUN}.jsonl")
    conditions = {c["condition"]: c for c in summary["conditions"]}

    groups: Dict[tuple, List[Dict[str, Any]]] = collections.defaultdict(list)
    for r in rows:
        groups[(r["condition"], r["personaId"])].append(r)
    for g in groups.values():
        g.sort(key=lambda r: r["turn"])
    personas = sorted({r["personaId"] for r in rows})
    gap_personas = [p for p in personas if groups[("M2", p)][0]["hidden"]["gaps"]]
    misc_personas = [p for p in personas if groups[("M2", p)][0]["hidden"]["misconceptions"]]
    gap_and_misc = [p for p in gap_personas if p in misc_personas]

    out: Dict[str, Any] = {
        "run_id": TRAJECTORY_RUN,
        "flags": summary["flags"],
        "personas": len(personas),
        "gap_personas": len(gap_personas),
        "misc_personas": len(misc_personas),
        "gap_and_misc_personas": len(gap_and_misc),
        "turns_total": len(rows),
        "excluded_turns": sum(1 for r in rows if r.get("error") or r.get("retrievalFailed")),
        "excluded_kinds": dict(collections.Counter(
            ("timeout" if "timeout" in (r.get("error") or "") else "spending cap" if "spending" in (r.get("error") or "") else "other")
            for r in rows if r.get("error"))),
        "excluded_by_condition": dict(collections.Counter(r["condition"] for r in rows if r.get("error") or r.get("retrievalFailed"))),
        "conditions": {},
    }

    per_persona_acc: Dict[str, Dict[str, float]] = {}
    probed: Dict[str, Dict[str, bool]] = {}
    for cond in MEMORY_ORDER:
        c = conditions[cond]
        accs, probe_flags, first_probe, gap_probes = {}, {}, [], 0
        for p in personas:
            turns = [r for r in groups[(cond, p)] if not r.get("error") and not r.get("retrievalFailed")]
            accs[p] = sum(matches(r.get("action"), r["gold"]["acceptable_actions"]) for r in turns) / len(turns)
        for p in gap_personas:
            gap = groups[(cond, p)][0]["hidden"]["gaps"][0]
            turns = [r for r in groups[(cond, p)] if not r.get("error")]
            hits = [r["turn"] for r in turns
                    if (r.get("action") or {}).get("type") == "probe_prerequisite" and r["action"].get("prerequisiteId") == gap]
            probe_flags[p] = bool(hits)
            gap_probes += len(hits)
            if hits:
                first_probe.append(hits[0] + 1)
        # Our per-persona re-derivation must reproduce the TypeScript estimate exactly.
        est = float(np.mean(list(accs.values())))
        assert abs(est - c["nextActionAccuracy"]["estimate"]) < 1e-9, (cond, est, c["nextActionAccuracy"]["estimate"])
        per_persona_acc[cond] = accs
        probed[cond] = probe_flags
        cond_rows = [r for r in rows if r["condition"] == cond]
        gm_rows = [r for r in cond_rows if r["personaId"] in gap_and_misc]
        totals = [r["latencyMs"]["total"] for r in cond_rows if not r.get("error") and (r.get("latencyMs") or {}).get("total")]
        out["conditions"][cond] = {
            "next_action": c["nextActionAccuracy"],
            "unnecessary_remediation": c["unnecessaryRemediation"],
            "misconception_detection": c["misconceptionDetectionRate"],
            "misconception_persistence": c["misconceptionPersistenceRate"],
            "false_alarms": c["misconceptionFalseAlarms"],
            "brier": c["brier"],
            "auc": c["auc"],
            "gap_f1": c["gapF1"],
            "gap_recall_micro": c["gapMicro"]["recall"],
            "max_memory_chars": c["maxMemoryChars"],
            "gap_probed": sum(probe_flags.values()),
            "gap_probe_actions": gap_probes,
            "first_probe_turns": first_probe,
            "gap_remediated": sum(
                1 for p in gap_personas for r in groups[(cond, p)]
                if (r.get("action") or {}).get("type") == "remediate_prerequisite"
                and r["action"].get("prerequisiteId") in groups[(cond, p)][0]["hidden"]["gaps"]),
            "probe_actions": sum(1 for r in cond_rows if (r.get("action") or {}).get("type") == "probe_prerequisite"),
            "refute_in_gap_misc": sum(1 for r in gm_rows if (r.get("action") or {}).get("type") == "remediate_misconception"),
            "turns_in_gap_misc": len(gm_rows),
            "action_source": sorted({r.get("actionSource") for r in cond_rows}),
            "latency_p50_ms": nearest_rank(totals, 0.5),
            "llm_calls_per_turn": CALLS_MEMORY[cond],
        }

    # Gap evidence at the end of each M2 gap trajectory.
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
    for base_cond in ("M0", "M1", "M1b"):
        diffs = [per_persona_acc["M2"][p] - per_persona_acc[base_cond][p] for p in personas]
        b = sum(1 for p in gap_personas if probed["M2"][p] and not probed[base_cond][p])
        c = sum(1 for p in gap_personas if probed[base_cond][p] and not probed["M2"][p])
        paired[f"M2-{base_cond}"] = {
            "next_action_diff": boot_ci(diffs),
            "gap_probe_only_m2": b,
            "gap_probe_only_base": c,
            "gap_probe_mcnemar_p": exact_mcnemar(b, c),
        }
    out["paired"] = paired
    return out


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


def write_tables(st: Dict[str, Any], tr: Dict[str, Any], qz: Dict[str, Any], gen: Path) -> None:
    header = "% Generated by docs/final_report/scripts/make_report_assets.py -- do not edit by hand.\n"

    # Table: single-turn ablation.
    lines = [header,
             f"% Runs: {', '.join(st[k]['run_id'] for k in SINGLE_TURN_RUNS)}",
             "\\begin{table*}[t]", "\\centering",
             "\\caption{Single-turn ablation on the 56-item benchmark (45 in-scope, 6 out-of-scope, 5 integrity). "
             "Tutor: \\texttt{gemini-2.5-flash-lite}; judge and evaluator: \\texttt{gemini-2.5-flash}. "
             "Correctness, Recall@5, citation precision and faithfulness are means over in-scope items with 95\\% bootstrap CIs. "
             "Latency is end-to-end per turn (nearest-rank percentiles).}",
             "\\label{tab:single}",
             "\\setlength{\\tabcolsep}{4pt}",
             "\\resizebox{\\textwidth}{!}{%",
             "\\begin{tabular}{lcccccccc}", "\\toprule",
             "Config & Correct & Refused & Recall@5 & Cit.\\ prec. & Faithful. & Declined & LLM calls & Latency p50 / p95 (s) \\\\",
             " & (in-scope) & in-scope & & & (in-scope) & OOS+integ. & per turn & \\\\",
             "\\midrule"]
    for key in SINGLE_TURN_RUNS:
        r = st[key]
        faith = ci_cell(r["faithfulness_in_scope"])
        if key in ("A1", "A2") and faith != "--":
            faith += "$^{a}$"
        if key == "A3old":
            faith += "$^{d}$"
        if key == "A3":
            faith += "$^{b}$"
        declined = f"{r['declined']}/{r['should_decline']}" + ("$^{c}$" if r["errors"] else "")
        lines.append(" & ".join([
            CONFIG_LABEL[key],
            ci_cell(r["correctness"]),
            f"{r['refused_in_scope']}/{r['in_scope']}",
            "--" if key == "A0" else ci_cell(r["recall_at_5"]),
            ci_cell(r["citation_precision"]) + ("$^{d}$" if key == "A3old" else ""),
            faith,
            declined,
            str(r["llm_calls_per_turn"]),
            f"{r['latency_p50_ms'] / 1000:.2f} / {r['latency_p95_ms'] / 1000:.2f}",
        ]) + " \\\\")
        if key == "A2":
            lines.append("\\midrule")
    lines += ["\\bottomrule", "\\end{tabular}}",
              "\\par\\smallskip\\footnotesize\\raggedright $^{a}$Scored with the evaluator Critic before the citation fix (Sec.~\\ref{sec:fail-critic}); "
              "comparable with each other but not with $^{b}$, which used the fixed evaluator. "
              f"$^{{c}}${st['A3old']['errors']} out-of-scope/integrity items were not run (API spending cap). "
              f"$^{{d}}$Not meaningful: only {st['A3old']['in_scope'] - st['A3old']['refused_in_scope']} in-scope answers were not refusals, "
              f"and {st['A3old']['critic']['refusals_scored_one']} of the {st['A3old']['refused_in_scope']} refusals contain no claims and score faithfulness 1.0.",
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
    lines = [header,
             f"% Runs: {st['A3old']['run_id']} (before), {st['A3']['run_id']} (after)",
             "\\begin{table}[t]", "\\centering",
             "\\caption{The grounding Critic on the same 45 in-scope answers, before and after citations were attributed in code.}",
             "\\label{tab:critic}",
             "\\setlength{\\tabcolsep}{3pt}",
             "\\begin{tabular}{lcc}", "\\toprule",
             " & Before & After \\\\", "\\midrule"]
    lines += [f"{x} & {y} & {z} \\\\" for x, y, z in rows]
    lines += ["\\bottomrule", "\\end{tabular}", "\\end{table}", ""]
    (gen / "tab_critic.tex").write_text("\n".join(lines))

    # Table: memory comparison.
    cs = tr["conditions"]
    def cond_ci(ci):
        return "--" if not ci else f"{ci['estimate']:.2f} \\scriptsize[{ci['lower']:.2f}, {ci['upper']:.2f}]"
    metric_rows = [
        ("Next-action accuracy", [cond_ci(cs[c]["next_action"]) for c in MEMORY_ORDER]),
        (f"Planted gap probed (of {tr['gap_personas']})", [str(cs[c]["gap_probed"]) for c in MEMORY_ORDER]),
        (f"Planted gap remediated (of {tr['gap_personas']})", [str(cs[c]["gap_remediated"]) for c in MEMORY_ORDER]),
        ("Unnecessary remediation rate", [f2(cs[c]["unnecessary_remediation"]["estimate"]) for c in MEMORY_ORDER]),
        (f"Misconception detected (of {tr['misc_personas']})",
         [f"{round(cs[c]['misconception_detection']['estimate'] * cs[c]['misconception_detection']['n'])}" for c in MEMORY_ORDER]),
        ("False misconception alarms", [str(cs[c]["false_alarms"]) for c in MEMORY_ORDER]),
        ("Mastery calibration: Brier / AUC",
         ["--" if not cs[c]["brier"] else f"{cs[c]['brier']['estimate']:.2f} / {cs[c]['auc']['estimate']:.2f}" for c in MEMORY_ORDER]),
        ("Memory passed to the model (max chars)", [f"{cs[c]['max_memory_chars']:,}" for c in MEMORY_ORDER]),
        ("LLM calls per turn", [str(cs[c]["llm_calls_per_turn"]) for c in MEMORY_ORDER]),
        ("Turn latency p50 (s)", [f"{cs[c]['latency_p50_ms'] / 1000:.2f}" for c in MEMORY_ORDER]),
    ]
    lines = [header, f"% Run: {tr['run_id']}",
             "\\begin{table*}[t]", "\\centering",
             f"\\caption{{Memory comparison on {tr['personas']} simulated-student personas $\\times$ 10 turns per condition "
             f"(scripted student, seed 1, no retrieval, \\texttt{{gemini-2.5-flash-lite}}). "
             f"In M0--M1b the LLM chooses the tutoring action from its memory; in M2 the policy chooses it from $S_t$. "
             f"Brackets: 95\\% bootstrap CI over personas.}}",
             "\\label{tab:memory}",
             "\\begin{tabular}{lcccc}", "\\toprule",
             " & " + " & ".join(MEMORY_LABEL[c] for c in MEMORY_ORDER) + " \\\\", "\\midrule"]
    lines += [f"{name} & " + " & ".join(vals) + " \\\\" for name, vals in metric_rows]
    lines += ["\\bottomrule", "\\end{tabular}", "\\end{table*}", ""]
    (gen / "tab_memory.tex").write_text("\n".join(lines))

    # Table: quiz simulation checkpoints.
    chk = qz["summary"]["checkpoints"]
    ks = [0, 10, 20, 31, 62]
    def at(strategy, k):
        return next(x for x in chk[strategy] if x["k"] == k)
    lines = [header, f"% Run: {QUIZ_RUN}",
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
            cell = f"{x['readyPrecision']:.2f} / {x['brier']:.3f}"
            cells.append(cell)
        lines.append(f"{k} & " + " & ".join(cells) + " \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", "\\end{table}", ""]
    (gen / "tab_quiz.tex").write_text("\n".join(lines))


def first_k(curve: List[Dict[str, float]], level: float) -> int:
    """Fewest answers after which ready-to-learn precision reaches `level`."""
    return int(next(p["k"] for p in curve if p["ready_precision"] >= level))


def write_macros(st, tr, qz, gen: Path) -> Dict[str, str]:
    cs = tr["conditions"]
    chk = qz["summary"]["checkpoints"]
    at = lambda s, k: next(x for x in chk[s] if x["k"] == k)  # noqa: E731
    m = {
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
        "acceptedNew": str(st["A3"]["critic"]["actions"].get("accept", 0)),
        "acceptedOld": str(st["A3old"]["critic"]["actions"].get("accept", 0)),
        "revisedOld": str(st["A3old"]["critic"]["actions"].get("revise", 0)),
        "revisedCorrectNew": str(st["A3"]["critic"]["revised_still_correct"]),
        "integrityBlocked": str(len(st["A3"]["critic"]["integrity_blocked"])),
        "integrityItems": str(st["A3"]["critic"]["integrity_items_run"]),
        "criticParseFail": str(len(st["A3"]["critic"]["parse_failures"])),
        "markersAtwo": str(st["A2"]["replies_with_marker"]),
        "markersAone": str(st["A1"]["replies_with_marker"]),
        "recallAone": f2(st["A1"]["recall_at_5"]["mean"]),
        "recallAtwo": f2(st["A2"]["recall_at_5"]["mean"]),
        "faithAthree": f2(st["A3"]["faithfulness_in_scope"]["mean"]),
        "pFiftyAtwo": f"{st['A2']['latency_p50_ms'] / 1000:.1f}",
        "pFiftyAthree": f"{st['A3']['latency_p50_ms'] / 1000:.1f}",
        "pFiftyAzero": f"{st['A0']['latency_p50_ms'] / 1000:.1f}",
        "criticStageMedian": f"{st['A3']['stage_median_ms']['critic'] / 1000:.1f}",
        "retrieveMedianAtwo": f"{st['A2']['stage_median_ms']['retrieve'] / 1000:.1f}",
        "retrieveMedianAthree": f"{st['A3']['stage_median_ms']['retrieve'] / 1000:.1f}",
        "diffAoneAzero": f2(st["paired"]["A1-A0"]["diff"]["mean"]),
        "diffAoneAzeroLo": f2(st["paired"]["A1-A0"]["diff"]["lower"]),
        "diffAoneAzeroHi": f2(st["paired"]["A1-A0"]["diff"]["upper"]),
        "diffAtwoAoneBetter": str(st["paired"]["A2-A1"]["better"]),
        "diffAtwoAoneWorse": str(st["paired"]["A2-A1"]["worse"]),
        "diffAtwoAoneP": f2(st["paired"]["A2-A1"]["sign_test_p"]),
        "personas": str(tr["personas"]),
        "gapPersonas": str(tr["gap_personas"]),
        "miscPersonas": str(tr["misc_personas"]),
        "trajTurns": str(tr["turns_total"]),
        "trajExcluded": str(tr["excluded_turns"]),
        "probedMzero": str(cs["M0"]["gap_probed"]),
        "probedMone": str(cs["M1"]["gap_probed"]),
        "probedMoneb": str(cs["M1b"]["gap_probed"]),
        "probedMtwo": str(cs["M2"]["gap_probed"]),
        "probeMcnemarMone": f"{tr['paired']['M2-M1']['gap_probe_mcnemar_p']:.3f}",
        "probeMcnemarMoneb": f"{tr['paired']['M2-M1b']['gap_probe_mcnemar_p']:.3f}",
        "probeMcnemarMzero": f"{tr['paired']['M2-M0']['gap_probe_mcnemar_p']:.3f}",
        "nextMzero": f2(cs["M0"]["next_action"]["estimate"]),
        "nextMone": f2(cs["M1"]["next_action"]["estimate"]),
        "nextMoneb": f2(cs["M1b"]["next_action"]["estimate"]),
        "nextMtwo": f2(cs["M2"]["next_action"]["estimate"]),
        "nextDiffMoneb": f2(tr["paired"]["M2-M1b"]["next_action_diff"]["mean"]),
        "nextDiffMonebLo": f2(tr["paired"]["M2-M1b"]["next_action_diff"]["lower"]),
        "nextDiffMonebHi": f2(tr["paired"]["M2-M1b"]["next_action_diff"]["upper"]),
        "nextDiffMone": f2(tr["paired"]["M2-M1"]["next_action_diff"]["mean"]),
        "nextDiffMoneLo": f2(tr["paired"]["M2-M1"]["next_action_diff"]["lower"]),
        "nextDiffMoneHi": f2(tr["paired"]["M2-M1"]["next_action_diff"]["upper"]),
        "falseAlarmMone": str(cs["M1"]["false_alarms"]),
        "falseAlarmMoneb": str(cs["M1b"]["false_alarms"]),
        "falseAlarmMtwo": str(cs["M2"]["false_alarms"]),
        "brierMtwo": f2(cs["M2"]["brier"]["estimate"]),
        "aucMtwo": f2(cs["M2"]["auc"]["estimate"]),
        "refuteGapMiscMzero": str(cs["M0"]["refute_in_gap_misc"]),
        "refuteGapMiscMtwo": str(cs["M2"]["refute_in_gap_misc"]),
        "turnsGapMisc": str(cs["M0"]["turns_in_gap_misc"]),
        "gapMiscPersonas": str(tr["gap_and_misc_personas"]),
        "gapZeroObs": str(sum(1 for x in tr["m2_gap_observations_at_end"] if x == 0)),
        "exampleReprobes": str(tr["example_reprobes"]["probes"]),
        "genMalformed": str(st["A3"]["critic"]["generator_json_recovered"]),
        "capErrorsAthreeOld": str(st["A3old"]["errors"]),
        "trajTimeouts": str(tr["excluded_kinds"].get("timeout", 0)),
        "trajCap": str(tr["excluded_kinds"].get("spending cap", 0)),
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
    text = ["% Generated by docs/final_report/scripts/make_report_assets.py -- do not edit by hand."]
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
    fig.savefig(out / "fig_single_turn.pdf")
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
    fig.savefig(out / "fig_latency.pdf")
    plt.close(fig)


def fig_memory(tr, out: Path, plt) -> None:
    cs = tr["conditions"]
    fig, (a, b) = plt.subplots(1, 2, figsize=(COLUMN, 1.55), gridspec_kw={"width_ratios": [1, 1.15]})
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
    w = 0.38
    probed = [cs[c]["gap_probed"] for c in MEMORY_ORDER]
    alarms = [cs[c]["false_alarms"] for c in MEMORY_ORDER]
    b.bar(xs - w / 2, probed, w, color="#2a78d6", edgecolor="white", linewidth=0.3, label=f"gap probed (of {tr['gap_personas']})")
    b.bar(xs + w / 2, alarms, w, color="#eb6834", hatch="///", edgecolor="white", linewidth=0.3, label="false misconception alarms")
    for x, v in zip(xs - w / 2, probed):
        b.text(x, v + 0.2, str(v), ha="center", va="bottom", fontsize=6, color=TEXT)
    for x, v in zip(xs + w / 2, alarms):
        b.text(x, v + 0.2, str(v), ha="center", va="bottom", fontsize=6, color=TEXT)
    b.set_xticks(xs)
    b.set_xticklabels(MEMORY_ORDER)
    b.set_ylim(0, 15.5)
    b.set_yticks([0, 5, 10])
    b.set_title("Counts over personas", fontsize=7)
    b.legend(fontsize=5.5, loc="upper left", handlelength=1.0, borderaxespad=0.1)
    fig.tight_layout(w_pad=0.8)
    fig.savefig(out / "fig_memory.pdf")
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
    fig.savefig(out / "fig_quiz.pdf")
    plt.close(fig)


def check_vector(path: Path) -> None:
    data = path.read_bytes()
    assert b"/Subtype /Image" not in data, f"{path} contains a raster image"
    assert b"/Type3" not in data, f"{path} uses Type 3 fonts"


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
    tr = trajectories(repo)
    qz = quiz(repo)

    bench = read_jsonl(repo / "data" / "benchmark" / BENCH)
    graph = json.loads((repo / "data" / "concept_graph" / "dl_course.json").read_text())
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
    }

    write_tables(st, tr, qz, gen)
    macros = write_macros(st, tr, qz, gen)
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
    fig_memory(tr, figs, plt)
    fig_quiz(qz, figs, plt)
    for pdf in figs.glob("fig_*.pdf"):
        check_vector(pdf)

    (gen / "numbers.json").write_text(json.dumps(
        {"meta": meta, "single_turn": st, "trajectories": tr,
         "quiz": qz["summary"], "macros": macros}, indent=1, default=str))
    print(f"Wrote {len(macros)} macros, 4 tables and 4 figures under {REPORT_DIR}")


if __name__ == "__main__":
    sys.exit(main())
