import qrcode from 'qrcode-generator';
import { Download, Info, QrCode } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLanguage } from '../../app/language';
import { tableQRLink } from '../restaurant/table-qr-link';
import type { IssuedTableQRToken } from './setup-api';
import '../restaurant/table-qr.css';

function qrSVG(link: string, code: string) {
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  const cell = 8;
  const margin = 4 * cell;
  const size = qr.getModuleCount() * cell + margin * 2;
  const height = size + 40;
  const labelSize = Math.min(
    20,
    Math.floor((size - margin) / Math.max(1, code.length)),
  );
  const escapedCode = code.replace(/[&<>]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;',
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${height}" width="${size}" height="${height}"><rect width="100%" height="100%" fill="white"/>${qr.createSvgTag(cell, margin)}<text x="${size / 2}" y="${size + 18}" text-anchor="middle" font-family="sans-serif" font-size="${labelSize}" fill="black">${escapedCode}</text></svg>`;
  return { svg, width: size, height };
}

async function svgToPNGDataURL(
  svgDataURL: string,
  width: number,
  height: number,
  scale = 2,
): Promise<string> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load QR SVG image'));
    img.src = svgDataURL;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

function triggerDownload(href: string, filename: string) {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

export type TableQRCardData = {
  id: string;
  code: string;
  image: string;
  width: number;
  height: number;
  filename: string;
};

export function isLocalQRHost(hostname: string) {
  return ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(hostname);
}

export function buildTableQRCard(
  origin: string,
  organizationID: string,
  table: IssuedTableQRToken,
  displayLabel?: string,
): TableQRCardData | null {
  const link = tableQRLink(origin, organizationID, table.qr_token);
  if (!link) return null;
  const { svg, width, height } = qrSVG(link, displayLabel ?? table.code);
  const image = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const filename = `table-${table.code.replace(/[^a-z0-9_-]/gi, '-')}-qr.png`;
  return {
    id: table.table_id,
    code: table.code,
    image,
    width,
    height,
    filename,
  };
}

export async function downloadTableQRCard(card: TableQRCardData) {
  const pngURL = await svgToPNGDataURL(card.image, card.width, card.height);
  triggerDownload(pngURL, card.filename);
}

export function IssuedTableQRCards({
  organizationID,
  tokens,
}: {
  organizationID: string;
  tokens: IssuedTableQRToken[];
}) {
  const { t } = useLanguage();
  const { origin, hostname } = window.location;
  const [downloadingID, setDownloadingID] = useState<string | null>(null);
  const cards = useMemo(
    () =>
      tokens.flatMap((table) => {
        const card = buildTableQRCard(origin, organizationID, table);
        return card ? [card] : [];
      }),
    [organizationID, origin, tokens],
  );
  if (!cards.length) return null;
  const localOnly = isLocalQRHost(hostname);

  async function handleDownload(card: TableQRCardData) {
    setDownloadingID(card.id);
    try {
      await downloadTableQRCard(card);
    } finally {
      setDownloadingID((current) => (current === card.id ? null : current));
    }
  }

  return (
    <section
      className="settings-card table-qr-section"
      aria-labelledby="issued-table-qr"
    >
      <div className="settings-card-header table-qr-section-header">
        <div className="table-qr-section-heading">
          <span className="settings-card-icon" aria-hidden="true">
            <QrCode size={18} />
          </span>
          <div>
            <h3 id="issued-table-qr" className="settings-card-title">
              {t('restaurant.tableQRTitle')}
            </h3>
            <p className="settings-card-subtitle">
              {t('restaurant.tableQRPrintHelp')}
            </p>
          </div>
        </div>
        <span className="dining-table-count-pill">{cards.length}</span>
      </div>
      {localOnly && (
        <p className="table-qr-local-banner" role="status">
          <Info size={16} aria-hidden="true" />
          <span>{t('restaurant.tableQRLocalOnly')}</span>
        </p>
      )}
      <ul className="table-qr-cards">
        {cards.map((card) => (
          <li key={card.id} className="table-qr-card">
            <img
              src={card.image}
              alt={t('restaurant.tableQRImage', { code: card.code })}
            />
            <div className="table-qr-card-meta">
              <span className="dining-table-code-badge">{card.code}</span>
              <button
                type="button"
                className="button button-secondary table-qr-download-btn"
                onClick={() => void handleDownload(card)}
                disabled={downloadingID === card.id}
                aria-label={t('restaurant.tableQRDownloadFor', {
                  code: card.code,
                })}
              >
                <Download size={14} aria-hidden="true" />
                <span>{t('restaurant.tableQRDownload')}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
