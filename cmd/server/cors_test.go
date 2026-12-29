package main

import (
	"slices"
	"testing"
)

func TestParseAllowedOrigins(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want []string
	}{
		{
			name: "empty string defaults to wildcard",
			raw:  "",
			want: []string{"*"},
		},
		{
			name: "only commas and whitespace defaults to wildcard",
			raw:  " , ,  ",
			want: []string{"*"},
		},
		{
			name: "single origin trimmed",
			raw:  " https://example.com ",
			want: []string{"https://example.com"},
		},
		{
			name: "multiple origins trimmed and empty parts skipped",
			raw:  "https://a.example.com, , http://localhost:3000 ,https://b.example.com,",
			want: []string{"https://a.example.com", "http://localhost:3000", "https://b.example.com"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := parseAllowedOrigins(tt.raw)
			if !slices.Equal(got, tt.want) {
				t.Fatalf("parseAllowedOrigins(%q) = %v, want %v", tt.raw, got, tt.want)
			}
		})
	}
}
