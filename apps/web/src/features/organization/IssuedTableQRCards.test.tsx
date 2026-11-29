import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../app/language';
import { IssuedTableQRCards } from './IssuedTableQRCards';

describe('IssuedTableQRCards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('exports the table QR code as a PNG file when clicked', async () => {
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const toDataURL = vi.fn(() => 'data:image/png;base64,fake-png');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '',
      fillRect,
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(
      toDataURL,
    );

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private currentSrc = '';

      get src() {
        return this.currentSrc;
      }

      set src(value: string) {
        this.currentSrc = value;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', MockImage);

    const anchorClicks: Array<{ download: string; href: string }> = [];
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      const element = originalCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        const anchor = element as HTMLAnchorElement;
        anchor.click = () => {
          anchorClicks.push({
            download: anchor.download,
            href: anchor.getAttribute('href') ?? '',
          });
        };
      }
      return element;
    });

    render(
      <LanguageProvider initialLanguage="en">
        <IssuedTableQRCards
          organizationID="11111111-1111-4111-8111-111111111111"
          tokens={[
            {
              table_id: 'table-1',
              code: 'TABLE 1',
              qr_token: 'a'.repeat(64),
            },
          ]}
        />
      </LanguageProvider>,
    );

    const button = screen.getByRole('button', {
      name: 'Download QR code for table TABLE 1',
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(anchorClicks).toEqual([
        {
          download: 'table-TABLE-1-qr.png',
          href: 'data:image/png;base64,fake-png',
        },
      ]);
    });

    expect(fillRect).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith('image/png');
  });
});
