package stripe

import (
	"strings"
	"testing"
)

func TestNewPlatformModeKeyAgreement(test *testing.T) {
	const secret = "whsec_synthetic0123456789"
	for _, item := range []struct {
		name, key, webhook, origin string
		mode                       PaymentsMode
		valid, enabled, live       bool
	}{
		{"off by default", "", "", "http://localhost:8088", ModeOff, true, false, false},
		{"test mode", "sk_test_synthetic", secret, "http://localhost:8088", ModeTest, true, true, false},
		{"live mode", "sk_live_synthetic", secret, "https://shop.example", ModeLive, true, true, true},
		{"live key in test mode", "sk_live_synthetic", secret, "http://localhost:8088", ModeTest, false, false, false},
		{"test key in live mode", "sk_test_synthetic", secret, "https://shop.example", ModeLive, false, false, false},
		{"missing webhook secret", "sk_test_synthetic", "", "http://localhost:8088", ModeTest, false, false, false},
		{"missing key", "", secret, "http://localhost:8088", ModeTest, false, false, false},
		{"publishable key", "pk_test_synthetic", secret, "http://localhost:8088", ModeTest, false, false, false},
		{"malformed webhook secret", "sk_test_synthetic", "whsec_short", "http://localhost:8088", ModeTest, false, false, false},
		{"unknown mode", "sk_test_synthetic", secret, "http://localhost:8088", PaymentsMode("prod"), false, false, false},
		{"live over http", "sk_live_synthetic", secret, "http://localhost:8088", ModeLive, false, false, false},
		{"unsafe origin", "sk_test_synthetic", secret, "http://example.test", ModeTest, false, false, false},
	} {
		test.Run(item.name, func(test *testing.T) {
			platform, err := NewPlatform(item.key, item.webhook, item.mode, item.origin)
			if (err == nil) != item.valid {
				test.Fatalf("valid=%v err=%v", item.valid, err)
			}
			if err != nil {
				if strings.Contains(err.Error(), "sk_") || strings.Contains(err.Error(), "whsec_") || strings.Contains(err.Error(), "pk_") {
					test.Fatal("configuration error exposed a credential shape")
				}
				return
			}
			if platform.Enabled() != item.enabled || platform.Live() != item.live {
				test.Fatalf("enabled=%v live=%v", platform.Enabled(), platform.Live())
			}
		})
	}
}

func TestNilPlatformIsDisabled(test *testing.T) {
	var platform *Platform
	if platform.Enabled() || platform.Live() {
		test.Fatal("nil platform must be disabled")
	}
}
