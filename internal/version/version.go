package version

import (
	"os"
	"strings"
)

const DefaultUpdateRepo = "onlyghb/miaomiaowu"

var (
	// Version is the current application version, injectable via -ldflags.
	Version = "0.10.1"
	// Commit is the git commit SHA, injectable via -ldflags.
	Commit = ""
	// BuildTime is the UTC build timestamp, injectable via -ldflags.
	BuildTime = ""
	// UpdateRepo is the default GitHub repository ("owner/repo") for self-updates, injectable via -ldflags.
	UpdateRepo = DefaultUpdateRepo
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

// ShortCommit returns up to the first 7 characters of Commit.
func ShortCommit() string {
	c := strings.TrimSpace(Commit)
	if len(c) > 7 {
		return c[:7]
	}
	return c
}
