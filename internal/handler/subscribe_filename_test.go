package handler

import "testing"

func TestSanitizeSubscribeFilename(t *testing.T) {
	for _, invalid := range []string{"", "   ", "../a.yaml", "../a.json", "dir/a.yaml", `dir\a.yaml`, "bad\x00.json", "bad\n.yaml"} {
		if _, err := sanitizeSubscribeFilename(invalid); err == nil {
			t.Errorf("unsafe filename %q accepted", invalid)
		}
		if _, err := sanitizeSubscribeFilenameWithDefaultExt(invalid, ".json"); err == nil {
			t.Errorf("unsafe filename %q accepted with .json default", invalid)
		}
	}

	cases := []struct {
		name       string
		defaultExt string
		want       string
	}{
		{name: "safe", defaultExt: ".yaml", want: "safe.yaml"},
		{name: "safe", defaultExt: ".json", want: "safe.json"},
		{name: "sub.json", defaultExt: ".yaml", want: "sub.json"},
		{name: "sub.JSON", defaultExt: ".yaml", want: "sub.JSON"},
		{name: "sub.yaml", defaultExt: ".json", want: "sub.yaml"},
		{name: "sub.yml", defaultExt: ".json", want: "sub.yml"},
	}
	for _, tc := range cases {
		got, err := sanitizeSubscribeFilenameWithDefaultExt(tc.name, tc.defaultExt)
		if err != nil || got != tc.want {
			t.Fatalf("sanitizeSubscribeFilenameWithDefaultExt(%q, %q) = %q, %v; want %q", tc.name, tc.defaultExt, got, err, tc.want)
		}
	}

	if got, err := sanitizeSubscribeFilename("safe"); err != nil || got != "safe.yaml" {
		t.Fatalf("sanitize safe filename = %q, %v", got, err)
	}
	if got, err := sanitizeSubscribeFilename("singbox.json"); err != nil || got != "singbox.json" {
		t.Fatalf("sanitize singbox.json = %q, %v", got, err)
	}
}
