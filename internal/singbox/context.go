package singbox

import (
	"context"

	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/include"
)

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
