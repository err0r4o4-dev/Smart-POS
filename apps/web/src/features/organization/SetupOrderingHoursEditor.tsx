import { useLanguage } from '../../app/language';
import type { SetupOrderingHours } from './setup-api';

const weekdays = [1, 2, 3, 4, 5, 6, 7];
const time = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const blankWindow = () => ({ weekday: 1, start: '', end: '' });
type Window = SetupOrderingHours['weekly_windows'][number];

export function validSetupOrderingHours({
  weekly_windows,
}: SetupOrderingHours) {
  if (weekly_windows.length === 0) return false;
  const sorted = [...weekly_windows].sort(
    (left, right) =>
      left.weekday - right.weekday ||
      (left.start < right.start ? -1 : Number(left.start > right.start)),
  );
  return sorted.every((row, index) => {
    const previous = sorted[index - 1];
    return (
      weekdays.includes(row.weekday) &&
      time.test(row.start) &&
      (time.test(row.end) || row.end === '24:00') &&
      row.start < row.end &&
      (!previous ||
        previous.weekday !== row.weekday ||
        previous.end <= row.start)
    );
  });
}

export function SetupOrderingHoursEditor({
  value,
  onChange,
  disabled,
}: {
  value?: SetupOrderingHours;
  onChange: (value: SetupOrderingHours | undefined) => void;
  disabled: boolean;
}) {
  const { t, language } = useLanguage();
  const day = new Intl.DateTimeFormat(language === 'th' ? 'th-TH' : 'en-GB', {
    weekday: 'long',
    timeZone: 'UTC',
  });
  const rows = value?.weekly_windows ?? [];
  function patch(index: number, next: Partial<Window>) {
    onChange({
      weekly_windows: rows.map((row, i) =>
        i === index ? { ...row, ...next } : row,
      ),
    });
  }

  return (
    <section className="setup-form-section" aria-labelledby="setup-hours-title">
      <h3 id="setup-hours-title">{t('restaurant.availabilityTitle')}</h3>
      <p className="setup-hint">{t('organization.setupOrderingHoursHelp')}</p>
      <label>
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={disabled}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? { weekly_windows: [blankWindow()] }
                : undefined,
            )
          }
        />{' '}
        {t('organization.setupAddOrderingHours')}
      </label>
      {value && (
        <>
          <p id="setup-hours-hint" className="setup-hint">
            {t('restaurant.availabilityTimezone')}: Asia/Bangkok.{' '}
            {t('restaurant.availabilityWindowHint')}
          </p>
          {rows.map((row, index) => (
            <fieldset
              key={index}
              disabled={disabled}
              aria-describedby="setup-hours-hint"
            >
              <legend>
                {t('restaurant.availabilityWindow', { number: index + 1 })}
              </legend>
              <div className="setup-form-grid">
                <label className="setup-field">
                  {t('restaurant.availabilityDay')}
                  <select
                    value={row.weekday}
                    onChange={(event) =>
                      patch(index, { weekday: Number(event.target.value) })
                    }
                  >
                    {weekdays.map((weekday) => (
                      <option key={weekday} value={weekday}>
                        {day.format(new Date(Date.UTC(2024, 0, weekday)))}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="setup-field">
                  {t('restaurant.availabilityStart')}
                  <input
                    value={row.start}
                    maxLength={5}
                    placeholder="09:00"
                    onChange={(event) =>
                      patch(index, { start: event.target.value })
                    }
                  />
                </label>
                <label className="setup-field">
                  {t('restaurant.availabilityEnd')}
                  <input
                    value={row.end}
                    maxLength={5}
                    placeholder="18:00"
                    onChange={(event) =>
                      patch(index, { end: event.target.value })
                    }
                  />
                </label>
              </div>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="setup-btn-secondary"
                  onClick={() =>
                    onChange({
                      weekly_windows: rows.filter((_, i) => i !== index),
                    })
                  }
                >
                  {t('restaurant.availabilityRemove', { number: index + 1 })}
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="setup-btn-secondary"
            disabled={disabled}
            onClick={() =>
              onChange({ weekly_windows: [...rows, blankWindow()] })
            }
          >
            {t('restaurant.availabilityAdd')}
          </button>
        </>
      )}
    </section>
  );
}
