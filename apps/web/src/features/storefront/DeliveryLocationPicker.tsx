import { useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap, Marker } from 'leaflet';
import { LocateFixed } from 'lucide-react';
import { useLanguage } from '../../app/language';
import type { DeliveryPoint } from './delivery-point';
import 'leaflet/dist/leaflet.css';

const BANGKOK: [number, number] = [13.7563, 100.5018];

const round = (value: number) => Number(value.toFixed(6));

/** Required customer pin for delivery. Location is requested only on click. */
export function DeliveryLocationPicker({
  value,
  onChange,
}: {
  value: DeliveryPoint | null;
  onChange: (value: DeliveryPoint | null) => void;
}) {
  const { t } = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const initial = useRef(value);
  const active = useRef(true);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    void import('leaflet')
      .then((leaflet) => {
        if (disposed || !host.current) return;
        const start = initial.current;
        const view = leaflet
          .map(host.current)
          .setView(
            start ? [start.latitude, start.longitude] : BANGKOK,
            start ? 16 : 12,
          );
        map.current = view;
        leaflet
          .tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            referrerPolicy: 'origin',
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          })
          .on('tileerror', () =>
            setError(t('storefront.customer.deliveryMapFailed')),
          )
          .addTo(view);
        marker.current = leaflet
          .marker(start ? [start.latitude, start.longitude] : BANGKOK, {
            opacity: start ? 1 : 0,
            icon: leaflet.divIcon({
              className: 'delivery-map-pin',
              html: '<span></span>',
              iconSize: [24, 24],
              iconAnchor: [12, 24],
            }),
          })
          .addTo(view);
        view.on('click', (event) => {
          const { lat, lng } = event.latlng.wrap();
          setError('');
          onChangeRef.current({ latitude: round(lat), longitude: round(lng) });
        });
      })
      .catch(() => {
        if (!disposed) setError(t('storefront.customer.deliveryMapFailed'));
      });
    return () => {
      disposed = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
  }, [t]);

  useEffect(() => {
    if (!value) {
      marker.current?.setOpacity(0);
      return;
    }
    marker.current?.setLatLng([value.latitude, value.longitude]).setOpacity(1);
    map.current?.panTo([value.latitude, value.longitude]);
  }, [value]);

  const useCurrentLocation = () => {
    setError('');
    if (!navigator.geolocation) {
      setError(t('storefront.customer.deliveryGpsFailed'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!active.current) return;
        setLocating(false);
        onChangeRef.current({
          latitude: round(position.coords.latitude),
          longitude: round(position.coords.longitude),
        });
      },
      () => {
        if (!active.current) return;
        setLocating(false);
        setError(t('storefront.customer.deliveryGpsFailed'));
      },
      { timeout: 10000, maximumAge: 0, enableHighAccuracy: true },
    );
  };

  return (
    <fieldset className="delivery-location">
      <legend>{t('storefront.customer.deliveryPinTitle')} *</legend>
      <p className="delivery-location-hint">
        {t('storefront.customer.deliveryPinHint')}
      </p>
      <div
        ref={host}
        className="delivery-location-map"
        role="region"
        aria-label={t('storefront.customer.deliveryMap')}
      />
      <div className="delivery-location-actions">
        <button
          type="button"
          className="delivery-location-button"
          disabled={locating}
          onClick={useCurrentLocation}
        >
          <LocateFixed size={16} aria-hidden="true" />
          {locating
            ? t('storefront.customer.deliveryLocating')
            : t('storefront.customer.deliveryUseCurrent')}
        </button>
        {value && (
          <button
            type="button"
            className="delivery-location-button"
            onClick={() => onChange(null)}
          >
            {t('storefront.customer.deliveryPinClear')}
          </button>
        )}
      </div>
      <p role="status" className="delivery-location-status">
        {value
          ? t('storefront.customer.deliveryPinned', {
              point: `${value.latitude.toFixed(6)}, ${value.longitude.toFixed(6)}`,
            })
          : t('storefront.customer.deliveryNotPinned')}
      </p>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
