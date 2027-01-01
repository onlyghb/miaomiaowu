package singbox

import (
	"context"
	"regexp"
	"strings"

	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/include"
)

var buildTagStubErrRe = regexp.MustCompile(`(?i)([^:\r\n]+?)\s+is not included in this build,\s*rebuild with -tags\s+([^\s,()]+(?:,[^\s,()]+)*)`)

// Context returns a context populated with all sing-box v1.14.x registries
// (inbounds, outbounds, endpoints, DNS transports, services, certificate providers).
func Context(ctx context.Context) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return include.Context(ctx)
}

// Version returns the embedded sing-box core version string.
func Version() string {
	return C.Version
}

// ParseBuildTagStubError recognizes compiled-out sing-box stub errors such as
// "naive outbound is not included in this build, rebuild with -tags with_naive_outbound"
// and extracts the feature name and required build tag(s).
func ParseBuildTagStubError(err error) (feature, tags string, ok bool) {
	if err == nil {
		return "", "", false
	}
	m := buildTagStubErrRe.FindStringSubmatch(err.Error())
	if len(m) != 3 {
		return "", "", false
	}
	feature = strings.TrimSpace(m[1])
	tags = strings.TrimSpace(m[2])
	if feature == "" || tags == "" {
		return "", "", false
	}
	return feature, tags, true
}
