#!/usr/bin/env python3
"""Summarize unlabeled lab comparisons without treating scores as labels."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
from statistics import correlation, median


BASELINE = "ast-node-ngram-jaccard"
HIGH_SCORE = 0.8


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def percentile(values, quantile):
    ordered = sorted(values)
    index = (len(ordered) - 1) * quantile
    lower = int(index)
    upper = min(lower + 1, len(ordered) - 1)
    return ordered[lower] + (index - lower) * (ordered[upper] - ordered[lower])


def ranks(values):
    order = sorted(range(len(values)), key=values.__getitem__)
    positions = [0.0] * len(values)
    start = 0
    while start < len(order):
        end = start + 1
        while end < len(order) and values[order[end]] == values[order[start]]:
            end += 1
        for index in order[start:end]:
            positions[index] = (start + end - 1) / 2
        start = end
    return positions


def comparison_metrics(reference, measured):
    common = sorted(reference.keys() & measured.keys())
    left = [reference[key] for key in common]
    right = [measured[key] for key in common]
    if min(len(set(left)), len(set(right))) < 2:
        return None
    left_max, right_max = max(left), max(right)
    return {
        "spearman": correlation(ranks(left), ranks(right)),
        "topPairOverlap": any(a == left_max and b == right_max for a, b in zip(left, right)),
    }


def summarize(root):
    run = load(root / "run.json")
    algorithms = defaultdict(list)
    by_lab = {}
    paired = defaultdict(list)
    language_pairs = Counter()
    preparation = Counter()
    expected_inputs = {
        (archive["archive"], language): count * (count - 1) // 2
        for archive in run["archives"]
        for language, count in archive["languages"].items() if count > 1
    }
    metadata = None
    for (archive, language), expected in sorted(expected_inputs.items()):
        record = load(root / "raw" / f"{archive}-{language}.json")
        if record["implementationSha256"] != run["implementationSha256"]:
            raise ValueError("The records were created by different builds")
        if record["exactTreeNodeLimit"] != 0:
            raise ValueError("A record used a cap for exact TED")
        metadata = {key: record[key] for key in ("goVersion", "parserVersion", "normalizationVersion", "defaults")}
        per_algorithm = defaultdict(dict)
        rows = defaultdict(dict)
        for item in record["rawResults"]:
            method, key = item["algorithm"], item["caseId"]
            if item.get("skipped") or item["label"] != "unlabeled" or key in rows[method]:
                raise ValueError(f"{archive}: invalid row for {method}")
            rows[method][key] = item
            per_algorithm[method][key] = item["score"]
            algorithms[method].append(item)
        if len(rows) != 14 or any(set(pairs) != set(rows[BASELINE]) or len(pairs) != expected for pairs in rows.values()):
            raise ValueError(f"{archive}: incomplete or inconsistent pair set")
        for method, pairs in per_algorithm.items():
            if method == BASELINE:
                continue
            metrics = comparison_metrics(per_algorithm[BASELINE], pairs)
            if metrics is not None:
                by_lab.setdefault(method, []).append(metrics)
        for method in ("lcs", "gst", "ast-sequence-edit-distance"):
            for key, full in rows[f"{method}-full"].items():
                capped = rows[f"{method}-default"][key]
                paired[method].append((capped, full))
        for values in record["preparationNs"].values():
            preparation.update(values)
        language_pairs[language] += expected

    output = {}
    for method, rows in algorithms.items():
        scores = [row["score"] for row in rows]
        times = [row["compareNs"] / 1e6 for row in rows]
        ranks_by_lab = by_lab.get(method, [])
        spearman = [item["spearman"] for item in ranks_by_lab]
        output[method] = {
            "pairs": len(rows), "version": rows[0]["version"],
            "scoreMedian": median(scores), "scoreP95": percentile(scores, 0.95),
            "pairsAtOrAbove08": sum(score >= HIGH_SCORE for score in scores),
            "timeMedianMs": median(times), "timeP95Ms": percentile(times, 0.95),
            "totalComparisonMs": sum(times),
            "medianPerLabSpearmanVsFlatAst": median(spearman) if spearman else None,
            "topPairAgreementVsFlatAst": sum(item["topPairOverlap"] for item in ranks_by_lab),
            "rankedLabCount": len(ranks_by_lab),
        }
    comparisons = {}
    for method, rows in paired.items():
        affected = [(prefix, full) for prefix, full in rows if prefix.get("truncated")]
        if any(full.get("truncated") or (not prefix.get("truncated") and prefix["score"] != full["score"]) for prefix, full in rows):
            raise ValueError(f"{method}: result differs despite no truncation")
        deltas = [full["score"] - prefix["score"] for prefix, full in affected]
        down = sum(prefix["score"] >= HIGH_SCORE > full["score"] for prefix, full in affected)
        up = sum(prefix["score"] < HIGH_SCORE <= full["score"] for prefix, full in affected)
        comparisons[method] = {
            "pairsAffected": len(affected),
            "changed": sum(delta != 0 for delta in deltas),
            "decreased": sum(delta < 0 for delta in deltas),
            "increased": sum(delta > 0 for delta in deltas),
            "medianSignedChangeAffected": median(deltas) if deltas else None,
            "maximumAbsoluteChange": max(map(abs, deltas), default=0),
            "fellBelow08": down, "roseTo08": up,
            "elapsedRatioAffected": (
                sum(full["compareNs"] for _, full in affected) / sum(prefix["compareNs"] for prefix, _ in affected)
                if affected else None
            ),
        }
    return {
        "protocol": run["protocol"],
        "implementationSha256": run["implementationSha256"],
        "archives": len(run["archives"]),
        "submissionFolders": sum(row["students"] for row in run["archives"]),
        "sourceSubmissionFolders": sum(row["sourceStudents"] for row in run["archives"]),
        "archivesWithoutSupportedSource": sum(not row["languages"] for row in run["archives"]),
        "archivesWithoutPairsDespiteSupportedSource": sum(bool(row["languages"]) and not row["pairs"] for row in run["archives"]),
        "archivesCompared": sum(row["pairs"] > 0 for row in run["archives"]),
        "pairsByLanguage": dict(language_pairs),
        "pairs": sum(language_pairs.values()),
        "measurements": sum(row["pairs"] for row in output.values()),
        "workers": run["workers"], "host": run["host"], "runtime": metadata,
        "preparationTotalMs": {key: value / 1e6 for key, value in preparation.items()},
        "algorithms": output, "prefixVsFull": comparisons,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path, nargs="?", default=Path("artifacts/gitlab-lab-study"))
    args = parser.parse_args()
    result = summarize(args.study)
    destination = args.study / "summary.json"
    destination.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{result['pairs']} pairs, {result['measurements']} measurements. {destination}")


if __name__ == "__main__":
    main()
