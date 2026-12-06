import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLanguage } from '../../app/language';
import { ApiError } from '../../lib/api';
import { MFARequiredState } from './MFARequiredState';
import {
  getRestaurantAvailability,
  restaurantAvailabilityKey,
  saveRestaurantAvailability,
  type RestaurantAvailability,
} from './availability-api';

const pauses = [
  ['global_pause', 'restaurant.pauseAll'],
  ['dine_in_paused', 'restaurant.dineIn'],
  ['takeaway_paused', 'restaurant.takeawayMode'],
  ['pickup_paused', 'restaurant.pickupMode'],
  ['delivery_paused', 'restaurant.delivery'],
] as const;

export function AvailabilitySettings({
  user,
  organization,
  csrf,
}: {
  user: string;
  organization: string;
  csrf: string;
}) {
  const { t, language } = useLanguage();
  const client = useQueryClient();
  const queryKey = restaurantAvailabilityKey(user, organization);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => getRestaurantAvailability(organization, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState<RestaurantAvailability>();
  const value = draft ?? query.data;
  const submitting = useRef(false);
  const addWindow = useRef<HTMLButtonElement>(null);
  const save = useMutation({
    mutationFn: (input: RestaurantAvailability) =>
      saveRestaurantAvailability(organization, input, csrf),
    onSettled: () => {
      submitting.current = false;
    },
  });
  const conflict = save.error instanceof ApiError && save.error.status === 409;
  const requiresMFA =
    save.error instanceof ApiError && save.error.code === 'MFA_REQUIRED';
  const [reloadFailed, setReloadFailed] = useState(false);
  const dayNames = new Intl.DateTimeFormat(
    language === 'th' ? 'th-TH' : 'en-GB',
    {
      weekday: 'long',
      timeZone: 'UTC',
    },
  );
  const updateWindow = (
    index: number,
    patch: Partial<RestaurantAvailability['weekly_windows'][number]>,
  ) => {
    if (value)
      setDraft({
        ...value,
        weekly_windows: value.weekly_windows.map((row, i) =>
          i === index ? { ...row, ...patch } : row,
        ),
      });
  };
  function submit(input: RestaurantAvailability) {
    if (conflict || submitting.current) return;
    submitting.current = true;
    save.mutate(
      {
        ...input,
        managed_hours: true,
        timezone: 'Asia/Bangkok',
        weekly_windows: input.weekly_windows.map((row) =>
          row.start && row.start === row.end
            ? { ...row, start: '00:00', end: '24:00' }
            : row,
        ),
      },
      {
        onSuccess: (result) => {
          client.setQueryData<RestaurantAvailability>(queryKey, (current) =>
            current === undefined ? undefined : result,
          );
          setDraft(undefined);
        },
      },
    );
  }
  return (
    <section
      className="settings-card availability-settings"
      aria-labelledby="availability-settings-heading"
    >
      <header className="settings-card-header">
        <div>
          <h2
            id="availability-settings-heading"
            className="settings-card-title"
          >
            {t('organization.settingsOpeningSchedule')}
          </h2>
          <p className="settings-card-subtitle">
            {t('organization.settingsOpeningScheduleHelp')}
          </p>
        </div>
      </header>
      <div className="settings-card-body">
        {query.isPending && (
          <p role="status">{t('restaurant.availabilityLoading')}</p>
        )}
        {query.isError && !value && (
          <>
            <p role="alert">{t('restaurant.loadFailed')}</p>
            <button
              type="button"
              className="settings-btn-secondary"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t('restaurant.availabilityReload')}
            </button>
          </>
        )}
        {value && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (draft) submit(draft);
            }}
          >
            <fieldset
              disabled={save.isPending || query.isFetching}
              className="availability-fields"
            >
              <p>{t('restaurant.availabilityTimezone')}: Asia/Bangkok</p>
              <fieldset className="availability-pauses">
                <legend>{t('organization.settingsOpeningMode')}</legend>
                <label>
                  <input
                    type="radio"
                    name="opening-mode"
                    checked={Boolean(value.manual_mode)}
                    onChange={() => setDraft({ ...value, manual_mode: true })}
                  />
                  {t('organization.settingsOpeningManual')}
                </label>
                <label>
                  <input
                    type="radio"
                    name="opening-mode"
                    checked={!value.manual_mode}
                    onChange={() =>
                      setDraft({
                        ...value,
                        manual_mode: false,
                        global_pause: false,
                      })
                    }
                  />
                  {t('organization.settingsOpeningAutomatic')}
                </label>
              </fieldset>
              {value.manual_mode ? (
                <div className="settings-field-group">
                  <p>
                    {t(
                      query.data?.manual_mode
                        ? query.data.global_pause
                          ? 'organization.settingsOrderingClosed'
                          : 'organization.settingsOrderingOpen'
                        : 'organization.settingsOrderingModePending',
                    )}
                  </p>
                  <button
                    type="button"
                    className="settings-btn-secondary"
                    disabled={conflict}
                    onClick={() => {
                      const next = {
                        ...value,
                        global_pause: !value.global_pause,
                      };
                      setDraft(next);
                      submit(next);
                    }}
                  >
                    {t(
                      value.global_pause
                        ? 'organization.settingsOpenStore'
                        : 'organization.settingsCloseStore',
                    )}
                  </button>
                </div>
              ) : (
                <>
                  <p>{t('restaurant.availabilityWindowHint')}</p>
                  {value.weekly_windows.length === 0 && (
                    <p>{t('restaurant.availabilityEmpty')}</p>
                  )}
                  {value.weekly_windows.map((row, index) => {
                    const allDay = row.start === '00:00' && row.end === '24:00';
                    return (
                      <fieldset className="availability-window" key={index}>
                        <legend>
                          {t('restaurant.availabilityWindow', {
                            number: index + 1,
                          })}
                        </legend>
                        <label>
                          {t('restaurant.availabilityDay')}
                          <select
                            className="settings-input"
                            value={row.weekday}
                            onChange={(event) =>
                              updateWindow(index, {
                                weekday: Number(event.target.value),
                              })
                            }
                          >
                            {Array.from({ length: 7 }, (_, i) => (
                              <option value={i + 1} key={i}>
                                {dayNames.format(
                                  new Date(Date.UTC(2026, 0, 5 + i)),
                                )}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!allDay && (
                          <>
                            <label>
                              {t('restaurant.availabilityStart')}
                              <input
                                className="settings-input"
                                required
                                pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]"
                                value={row.start}
                                onChange={(event) =>
                                  updateWindow(index, {
                                    start: event.target.value,
                                  })
                                }
                              />
                            </label>
                            <label>
                              {t('restaurant.availabilityEnd')}
                              <input
                                className="settings-input"
                                required
                                pattern="(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)"
                                value={row.end}
                                onChange={(event) =>
                                  updateWindow(index, {
                                    end: event.target.value,
                                  })
                                }
                              />
                            </label>
                          </>
                        )}
                        <label>
                          <input
                            type="checkbox"
                            checked={allDay}
                            onChange={(event) =>
                              updateWindow(
                                index,
                                event.target.checked
                                  ? { start: '00:00', end: '24:00' }
                                  : { start: '', end: '' },
                              )
                            }
                          />
                          {t('organization.settingsOpenAllDay')}
                        </label>
                        {!allDay && row.start && row.start === row.end && (
                          <p>{t('organization.settingsOpenAllDay')}</p>
                        )}
                        <button
                          type="button"
                          className="settings-btn-secondary"
                          onClick={() => {
                            setDraft({
                              ...value,
                              weekly_windows: value.weekly_windows.filter(
                                (_, i) => i !== index,
                              ),
                            });
                            addWindow.current?.focus();
                          }}
                        >
                          {t('restaurant.availabilityRemove', {
                            number: index + 1,
                          })}
                        </button>
                      </fieldset>
                    );
                  })}
                  <button
                    ref={addWindow}
                    type="button"
                    className="settings-btn-secondary"
                    onClick={() =>
                      setDraft({
                        ...value,
                        weekly_windows: [
                          ...value.weekly_windows,
                          { weekday: 1, start: '', end: '' },
                        ],
                      })
                    }
                  >
                    {t('restaurant.availabilityAdd')}
                  </button>
                </>
              )}
              <fieldset className="availability-pauses">
                <legend>{t('restaurant.availabilityPause')}</legend>
                {pauses
                  .filter(
                    ([field]) => !value.manual_mode || field !== 'global_pause',
                  )
                  .map(([field, label]) => (
                    <label key={field}>
                      <input
                        type="checkbox"
                        checked={value[field]}
                        onChange={(event) =>
                          setDraft({ ...value, [field]: event.target.checked })
                        }
                      />{' '}
                      {t(label)}
                    </label>
                  ))}
              </fieldset>
              <button
                type="submit"
                className="settings-btn-primary"
                disabled={!draft || conflict}
              >
                {save.isPending
                  ? t('organization.settingsSaving')
                  : t('restaurant.availabilitySave')}
              </button>
            </fieldset>
            {save.isSuccess && !draft && (
              <p role="status">{t('restaurant.saved')}</p>
            )}
            {requiresMFA && <MFARequiredState newTab />}
            {save.isError && !requiresMFA && (
              <p role="alert">
                {t(
                  conflict
                    ? 'restaurant.availabilityConflict'
                    : 'restaurant.availabilitySaveError',
                )}
              </p>
            )}
            {conflict && (
              <button
                type="button"
                className="settings-btn-secondary"
                disabled={query.isFetching}
                onClick={async () => {
                  setReloadFailed(false);
                  const result = await query.refetch();
                  if (result.isSuccess) {
                    setDraft(undefined);
                    save.reset();
                  } else {
                    setReloadFailed(true);
                  }
                }}
              >
                {t('restaurant.availabilityDiscardReload')}
              </button>
            )}
            {reloadFailed && <p role="alert">{t('restaurant.loadFailed')}</p>}
          </form>
        )}
      </div>
    </section>
  );
}
