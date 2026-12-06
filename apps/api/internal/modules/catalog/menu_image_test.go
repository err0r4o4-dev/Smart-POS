package catalog

import (
	"bytes"
	"image"
	"image/jpeg"
	"image/png"
	"testing"
)

func TestNormalizeMenuImage(t *testing.T) {
	var input bytes.Buffer
	if err := png.Encode(&input, image.NewNRGBA(image.Rect(0, 0, 12, 8))); err != nil {
		t.Fatal(err)
	}
	result, err := normalizeMenuImage(input.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if config, err := jpeg.DecodeConfig(bytes.NewReader(result)); err != nil || config.Width != 12 || config.Height != 8 {
		t.Fatalf("unexpected image: %+v, %v", config, err)
	}
	for _, invalid := range [][]byte{[]byte("<svg/>"), input.Bytes()[:32], make([]byte, 1<<20+1)} {
		if _, err := normalizeMenuImage(invalid); err == nil {
			t.Fatal("accepted an invalid image")
		}
	}
}
