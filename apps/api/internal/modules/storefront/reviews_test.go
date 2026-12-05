package storefront

import (
	"strings"
	"testing"
)

func TestNormalizeReviewComment(t *testing.T) {
	for _, tt := range []struct {
		name, input, want string
		invalid           bool
	}{
		{name: "optional", input: " \t \r\n"},
		{name: "multiline", input: " Aroy \r\nSecond line ", want: "Aroy \nSecond line"},
		{name: "unicode limit", input: strings.Repeat("\U0001f60a", 1000), want: strings.Repeat("\U0001f60a", 1000)},
		{name: "too long", input: strings.Repeat("a", 1001), invalid: true},
		{name: "null byte", input: "hi\x00", invalid: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, err := normalizeReviewComment(tt.input)
			if got != tt.want || (err != nil) != tt.invalid {
				t.Fatalf("unexpected comment length %d or error %v", len(got), err)
			}
		})
	}
}
