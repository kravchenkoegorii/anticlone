import csv
from collections import defaultdict
from io import StringIO


def totals(csv_text: str) -> dict[str, int]:
    result: dict[str, int] = defaultdict(int)
    for row in csv.DictReader(StringIO(csv_text)):
        result[row["category"].strip()] += int(row["amount"])
    return dict(result)
