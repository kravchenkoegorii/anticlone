package main

import (
	"fmt"
	"os"

	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/capabilities"
)

func main() {
	registry := capabilities.DefaultRegistry()
	fmt.Fprintf(os.Stdout, "analyzer scaffold ready: %d languages, %d algorithms\n", len(registry.Languages), len(registry.Algorithms))
}
