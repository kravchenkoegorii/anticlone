#!/usr/bin/env python3
"""Pseudonymize local lab ZIPs and run all within-lab, within-language comparisons."""

from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path, PurePosixPath
import platform
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[2]
ANALYZER = ROOT / "apps/analyzer-go"
EXTENSIONS = {
    ".java": "java", ".js": "javascript", ".jsx": "javascript",
    ".mjs": "javascript", ".cjs": "javascript", ".py": "python", ".go": "go",
    ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript",
}


def fingerprint(path: Path) -> str:
    with path.open("rb") as file:
        from hashlib import file_digest
        return file_digest(file, "sha256").hexdigest()


def write_json(path: Path, value) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def archive_members(archive):
    for info in archive.infolist():
        if info.is_dir():
            continue
        path = PurePosixPath(info.filename)
        if path.is_absolute() or "\\" in info.filename or ".." in path.parts or len(path.parts) < 2:
            raise ValueError("Dataset has a file outside a submission folder")
        yield info, path.parts[0], "/".join(path.parts[1:])


def pseudonymize(source: Path, target: Path) -> int:
    salt = bytes.fromhex(fingerprint(source))
    with ZipFile(source) as archive:
        members = list(archive_members(archive))
        names = {name for _, name, _ in members}
        shuffled = sorted(names, key=lambda name: sha256(salt + name.encode()).digest())
        labels = {name: f"Студент {index}" for index, name in enumerate(shuffled, 1)}
        temporary = target.with_suffix(".tmp")
        written = set()
        with ZipFile(temporary, "w") as output:
            for info, name, relative in sorted(members, key=lambda entry: (labels[entry[1]], entry[2])):
                destination = f"{labels[name]}/{relative}"
                if destination in written:
                    raise ValueError("Dataset contains duplicate submission paths")
                written.add(destination)
                output.writestr(ZipInfo(destination), archive.read(info), compress_type=ZIP_DEFLATED)
        with ZipFile(temporary) as output:
            if len(output.infolist()) != len(members) or output.testzip() is not None:
                raise ValueError("Pseudonymized ZIP failed integrity verification")
        temporary.replace(target)
    return len(names)


def prepare_archive(path: Path):
    by_language = {}
    with ZipFile(path) as archive:
        members = list(archive_members(archive))
        for member, student, relative in members:
            language = EXTENSIONS.get(PurePosixPath(relative).suffix.lower())
            if language is None:
                continue
            files = by_language.setdefault(language, {}).setdefault(student, [])
            files.append({"path": relative, "content": base64.b64encode(archive.read(member)).decode("ascii")})
    return by_language


def run_lab(binary: Path, results: Path, archive: Path, student_count: int, implementation: str):
    by_language = prepare_archive(archive)
    coverage = {
        "archive": archive.stem, "students": student_count,
        "sourceStudents": len({student for students in by_language.values() for student in students}),
        "languages": {language: len(students) for language, students in by_language.items()},
        "pairs": 0,
    }
    for language, students in sorted(by_language.items()):
        destination = results / f"{archive.stem}-{language}.json"
        pairs = [
            {"id": f"{left} / {right}", "left": left, "right": right, "label": "unlabeled"}
            for left, right in combinations(students, 2)
        ]
        if not pairs:
            continue
        coverage["pairs"] += len(pairs)
        sources = [
            {"id": student, "language": language, "files": files}
            for student, files in students.items()
        ]
        payload = json.dumps({"sources": sources, "pairs": pairs, "exactTreeNodeLimit": 0, "observational": True}).encode()
        identity = sha256(payload).hexdigest()
        if destination.exists():
            previous = json.loads(destination.read_text(encoding="utf-8"))
            if previous.get("inputSha256") == identity and previous.get("implementationSha256") == implementation:
                continue
        completed = subprocess.run([binary], input=payload, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, check=False)
        if completed.returncode:
            raise RuntimeError(f"{archive.stem} ({language}): analyzer exited {completed.returncode}")
        measured = json.loads(completed.stdout)
        rows = measured["rawResults"]
        if len(rows) != 14 * len(pairs) or any(row.get("skipped", False) for row in rows):
            raise RuntimeError(f"{archive.stem} ({language}): incomplete result")
        if any(row.get("truncated", False) and not row["algorithm"].endswith("-default") for row in rows):
            raise RuntimeError(f"{archive.stem} ({language}): full-input comparison was truncated")
        write_json(destination, {
            "archive": archive.stem, "language": language, "students": len(students),
            "inputSha256": identity, "implementationSha256": implementation, **measured,
        })
    return coverage


def implementation_fingerprint() -> str:
    files = [ANALYZER / name for name in ("go.mod", "go.sum")]
    for directory in ("cmd/experiment", "internal/similarity", "internal/language", "internal/exacthash"):
        files.extend((ANALYZER / directory).rglob("*.go"))
    return sha256("".join(fingerprint(path) for path in sorted(files)).encode()).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT / "artifacts/gitlab-lab-datasets")
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/gitlab-lab-study")
    parser.add_argument("--jobs", type=int, default=1)
    args = parser.parse_args()
    originals = sorted(args.source.glob("*.zip"))
    if not originals or args.jobs < 1:
        parser.error("supply a source directory with ZIPs and at least one worker")
    anonymized = args.output / "pseudonymized"
    results = args.output / "raw"
    anonymized.mkdir(parents=True, exist_ok=True)
    results.mkdir(parents=True, exist_ok=True)
    if anonymized.resolve() == args.source.resolve():
        parser.error("the output must differ from the source directory")

    implementation = implementation_fingerprint()
    copies = []
    for index, source in enumerate(originals, 1):
        target = anonymized / f"Lab-{index:03}.zip"
        copies.append((target, pseudonymize(source, target)))
    write_json(anonymized / "manifest.json", [
        {"archive": path.name, "students": count, "sha256": fingerprint(path)}
        for path, count in copies
    ])
    print(f"Prepared {len(copies)} pseudonymized ZIPs.", flush=True)

    with tempfile.TemporaryDirectory(prefix="anticlone-labs-") as temporary:
        binary = Path(temporary) / "experiment"
        subprocess.run(["go", "build", "-trimpath", "-o", binary, "./cmd/experiment"], cwd=ANALYZER, check=True)
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            futures = [
                pool.submit(run_lab, binary, results, path, count, implementation)
                for path, count in copies
            ]
            coverage = []
            for future in as_completed(futures):
                row = future.result()
                coverage.append(row)
                print(f"{row['archive']}: {row['pairs']} pairs ({len(coverage)}/{len(copies)} ZIPs)", flush=True)
    write_json(args.output / "run.json", {
        "protocol": "gitlab-lab-full-v1", "algorithmLimits": 0, "scope": "project",
        "representation": "tokens", "candidateSelection": "all-pairs",
        "labels": "unlabeled", "host": platform.platform(), "workers": args.jobs,
        "gitRevision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "implementationSha256": implementation,
        "archives": sorted(coverage, key=lambda row: row["archive"]),
    })


if __name__ == "__main__":
    main()
