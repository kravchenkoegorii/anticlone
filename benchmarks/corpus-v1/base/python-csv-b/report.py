def category_totals(source: str) -> dict[str, int]:
    lines = [line.split(",") for line in source.strip().splitlines()]
    header, rows = lines[0], lines[1:]
    category_index = header.index("category")
    amount_index = header.index("amount")
    output: dict[str, int] = {}
    for values in rows:
        label = values[category_index].strip()
        output[label] = output.get(label, 0) + int(values[amount_index])
    return output
