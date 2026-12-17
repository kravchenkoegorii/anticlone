#!/usr/bin/env python3
"""Split downloaded GitLab repository archives into upload-ready lab ZIPs."""

from __future__ import annotations

import csv
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path


MIN_STUDENTS = 4
LANGUAGES = {
    ".c": "C", ".h": "C/C++", ".cc": "C++", ".cpp": "C++", ".cxx": "C++",
    ".cs": "C#", ".go": "Go", ".java": "Java", ".js": "JavaScript",
    ".jsx": "JavaScript", ".kt": "Kotlin", ".py": "Python", ".rs": "Rust",
    ".ts": "TypeScript", ".tsx": "TypeScript", ".php": "PHP", ".rb": "Ruby",
}


def clean_parts(name: str) -> list[str]:
    return [part for part in name.replace("\\", "/").split("/") if part and part != "."]


def safe_name(value: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._-]+", "-", value).strip("-._")
    return value or "unnamed"


def inspect_archive(path: Path):
    with zipfile.ZipFile(path) as archive:
        entries = []
        for info in archive.infolist():
            parts = clean_parts(info.filename)
            if info.is_dir() or len(parts) < 2:
                continue
            # Repository exports normally have one generated root directory.
            # If not, the first component still acts as the student directory.
            student = parts[1] if len(parts) >= 3 else parts[0]
            if len(parts) >= 3:
                lab = parts[2]
                relative = parts[3:]
            else:
                lab = None
                relative = parts[1:]
            entries.append((info.filename, student, lab, relative))
        students = sorted({entry[1] for entry in entries})
        labs_by_student: dict[str, set[str]] = defaultdict(set)
        for _, student, lab, _ in entries:
            if lab:
                labs_by_student[student].add(lab)
        lab_counts = Counter(lab for labs in labs_by_student.values() for lab in labs)
        return archive, students, labs_by_student, lab_counts


def main() -> int:
    source_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "artifacts/gitlab-import")
    output_dir = Path(sys.argv[2] if len(sys.argv) > 2 else "artifacts/gitlab-lab-datasets")
    output_dir.mkdir(parents=True, exist_ok=True)
    for old in output_dir.glob("*.zip"):
        old.unlink()

    rows = []
    skipped_small = []
    skipped_no_labs = []
    created = 0

    for source in sorted(source_dir.glob("*.zip")):
        with zipfile.ZipFile(source) as archive:
            entries = []
            for info in archive.infolist():
                parts = clean_parts(info.filename)
                # Require a student/lab/file path. Direct files such as
                # student/README.md are metadata, not a laboratory folder.
                if info.is_dir() or len(parts) < 4:
                    continue
                student, lab = parts[1], parts[2]
                entries.append((info, student, lab, parts[3:]))
            students = sorted({student for _, student, _, _ in entries})
            if len(students) < MIN_STUDENTS:
                skipped_small.append((source.name, len(students)))
                continue
            lab_students: dict[str, set[str]] = defaultdict(set)
            for _, student, lab, _ in entries:
                lab_students[lab].add(student)
            candidates = {lab: sorted(people) for lab, people in lab_students.items() if len(people) >= MIN_STUDENTS}
            if not candidates:
                skipped_no_labs.append((source.name, len(students)))
                continue

            for lab, lab_people in sorted(candidates.items()):
                base = safe_name(f"{source.stem}__{lab}")
                destination = output_dir / f"{base}.zip"
                language_counts = Counter()
                with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED) as out:
                    for info, student, entry_lab, relative in entries:
                        if entry_lab != lab or student not in lab_people or not relative:
                            continue
                        output_name = "/".join([student, *relative])
                        out.writestr(output_name, archive.read(info.filename))
                        language = LANGUAGES.get(Path(relative[-1]).suffix.lower())
                        if language:
                            language_counts[language] += 1
                created += 1
                rows.append({
                    "archive": destination.name,
                    "source_archive": source.name,
                    "group_or_course": source.stem.split("__", 1)[0],
                    "lab": lab,
                    "students": len(lab_people),
                    "languages": ", ".join(name for name, _ in language_counts.most_common()) or "Unknown",
                    "files": sum(language_counts.values()),
                })

    manifest = output_dir / "manifest.csv"
    with manifest.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["archive", "source_archive", "group_or_course", "lab", "students", "languages", "files"])
        writer.writeheader()
        writer.writerows(rows)

    print(f"Created lab archives: {created}")
    print(f"Skipped source archives with fewer than {MIN_STUDENTS} students: {len(skipped_small)}")
    print(f"Skipped source archives without a common lab: {len(skipped_no_labs)}")
    print(f"Manifest: {manifest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
