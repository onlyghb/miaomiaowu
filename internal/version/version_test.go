package version

import "testing"

func TestNormalizeUpdateChannel(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{name: "empty defaults to stable", raw: "", want: UpdateChannelStable},
		{name: "whitespace defaults to stable", raw: "   ", want: UpdateChannelStable},
		{name: "stable exact", raw: "stable", want: UpdateChannelStable},
		{name: "stable uppercase trimmed", raw: " STABLE ", want: UpdateChannelStable},
		{name: "rolling exact", raw: "rolling", want: UpdateChannelRolling},
		{name: "rolling mixed case trimmed", raw: "  RoLlInG\t", want: UpdateChannelRolling},
		{name: "unknown falls back to stable", raw: "beta", want: UpdateChannelStable},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := NormalizeUpdateChannel(tc.raw); got != tc.want {
				t.Errorf("NormalizeUpdateChannel(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}

func TestEffectiveUpdateChannel(t *testing.T) {
	origChannel := UpdateChannel
	t.Cleanup(func() {
		UpdateChannel = origChannel
	})

	UpdateChannel = DefaultUpdateChannel
	t.Setenv("MMW_UPDATE_CHANNEL", "")
	if got := EffectiveUpdateChannel(); got != UpdateChannelStable {
		t.Fatalf("expected default channel %q, got %q", UpdateChannelStable, got)
	}

	t.Setenv("MMW_UPDATE_CHANNEL", "rolling")
	if got := EffectiveUpdateChannel(); got != UpdateChannelRolling {
		t.Fatalf("expected env channel %q, got %q", UpdateChannelRolling, got)
	}

	t.Setenv("MMW_UPDATE_CHANNEL", "  ROLLING ")
	if got := EffectiveUpdateChannel(); got != UpdateChannelRolling {
		t.Fatalf("expected normalized env channel %q, got %q", UpdateChannelRolling, got)
	}

	t.Setenv("MMW_UPDATE_CHANNEL", "invalid-channel")
	if got := EffectiveUpdateChannel(); got != UpdateChannelStable {
		t.Fatalf("expected fallback to %q for unknown env value, got %q", UpdateChannelStable, got)
	}

	t.Setenv("MMW_UPDATE_CHANNEL", "")
	UpdateChannel = UpdateChannelRolling
	if got := EffectiveUpdateChannel(); got != UpdateChannelRolling {
		t.Fatalf("expected build-time channel %q when env is empty, got %q", UpdateChannelRolling, got)
	}
}

func TestEffectiveUpdateRepo(t *testing.T) {
	origRepo := UpdateRepo
	t.Cleanup(func() {
		UpdateRepo = origRepo
	})

	UpdateRepo = DefaultUpdateRepo
	t.Setenv("MMW_UPDATE_REPO", "")
	if got := EffectiveUpdateRepo(); got != "onlyghb/pandahouse" {
		t.Fatalf("expected default repo %q, got %q", "onlyghb/pandahouse", got)
	}

	t.Setenv("MMW_UPDATE_REPO", "example/custom-repo")
	if got := EffectiveUpdateRepo(); got != "example/custom-repo" {
		t.Fatalf("expected env repo %q, got %q", "example/custom-repo", got)
	}

	t.Setenv("MMW_UPDATE_REPO", "  /example/custom-repo/  ")
	if got := EffectiveUpdateRepo(); got != "example/custom-repo" {
		t.Fatalf("expected trimmed env repo %q, got %q", "example/custom-repo", got)
	}

	t.Setenv("MMW_UPDATE_REPO", " / ")
	UpdateRepo = "  /fork-owner/pandahouse/ "
	if got := EffectiveUpdateRepo(); got != "fork-owner/pandahouse" {
		t.Fatalf("expected build-time repo %q when env trims to empty, got %q", "fork-owner/pandahouse", got)
	}

	t.Setenv("MMW_UPDATE_REPO", "")
	UpdateRepo = "   "
	if got := EffectiveUpdateRepo(); got != "onlyghb/pandahouse" {
		t.Fatalf("expected fallback to default repo %q when UpdateRepo is blank, got %q", "onlyghb/pandahouse", got)
	}
}
