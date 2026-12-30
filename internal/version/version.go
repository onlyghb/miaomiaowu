package version

import (
	"os"
	"strings"
)

const (
	DefaultUpdateRepo = "onlyghb/miaomiaowu"

	UpdateChannelStable  = "stable"
	UpdateChannelRolling = "rolling"
	DefaultUpdateChannel = UpdateChannelStable
)

var (
	// Version is the current application version, injectable via -ldflags.
	Version = "0.10.1"
	// Commit is the git commit SHA, injectable via -ldflags.
	Commit = ""
	// BuildTime is the UTC build timestamp, injectable via -ldflags.
	BuildTime = ""
	// UpdateRepo is the default GitHub repository ("owner/repo") for self-updates, injectable via -ldflags.
	UpdateRepo = DefaultUpdateRepo
	// UpdateChannel is the default release channel ("stable" or "rolling") for self-updates, injectable via -ldflags.
	UpdateChannel = DefaultUpdateChannel
)

// EffectiveUpdateRepo returns the runtime-configured MMW_UPDATE_REPO if set,
// otherwise the build-time UpdateRepo, falling back to DefaultUpdateRepo.
func EffectiveUpdateRepo() string {
	if envRepo := strings.Trim(strings.TrimSpace(os.Getenv("MMW_UPDATE_REPO")), "/"); envRepo != "" {
		return envRepo
	}
	if repo := strings.Trim(strings.TrimSpace(UpdateRepo), "/"); repo != "" {
		return repo
	}
	return DefaultUpdateRepo
}

// NormalizeUpdateChannel normalizes a raw channel value to "stable" or "rolling",
// falling back to DefaultUpdateChannel ("stable") for empty or unknown values.
func NormalizeUpdateChannel(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case UpdateChannelRolling:
		return UpdateChannelRolling
	case UpdateChannelStable:
		return UpdateChannelStable
	default:
		return DefaultUpdateChannel
	}
}

// EffectiveUpdateChannel returns the runtime-configured MMW_UPDATE_CHANNEL if set,
// otherwise the build-time UpdateChannel, falling back to DefaultUpdateChannel ("stable").
func EffectiveUpdateChannel() string {
	if envChannel := strings.TrimSpace(os.Getenv("MMW_UPDATE_CHANNEL")); envChannel != "" {
		return NormalizeUpdateChannel(envChannel)
	}
	return NormalizeUpdateChannel(UpdateChannel)
}

// ShortCommit returns up to the first 7 characters of Commit.
func ShortCommit() string {
	c := strings.TrimSpace(Commit)
	if len(c) > 7 {
		return c[:7]
	}
	return c
}
