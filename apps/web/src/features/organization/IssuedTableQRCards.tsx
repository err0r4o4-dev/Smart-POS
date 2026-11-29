import qrcode from 'qrcode-generator';
import { useMemo } from 'react';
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
  const labelSize = Math.min(
    20,
    Math.floor((size - margin) / Math.max(1, code.length)),
  );
  const escapedCode = code.replace(/[&<>]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;',
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size + 40}" width="${size}" height="${size + 40}"><rect width="100%" height="100%" fill="white"/>${qr.createSvgTag(cell, margin)}<text x="${size / 2}" y="${size + 18}" text-anchor="middle" font-family="sans-serif" font-size="${labelSize}" fill="black">${escapedCode}</text></svg>`;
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
  const cards = useMemo(
    () =>
      tokens.flatMap((table) => {
        const link = tableQRLink(origin, organizationID, table.qr_token);
        if (!link) return [];
        const image = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSVG(link, table.code))}`;
        return [{ id: table.table_id, code: table.code, image }];
      }),
    [organizationID, origin, tokens],
  );
  if (!cards.length) return null;
  const localOnly = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(
    hostname,
  );
  return (
    <section aria-labelledby="issued-table-qr">
      <h3 id="issued-table-qr">{t('restaurant.tableQRTitle')}</h3>
      <p>{t('restaurant.tableQRPrintHelp')}</p>
      {localOnly && <p role="status">{t('restaurant.tableQRLocalOnly')}</p>}
      <ul className="table-qr-cards">
        {cards.map((card) => (
          <li key={card.id} className="table-qr-card">
            <img
              src={card.image}
              alt={t('restaurant.tableQRImage', { code: card.code })}
            />
            <a
              className="button button-secondary"
              href={card.image}
              download={`table-${card.code.replace(/[^a-z0-9_-]/gi, '-')}-qr.svg`}
              aria-label={t('restaurant.tableQRDownloadFor', {
                code: card.code,
              })}
            >
              {t('restaurant.tableQRDownload')}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
