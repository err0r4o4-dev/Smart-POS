package storefront

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"smartpos/api/internal/modules/pricing"
	"smartpos/api/internal/modules/restaurant"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

var ErrInput = errors.New("invalid storefront input")
var ErrConflict = errors.New("storefront state conflict")
var ErrNotFound = errors.New("storefront resource not found")
var ErrClosed = errors.New("storefront not accepting orders")
var ErrQuote = errors.New("storefront quote changed")
var ErrStock = errors.New("storefront stock unavailable")

// ErrPaymentsUnavailable: the restaurant has no ready connected account with
// PromptPay enabled, so no online payment may start.
var ErrPaymentsUnavailable = errors.New("restaurant cannot take online payment")

// ErrRetryLater: a valid provider event arrived before its session was bound;
// the provider must redeliver it.
var ErrRetryLater = errors.New("payment evidence not yet bindable")

// ErrEventIgnored: an authenticated Connect event of a type SmartPOS does not use.
var ErrEventIgnored = errors.New("payment event ignored")
var uuidPattern = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)
var tokenPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)
var slugPattern = regexp.MustCompile(`^[a-z][a-z0-9-]{2,49}$`)
var randomSlugPattern = regexp.MustCompile(`^s-[0-9a-f]{16}$`)

// generateRandomSlug allocates a 64-bit cryptographically random storefront URL
// slug (s-<16 lowercase hex chars>) so store links are non-enumerable and never
// leak internal IDs or store names.
func generateRandomSlug() (string, error) {
	var raw [8]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return "s-" + hex.EncodeToString(raw[:]), nil
}

var phonePattern = regexp.MustCompile(`^[0-9+() .-]{3,30}$`)
var coverImagePattern = regexp.MustCompile(`^/images/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.](webp|jpg|jpeg|png|avif)$`)

type RatingSummary struct {
	AverageRating *float64 `json:"average_rating"`
	ReviewCount   int64    `json:"review_count"`
}

type Settings struct {
	RecentReviews           []PublicStoreReview `json:"recent_reviews,omitempty"`
	RatingSummary           *RatingSummary      `json:"rating_summary,omitempty"`
	OpeningHours            *OpeningHours       `json:"opening_hours,omitempty"`
	CoverImageURL           string              `json:"cover_image_url,omitempty"`
	CategoryCodes           []string            `json:"category_codes"`
	DeliveryEnabled         bool                `json:"delivery_enabled"`
	ShippingFee             string              `json:"shipping_fee"`
	Slug                    string              `json:"slug"`
	Name                    string              `json:"name"`
	Description             string              `json:"description"`
	ContactPhone            string              `json:"contact_phone"`
	PickupInstructions      string              `json:"pickup_instructions"`
	TerminalID              string              `json:"terminal_id,omitempty"`
	OnlineTerminalID        string              `json:"online_terminal_id,omitempty"`
	Published               bool                `json:"published"`
	AcceptingOrders         bool                `json:"accepting_orders"`
	CustomerCheckoutEnabled bool                `json:"customer_checkout_enabled,omitempty"`
	// PaymentMode is "off", "test" or "live" in public settings only.
	PaymentMode string `json:"payment_mode,omitempty"`
	// PromptPayAvailable is exposed only when public checkout can offer PromptPay.
	PromptPayAvailable bool `json:"promptpay_available,omitempty"`
	// CashAvailable is exposed in public settings when customers may pay cash
	// at pickup or at the table (never for delivery).
	CashAvailable bool   `json:"cash_available,omitempty"`
	Revision      int64  `json:"revision"`
	BranchID      string `json:"branch_id,omitempty"`
	LocationID    string `json:"stock_location_id,omitempty"`
}
type SettingsInput struct {
	OpeningHours       *OpeningHours `json:"opening_hours,omitempty"`
	CoverImageURL      *string       `json:"cover_image_url,omitempty"`
	CategoryCodes      []string      `json:"category_codes"`
	DeliveryEnabled    bool          `json:"delivery_enabled"`
	ShippingFee        string        `json:"shipping_fee"`
	Slug               string        `json:"slug"`
	Name               string        `json:"name"`
	Description        string        `json:"description"`
	ContactPhone       string        `json:"contact_phone"`
	PickupInstructions string        `json:"pickup_instructions"`
	TerminalID         string        `json:"terminal_id"`
	OnlineTerminalID   string        `json:"online_terminal_id"`
	Published          bool          `json:"published"`
	AcceptingOrders    bool          `json:"accepting_orders"`
	Revision           int64         `json:"revision"`
}
type Product struct {
	VariantID      string                             `json:"variant_id"`
	ProductName    string                             `json:"product_name"`
	VariantName    string                             `json:"variant_name"`
	SKU            string                             `json:"sku"`
	Unit           string                             `json:"unit"`
	UnitType       string                             `json:"unit_type"`
	UnitPrice      string                             `json:"unit_price"`
	Available      *string                            `json:"available"`
	StockPolicy    string                             `json:"stock_policy"`
	Saleable       bool                               `json:"saleable"`
	Published      bool                               `json:"published"`
	IsSoldOut      bool                               `json:"is_sold_out"`
	ModifierGroups []restaurant.SaleableModifierGroup `json:"modifier_groups,omitempty"`
}
type Page[T any] struct {
	Items    []T `json:"items"`
	Total    int `json:"total"`
	Page     int `json:"page"`
	PageSize int `json:"page_size"`
}
type ItemInput struct {
	VariantID string                          `json:"variant_id"`
	Quantity  string                          `json:"quantity"`
	Choices   []restaurant.MenuModifierChoice `json:"choices,omitempty"`
}
type QuoteInput struct {
	Items       []ItemInput `json:"items"`
	Fulfillment string      `json:"fulfillment"`
	TableToken  string      `json:"table_token,omitempty"`
}
type OrderInput struct {
	Fulfillment     string `json:"fulfillment"`
	TableToken      string `json:"table_token,omitempty"`
	DeliveryAddress string `json:"delivery_address"`
	// DeliveryLat/DeliveryLon are the customer's required map pin for DELIVERY.
	DeliveryLat  *float64    `json:"delivery_latitude,omitempty"`
	DeliveryLon  *float64    `json:"delivery_longitude,omitempty"`
	Items        []ItemInput `json:"items"`
	QuoteID      string      `json:"quote_id"`
	CustomerName string      `json:"customer_name"`
	ContactPhone string      `json:"contact_phone"`
	CustomerNote string      `json:"customer_note"`
	AccessToken  string      `json:"access_token"`
	// PaymentMethod is PROMPTPAY (prepaid online, the legacy default) or CASH
	// (paid at handover). Cash is pickup-only until delivery settlement exists.
	PaymentMethod string `json:"payment_method,omitempty"`
}

const (
	PaymentPromptPay = "PROMPTPAY"
	PaymentCash      = "CASH"
)

// requiresPrepayment reports whether staff must see a paid online attempt
// before preparing the order. Cash is collected when the order is handed over.
func requiresPrepayment(method string) bool { return method != PaymentCash }

type Line struct {
	VariantID       string                          `json:"variant_id"`
	ProductName     string                          `json:"product_name"`
	VariantName     string                          `json:"variant_name"`
	SKU             string                          `json:"sku"`
	Unit            string                          `json:"unit"`
	Quantity        string                          `json:"quantity"`
	UnitPrice       string                          `json:"unit_price"`
	LineTotal       string                          `json:"line_total"`
	LineKey         string                          `json:"line_key,omitempty"`
	SelectedOptions []restaurant.PricedMenuModifier `json:"selected_options,omitempty"`
	baseUnitPrice   string
}
type Quote struct {
	TableCode   string `json:"table_code,omitempty"`
	Fulfillment string `json:"fulfillment"`
	Subtotal    string `json:"subtotal"`
	ShippingFee string `json:"shipping_fee"`
	ID          string `json:"quote_id"`
	Items       []Line `json:"items"`
	Total       string `json:"estimated_total"`
	Currency    string `json:"currency"`
}
type Event struct {
	Status    string    `json:"status"`
	Message   string    `json:"message"`
	CreatedAt time.Time `json:"created_at"`
}
type Order struct {
	QueueNumber        string                       `json:"queue_number,omitempty"`
	StoreQueue         *[]restaurant.StoreQueueItem `json:"store_queue,omitempty"`
	StockPolicy        string                       `json:"stock_policy"`
	Fulfillment        string                       `json:"fulfillment"`
	TableCode          string                       `json:"table_code,omitempty"`
	DeliveryAddress    string                       `json:"delivery_address,omitempty"`
	ShippingFee        string                       `json:"shipping_fee"`
	Subtotal           string                       `json:"subtotal"`
	ID                 string                       `json:"id"`
	Number             string                       `json:"number"`
	Status             string                       `json:"status"`
	PaymentStatus      string                       `json:"payment_status"`
	PaymentMethod      string                       `json:"payment_method"`
	CustomerName       string                       `json:"customer_name,omitempty"`
	ContactPhone       string                       `json:"contact_phone,omitempty"`
	CustomerNote       string                       `json:"customer_note,omitempty"`
	StoreName          string                       `json:"store_name"`
	StorePhone         string                       `json:"store_phone"`
	PickupInstructions string                       `json:"pickup_instructions"`
	EstimatedTotal     string                       `json:"estimated_total"`
	FinalTotal         *string                      `json:"final_total"`
	ReceiptNumber      *string                      `json:"receipt_number"`
	BranchID           string                       `json:"branch_id,omitempty"`
	TerminalID         string                       `json:"terminal_id,omitempty"`
	CartID             *string                      `json:"cart_id,omitempty"`
	SaleID             *string                      `json:"sale_id,omitempty"`
	Revision           int64                        `json:"revision"`
	CreatedAt          time.Time                    `json:"created_at"`
	ExpiresAt          time.Time                    `json:"expires_at"`
	Items              []Line                       `json:"items"`
	Events             []Event                      `json:"events"`
	ReviewEligible     bool                         `json:"review_eligible,omitempty"`
	Review             *CustomerReview              `json:"review,omitempty"`
}

type TrackingInput struct {
	OrderID           string `json:"order_id"`
	AccessToken       string `json:"access_token"`
	IncludeStoreQueue bool   `json:"include_store_queue,omitempty"`
}
type TransitionInput struct {
	Status   string `json:"status"`
	Message  string `json:"message"`
	Revision int64  `json:"revision"`
}
type PublishInput struct {
	Published bool  `json:"published"`
	IsSoldOut bool  `json:"is_sold_out"`
	Revision  int64 `json:"revision"`
}

func text(value string, maximum int, required bool) bool {
	return utf8.RuneCountInString(value) <= maximum && (!required || strings.TrimSpace(value) != "") && !strings.ContainsAny(value, "\x00\r\n")
}
func digest(value any) string {
	encoded, _ := json.Marshal(value)
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:])
}
func accessHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
func money(value int64) string { return fmt.Sprintf("%d.%02d", value/100, value%100) }
func normalizeItems(items []ItemInput) error {
	if len(items) == 0 || len(items) > 100 {
		return ErrInput
	}
	seen := map[string]bool{}
	for index := range items {
		items[index].VariantID = strings.ToLower(items[index].VariantID)
		item := &items[index]
		if !uuidPattern.MatchString(item.VariantID) || len(item.Choices) > 20 {
			return ErrInput
		}
		choices := make([]restaurant.MenuModifierChoice, 0, len(item.Choices))
		groups := make(map[string]bool, len(item.Choices))
		for _, choice := range item.Choices {
			id := strings.ToLower(choice.GroupID)
			if !uuidPattern.MatchString(id) || groups[id] || len(choice.OptionIDs) < 1 || len(choice.OptionIDs) > 30 {
				return ErrInput
			}
			groups[id] = true
			options := map[string]bool{}
			ids := make([]string, 0, len(choice.OptionIDs))
			for _, raw := range choice.OptionIDs {
				option := strings.ToLower(raw)
				if !uuidPattern.MatchString(option) || options[option] {
					return ErrInput
				}
				options[option] = true
				ids = append(ids, option)
			}
			sort.Strings(ids)
			choices = append(choices, restaurant.MenuModifierChoice{GroupID: id, OptionIDs: ids})
		}
		sort.Slice(choices, func(i, j int) bool { return choices[i].GroupID < choices[j].GroupID })
		item.Choices = choices
		key := orderLineKey(*item)
		if seen[key] {
			return ErrInput
		}
		seen[key] = true
	}
	sort.Slice(items, func(left, right int) bool { return orderLineKey(items[left]) < orderLineKey(items[right]) })
	return nil
}

func orderLineKey(item ItemInput) string {
	if len(item.Choices) == 0 {
		return item.VariantID
	}
	return item.VariantID + ":" + digest(item.Choices)
}
func (input *SettingsInput) validate() error {
	if path := input.CoverImageURL; path != nil && *path != "" && (len(*path) > 300 || !coverImagePattern.MatchString(*path)) {
		return ErrInput
	}
	if !input.OpeningHours.valid() {
		return ErrInput
	}
	if err := validateFoodCategories(input.CategoryCodes); err != nil {
		return err
	}
	if input.ShippingFee == "" {
		input.ShippingFee = "0.00"
	}
	fee, err := pricing.Decimal(input.ShippingFee, 2)
	if err != nil || fee > 99999999 {
		return ErrInput
	}
	input.ShippingFee = pricing.Money(fee)
	// Slugs are server-generated and immutable; ignore any client-supplied value.
	input.Slug = ""
	input.Name = strings.TrimSpace(input.Name)
	input.ContactPhone = strings.TrimSpace(input.ContactPhone)
	input.TerminalID = strings.ToLower(input.TerminalID)
	input.OnlineTerminalID = strings.ToLower(input.OnlineTerminalID)
	if input.TerminalID == "" && (input.OnlineTerminalID != "" || input.Published || input.AcceptingOrders) {
		return ErrInput
	}
	if input.OnlineTerminalID != "" && (!uuidPattern.MatchString(input.OnlineTerminalID) || input.OnlineTerminalID == input.TerminalID) {
		return ErrInput
	}
	if !text(input.Name, 200, true) || !text(input.Description, 1000, false) || !text(input.PickupInstructions, 1000, false) || !text(input.ContactPhone, 30, false) || (input.TerminalID != "" && !uuidPattern.MatchString(input.TerminalID)) || input.Revision < 0 || (input.AcceptingOrders && !input.Published) {
		return ErrInput
	}
	return nil
}
func (shop Settings) orderTerminalID() string {
	if shop.OnlineTerminalID != "" {
		return shop.OnlineTerminalID
	}
	return shop.TerminalID
}
func (input *OrderInput) validate() error {
	input.Fulfillment = fulfillmentMode(input.Fulfillment)
	input.DeliveryAddress = strings.TrimSpace(input.DeliveryAddress)
	if input.Fulfillment != "PICKUP" && input.Fulfillment != "DELIVERY" || !text(input.DeliveryAddress, maxDeliveryAddress, input.Fulfillment == "DELIVERY") || input.Fulfillment == "PICKUP" && input.DeliveryAddress != "" || input.TableToken != "" && !tokenPattern.MatchString(input.TableToken) || input.TableToken != "" && input.Fulfillment != "PICKUP" {
		return ErrInput
	}
	pinned := input.DeliveryLat != nil && input.DeliveryLon != nil
	if input.Fulfillment == "DELIVERY" && (!pinned || !(&nativeDeliveryPoint{*input.DeliveryLat, *input.DeliveryLon}).valid()) || input.Fulfillment == "PICKUP" && (input.DeliveryLat != nil || input.DeliveryLon != nil) {
		return ErrInput
	}
	input.CustomerName = strings.TrimSpace(input.CustomerName)
	input.ContactPhone = strings.TrimSpace(input.ContactPhone)
	input.CustomerNote = strings.TrimSpace(input.CustomerNote)
	// A table guest is identified by the scanned table, so name and phone are
	// optional there; the server names the order after the table.
	table := input.TableToken != ""
	if !text(input.CustomerName, 200, !table) || !(table && input.ContactPhone == "" || phonePattern.MatchString(input.ContactPhone)) || !text(input.CustomerNote, 1000, false) || !tokenPattern.MatchString(input.AccessToken) || !tokenPattern.MatchString(input.QuoteID) {
		return ErrInput
	}
	input.PaymentMethod = strings.ToUpper(strings.TrimSpace(input.PaymentMethod))
	if input.PaymentMethod == "" {
		input.PaymentMethod = PaymentPromptPay
	}
	if input.PaymentMethod != PaymentPromptPay && input.PaymentMethod != PaymentCash || input.PaymentMethod == PaymentCash && input.Fulfillment != "PICKUP" {
		return ErrInput
	}
	return normalizeItems(input.Items)
}

// tableCustomerName labels a table order that the guest did not name.
func tableCustomerName(code string) string { return "โต๊ะ " + code }

// maxDeliveryAddress leaves room in the 2000-character column for the map link.
const maxDeliveryAddress = 1900

// storedDeliveryAddress snapshots the validated address with the customer's pin
// as a map link so staff can open the exact drop-off point.
func (input OrderInput) storedDeliveryAddress() string {
	if input.Fulfillment != "DELIVERY" || input.DeliveryLat == nil || input.DeliveryLon == nil {
		return ""
	}
	return fmt.Sprintf("%s · https://www.google.com/maps?q=%.6f,%.6f", input.DeliveryAddress, *input.DeliveryLat, *input.DeliveryLon)
}

func (input QuoteInput) validateTableContext() error {
	mode := fulfillmentMode(input.Fulfillment)
	if mode != "PICKUP" && mode != "DELIVERY" || input.TableToken != "" && (mode != "PICKUP" || !tokenPattern.MatchString(input.TableToken)) {
		return ErrInput
	}
	return nil
}
func fulfillmentMode(mode string) string {
	if mode == "" {
		return "PICKUP"
	}
	return mode
}
func canTransition(current, next string) bool {
	switch current {
	case "PENDING":
		return next == "PREPARING" || next == "REJECTED" || next == "CANCELLED"
	case "PREPARING":
		return next == "READY" || next == "REJECTED" || next == "CANCELLED"
	case "READY":
		return next == "CANCELLED"
	}
	return false
}
func effectiveStatus(status string, expires time.Time, cart *string, now time.Time) string {
	if cart == nil && (status == "PENDING" || status == "PREPARING" || status == "READY") && !expires.After(now) {
		return "EXPIRED"
	}
	return status
}
