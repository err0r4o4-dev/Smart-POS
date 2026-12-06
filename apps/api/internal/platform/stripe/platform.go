package stripe

import (
	"errors"
	"regexp"
)

// PaymentsMode selects whether connected restaurant payments are off, use the
// Stripe test environment, or move real money.
type PaymentsMode string

const (
	ModeOff  PaymentsMode = "off"
	ModeTest PaymentsMode = "test"
	ModeLive PaymentsMode = "live"
)

var platformKeyPattern = regexp.MustCompile(`^sk_(test|live)_[A-Za-z0-9]{1,200}$`)

// Platform is the SmartPOS Connect platform account. It acts on connected
// restaurant accounts and never holds food revenue itself.
type Platform struct {
	client        *Client
	webhookSecret string
	mode          PaymentsMode
}

// NewPlatform validates that the key, signing secret, mode and public origin
// agree. Errors name settings only, never their values.
func NewPlatform(secret, webhookSecret string, mode PaymentsMode, origin string) (*Platform, error) {
	switch mode {
	case ModeOff:
		return &Platform{mode: ModeOff}, nil
	case ModeTest, ModeLive:
	default:
		return nil, errors.New("Stripe payments mode must be off, test or live")
	}
	live := mode == ModeLive
	if !platformKeyPattern.MatchString(secret) {
		return nil, errors.New("Stripe platform payments require a secret key")
	}
	if (secret[3:7] == "live") != live {
		return nil, errors.New("Stripe platform key does not match the payments mode")
	}
	if !webhookKeyPattern.MatchString(webhookSecret) {
		return nil, errors.New("Stripe platform payments require a Connect webhook signing secret")
	}
	if !safeOrigin(origin, live) {
		return nil, errors.New("Stripe platform payments require a safe public origin")
	}
	return &Platform{client: newClient(secret, origin, live), webhookSecret: webhookSecret, mode: mode}, nil
}

func (platform *Platform) Enabled() bool {
	return platform != nil && platform.mode != ModeOff && platform.client.Configured() && platform.webhookSecret != ""
}

func (platform *Platform) Live() bool {
	return platform.Enabled() && platform.mode == ModeLive
}
