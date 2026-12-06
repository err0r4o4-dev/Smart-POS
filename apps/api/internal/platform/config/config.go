package config

import (
	"encoding/base64"
	"errors"
	"net"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"smartpos/api/internal/platform/stripe"
)

type Config struct {
	Address                   string
	DatabaseURL               string
	Environment               string
	PublicOrigin              string
	AllowedOrigins            []string
	SessionTTL                time.Duration
	SMTPAddr                  string
	SMTPUser                  string
	SMTPPassword              string
	MailFrom                  string
	TrustedProxyIP            netip.Addr
	PaymentSandbox            *stripe.Client
	CustomerPayments          *stripe.CustomerClient
	Platform                  *stripe.Platform
	SingleStoreOrganizationID string
	GoogleClientID            string
	GoogleClientSecret        string
	GoogleRedirectURI         string
	MFAEncryptionKeyID        string
	MFAEncryptionKey          []byte
	StoreAssistantURL         string
	StoreAssistantToken       string
}

func Load() (Config, error) { return Parse(os.Getenv) }

var organizationIDPattern = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)

func Parse(getenv func(string) string) (Config, error) {
	address := getenv("API_ADDR")
	if address == "" {
		address = "127.0.0.1:8080"
	}
	_, port, err := net.SplitHostPort(address)
	number, parseErr := strconv.Atoi(port)
	if err != nil || parseErr != nil || number < 1 || number > 65535 {
		return Config{}, errors.New("API_ADDR must contain a valid host and port")
	}
	databaseURL := getenv("DATABASE_URL")
	if databaseURL == "" {
		return Config{}, errors.New("DATABASE_URL is required")
	}
	if _, err := pgxpool.ParseConfig(databaseURL); err != nil {
		return Config{}, errors.New("DATABASE_URL is invalid")
	}
	environment := getenv("APP_ENV")
	if environment != "development" && environment != "production" {
		return Config{}, errors.New("APP_ENV must be development or production")
	}
	origin := getenv("PUBLIC_ORIGIN")
	parsedOrigin, err := url.Parse(origin)
	if err != nil || parsedOrigin.Host == "" || parsedOrigin.Path != "" || parsedOrigin.RawQuery != "" || parsedOrigin.Fragment != "" || (parsedOrigin.Scheme != "https" && (environment != "development" || parsedOrigin.Scheme != "http")) {
		return Config{}, errors.New("PUBLIC_ORIGIN must be an allowed absolute origin")
	}
	if parsedOrigin.User != nil || (environment == "development" && parsedOrigin.Scheme == "http" && parsedOrigin.Hostname() != "localhost" && parsedOrigin.Hostname() != "127.0.0.1") {
		return Config{}, errors.New("development HTTP origin must be loopback")
	}
	googleID, googleSecret, googleRedirect := getenv("GOOGLE_CLIENT_ID"), getenv("GOOGLE_CLIENT_SECRET"), getenv("GOOGLE_REDIRECT_URI")
	if googleID != "" || googleSecret != "" || googleRedirect != "" {
		if googleID == "" || strings.TrimSpace(googleID) != googleID {
			return Config{}, errors.New("GOOGLE_CLIENT_ID is required and must not have surrounding whitespace")
		}
		if googleSecret == "" || strings.TrimSpace(googleSecret) != googleSecret {
			return Config{}, errors.New("GOOGLE_CLIENT_SECRET is required and must not have surrounding whitespace")
		}
		if googleRedirect != origin+"/api/v1/auth/google/callback" {
			return Config{}, errors.New("GOOGLE_REDIRECT_URI must equal PUBLIC_ORIGIN plus /api/v1/auth/google/callback")
		}
	}
	origins := []string{origin}
	if environment == "development" {
		for _, candidate := range strings.Split(getenv("DEV_ORIGINS"), ",") {
			if candidate = strings.TrimSpace(candidate); candidate != "" {
				parsed, parseErr := url.Parse(candidate)
				if parseErr != nil || parsed.Host == "" || parsed.User != nil || parsed.Path != "" || parsed.Scheme != "http" || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1") {
					return Config{}, errors.New("DEV_ORIGINS must be loopback HTTP origins")
				}
				origins = append(origins, candidate)
			}
		}
	}
	smtpAddr := getenv("SMTP_ADDR")
	if _, _, err := net.SplitHostPort(smtpAddr); err != nil {
		return Config{}, errors.New("SMTP_ADDR must contain a host and port")
	}
	mailFrom := getenv("MAIL_FROM")
	if mailFrom == "" || strings.ContainsAny(mailFrom, "\r\n") {
		return Config{}, errors.New("MAIL_FROM is required")
	}
	if environment == "production" && (getenv("SMTP_USER") == "" || getenv("SMTP_PASSWORD") == "") {
		return Config{}, errors.New("production SMTP authentication is required")
	}
	var trustedProxyIP netip.Addr
	if value := getenv("AUTH_TRUSTED_PROXY_IP"); value != "" {
		trustedProxyIP, err = netip.ParseAddr(value)
		if err != nil || !trustedProxyIP.IsValid() || trustedProxyIP.IsLoopback() || trustedProxyIP.IsUnspecified() || trustedProxyIP.IsMulticast() || trustedProxyIP.Zone() != "" {
			return Config{}, errors.New("AUTH_TRUSTED_PROXY_IP must be a single non-loopback IP address")
		}
		trustedProxyIP = trustedProxyIP.Unmap()
	} else if environment == "production" {
		return Config{}, errors.New("AUTH_TRUSTED_PROXY_IP is required in production")
	}
	hours := 24
	if value := getenv("AUTH_SESSION_HOURS"); value != "" {
		hours, err = strconv.Atoi(value)
		if err != nil || hours < 1 || hours > 720 {
			return Config{}, errors.New("AUTH_SESSION_HOURS must be 1 through 720")
		}
	}
	sandbox, err := stripe.NewSandbox(getenv("STRIPE_TEST_SECRET_KEY"), origin)
	if err != nil {
		return Config{}, err
	}
	if environment != "development" && sandbox.Configured() {
		return Config{}, errors.New("Stripe sandbox is allowed only in development")
	}
	checkoutFlag := getenv("STRIPE_CUSTOMER_CHECKOUT_ENABLED")
	if checkoutFlag != "" && checkoutFlag != "true" && checkoutFlag != "false" {
		return Config{}, errors.New("STRIPE_CUSTOMER_CHECKOUT_ENABLED must be true or false")
	}
	webhookSecret := getenv("STRIPE_CUSTOMER_WEBHOOK_SECRET")
	if environment != "development" && (checkoutFlag == "true" || webhookSecret != "") {
		return Config{}, errors.New("customer Stripe test payments are allowed only in development")
	}
	customerPayments, err := stripe.NewCustomerClient(sandbox, webhookSecret, checkoutFlag == "true")
	if err != nil {
		return Config{}, err
	}
	platform, err := platformPayments(getenv, environment, origin)
	if err != nil {
		return Config{}, err
	}
	singleStore := getenv("SINGLE_STORE_ORGANIZATION_ID")
	if singleStore != "" && !organizationIDPattern.MatchString(singleStore) {
		return Config{}, errors.New("SINGLE_STORE_ORGANIZATION_ID must be one organization UUID")
	}
	keyID, encodedKey := getenv("MFA_ENCRYPTION_KEY_ID"), getenv("MFA_ENCRYPTION_KEY")
	var mfaKey []byte
	if keyID != "" || encodedKey != "" {
		if !regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`).MatchString(keyID) {
			return Config{}, errors.New("MFA_ENCRYPTION_KEY_ID must contain 1 through 100 ASCII letters, digits, dots, underscores or hyphens")
		}
		mfaKey, err = base64.StdEncoding.Strict().DecodeString(encodedKey)
		if err != nil || len(mfaKey) != 32 || base64.StdEncoding.EncodeToString(mfaKey) != encodedKey {
			return Config{}, errors.New("MFA_ENCRYPTION_KEY must be canonical standard Base64 encoding of exactly 32 bytes")
		}
	}
	assistantURL, assistantToken, err := storeAssistantConfig(environment, parsedOrigin, getenv)
	if err != nil {
		return Config{}, err
	}
	return Config{Address: address, DatabaseURL: databaseURL, Environment: environment, PublicOrigin: origin, AllowedOrigins: origins, SessionTTL: time.Duration(hours) * time.Hour, SMTPAddr: smtpAddr, SMTPUser: getenv("SMTP_USER"), SMTPPassword: getenv("SMTP_PASSWORD"), MailFrom: mailFrom, TrustedProxyIP: trustedProxyIP, PaymentSandbox: sandbox, CustomerPayments: customerPayments, Platform: platform, SingleStoreOrganizationID: strings.ToLower(singleStore), GoogleClientID: googleID, GoogleClientSecret: googleSecret, GoogleRedirectURI: googleRedirect, MFAEncryptionKeyID: keyID, MFAEncryptionKey: mfaKey, StoreAssistantURL: assistantURL, StoreAssistantToken: assistantToken}, nil
}

// platformPayments reads the Connect platform settings. Test mode is
// development-only and live mode is production-only; credentials are refused
// while payments are off so a key is never configured without its mode.
func platformPayments(getenv func(string) string, environment, origin string) (*stripe.Platform, error) {
	mode := stripe.PaymentsMode(getenv("STRIPE_PAYMENTS_MODE"))
	if mode == "" {
		mode = stripe.ModeOff
	}
	key, secret := getenv("STRIPE_PLATFORM_SECRET_KEY"), getenv("STRIPE_CONNECT_WEBHOOK_SECRET")
	switch {
	case mode == stripe.ModeOff && (key != "" || secret != ""):
		return nil, errors.New("STRIPE_PAYMENTS_MODE must be test or live when platform Stripe credentials are set")
	case mode == stripe.ModeTest && environment != "development":
		return nil, errors.New("STRIPE_PAYMENTS_MODE=test is allowed only in development")
	case mode == stripe.ModeLive && environment == "development":
		return nil, errors.New("STRIPE_PAYMENTS_MODE=live is not allowed in development")
	case mode == stripe.ModeLive && getenv("STRIPE_LIVE_PAYMENTS_APPROVED") != "true":
		// Real money needs a separate, explicit owner approval of the live pilot.
		return nil, errors.New("STRIPE_PAYMENTS_MODE=live requires STRIPE_LIVE_PAYMENTS_APPROVED=true")
	case mode != stripe.ModeLive && getenv("STRIPE_LIVE_PAYMENTS_APPROVED") != "":
		return nil, errors.New("STRIPE_LIVE_PAYMENTS_APPROVED is only valid with STRIPE_PAYMENTS_MODE=live")
	}
	platform, err := stripe.NewPlatform(key, secret, mode, origin)
	if err != nil {
		return nil, errors.New("STRIPE_PAYMENTS_MODE, STRIPE_PLATFORM_SECRET_KEY and STRIPE_CONNECT_WEBHOOK_SECRET are invalid: " + err.Error())
	}
	return platform, nil
}

func storeAssistantConfig(environment string, origin *url.URL, getenv func(string) string) (string, string, error) {
	switch getenv("STORE_ASSISTANT_ENABLED") {
	case "", "false":
		return "", "", nil
	case "true":
	default:
		return "", "", errors.New("STORE_ASSISTANT_ENABLED must be true or false")
	}
	if host := origin.Hostname(); environment != "development" || (host != "localhost" && host != "127.0.0.1") {
		return "", "", errors.New("STORE_ASSISTANT_ENABLED requires a loopback development origin")
	}
	endpoint := getenv("STORE_ASSISTANT_AI_URL")
	if endpoint != "http://ai:8001" && endpoint != "http://127.0.0.1:8001" && endpoint != "http://localhost:8001" {
		return "", "", errors.New("STORE_ASSISTANT_AI_URL must point to the local SmartPOS AI service on port 8001")
	}
	if endpoint != "http://ai:8001" && getenv("API_ADDR") != "" {
		host, _, err := net.SplitHostPort(getenv("API_ADDR"))
		ip, parseErr := netip.ParseAddr(host)
		if err != nil || parseErr != nil || !ip.IsLoopback() {
			return "", "", errors.New("API_ADDR must bind to a loopback IP when the native store assistant is enabled")
		}
	}
	token := getenv("AI_STORE_ASSISTANT_TOKEN")
	if !regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`).MatchString(token) {
		return "", "", errors.New("AI_STORE_ASSISTANT_TOKEN must contain 32 through 128 URL-safe characters")
	}
	return endpoint, token, nil
}
