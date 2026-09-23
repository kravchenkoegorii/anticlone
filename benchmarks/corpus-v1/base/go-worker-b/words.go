package worker

import "unicode"

func WordTotals(inputs []string) []int {
  totals := make([]int, 0, len(inputs))
  for _, input := range inputs {
    inside, count := false, 0
    for _, letter := range input {
      if unicode.IsSpace(letter) { inside = false } else if !inside { count++; inside = true }
    }
    totals = append(totals, count)
  }
  return totals
}
