package worker

import "strings"

func Count(jobs []string) []int {
  result := make([]int, len(jobs))
  for i, text := range jobs {
    result[i] = len(strings.Fields(text))
  }
  return result
}
