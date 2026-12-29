package handler

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFetchPeerCertChain(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()
	hostPort := strings.TrimPrefix(server.URL, "https://")
	host, portText, _ := strings.Cut(hostPort, ":")
	var port int
	_, _ = fmt.Sscanf(portText, "%d", &port)
	certs, err := fetchPeerCertChain(t.Context(), host, port, host, "")
	if err != nil {
		t.Fatal(err)
	}
	want := server.TLS.Certificates[0].Certificate[0]
	if !bytes.Equal(certs[0].Raw, want) {
		t.Fatalf("peer leaf cert raw mismatch: got %d bytes, want %d bytes", len(certs[0].Raw), len(want))
	}
}
