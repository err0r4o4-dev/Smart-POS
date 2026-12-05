import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLanguage } from '../../app/language';
import { Button, Card } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { organizationRequest } from '../../lib/organization-api';
import { useCatalog, useCatalogQuery } from './catalog-hooks';
import './menu-modifier-editor.css';

interface Option {
  id?: string;
  label: string;
  extra_price: string;
  saleable: boolean;
}
interface Group {
  id?: string;
  label: string;
  min_choices: number;
  max_choices: number;
  options: Option[];
}
interface Settings {
  revision: number;
  variant_id: string;
  groups: Group[];
}

export function MenuModifierEditor({
  variant,
  initiallyOpen = false,
}: {
  variant: string;
  initiallyOpen?: boolean;
}) {
  const { language } = useLanguage();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <Card>
      <Button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {language === 'th'
          ? 'เพิ่มพิเศษ'
          : 'Extras'}
      </Button>
      {open && <ModifierSettings variant={variant} />}
    </Card>
  );
}

function ModifierSettings({ variant }: { variant: string }) {
  const { language } = useLanguage();
  const th = language === 'th';
  const text = (thai: string, english: string) => (th ? thai : english);
  const catalog = useCatalog();
  const path = `/restaurant/menu/${encodeURIComponent(variant)}/modifiers`;
  const query = useCatalogQuery<Settings>(path);
  const [draft, setDraft] = useState<Settings | null>(null);
  const retry = useRef<{ key: string; payload: string }>(null);
  const current = draft ?? query.data;
  const save = useMutation({
    mutationFn: (input: Settings) => {
      const body = { revision: input.revision, groups: input.groups };
      const payload = JSON.stringify(body);
      const key =
        retry.current?.payload === payload
          ? retry.current.key
          : crypto.randomUUID();
      retry.current = { key, payload };
      return organizationRequest<Settings>(
        `/organizations/${catalog.orgID}${path}`,
        {
          method: 'PUT',
          body,
          key,
          csrf: catalog.csrf,
          signal: catalog.controller.current.signal,
        },
      );
    },
    onSuccess: (saved) => {
      retry.current = null;
      setDraft(saved);
      void catalog.refresh();
    },
  });
  if (query.isPending && !current)
    return <p role="status">{text('กำลังโหลดตัวเลือก', 'Loading options')}</p>;
  if (!current)
    return (
      <p role="alert">
        {query.error instanceof ApiError && query.error.status === 404
          ? text(
              'รายการนี้ไม่ได้ลงทะเบียนเป็นเมนูร้านอาหาร',
              'This item is not registered on the restaurant menu.',
            )
          : text(
              'โหลดตัวเลือกไม่ได้ กรุณาลองอีกครั้ง',
              'Could not load options. Please try again.',
            )}{' '}
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void query.refetch()}
        >
          {text('ลองอีกครั้ง', 'Retry')}
        </button>
      </p>
    );
  const update = (groups: Group[]) => {
    save.reset();
    setDraft({ ...current, groups });
  };
  const changeGroup = (index: number, group: Group) =>
    update(current.groups.map((value, i) => (i === index ? group : value)));
  const defaultGroupName = text('เพิ่มพิเศษ', 'Extras');
  const valid = current.groups.every(
    (group) =>
      group.label.trim() &&
      group.options.length > 0 &&
      group.min_choices >= 0 &&
      group.max_choices >= group.min_choices &&
      group.min_choices <=
        group.options.filter((option) => option.saleable).length &&
      group.options.every(
        (option) =>
          option.label.trim() &&
          /^\d{1,16}(?:\.\d{1,2})?$/.test(option.extra_price),
      ),
  );
  return (
    <form
      className="menu-modifier-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && current.groups.length > 0 && !save.isPending)
          save.mutate(current);
      }}
    >
      <fieldset disabled={save.isPending}>
        {!current.groups.length && (
          <p>
            {text(
              'เพิ่มของที่ลูกค้าเลือกได้ เช่น ไข่ดาว หรือชีส',
              'Add something customers can choose, such as a fried egg or cheese.',
            )}
          </p>
        )}
        {current.groups.map((group, i) => (
          <fieldset key={group.id ?? i} className="menu-modifier-editor-group">
            <legend>{group.label.trim() || defaultGroupName}</legend>
            <p className="menu-modifier-editor-rule">
              {group.min_choices === 0
                ? text('ไม่บังคับ', 'Optional')
                : text(
                    `ต้องเลือกอย่างน้อย ${group.min_choices} อย่าง`,
                    `Choose at least ${group.min_choices}`,
                  )}
              {' • '}
              {text(
                `เลือกได้สูงสุด ${group.max_choices} อย่าง`,
                `Up to ${group.max_choices} choices`,
              )}
            </p>
            <details className="menu-modifier-editor-settings">
              <summary>{text('ตั้งค่าการเลือก', 'Choice settings')}</summary>
              <div className="menu-modifier-editor-fields">
                <label>
                  {text('ชื่อหัวข้อที่ลูกค้าเห็น', 'Heading customers see')}
                  <input
                    required
                    maxLength={200}
                    value={group.label}
                    onChange={(e) =>
                      changeGroup(i, { ...group, label: e.target.value })
                    }
                  />
                </label>
                <label>
                  {text('ต้องเลือกอย่างน้อย', 'Minimum choices')}
                  <input
                    type="number"
                    required
                    min={0}
                    max={30}
                    value={group.min_choices}
                    onChange={(e) =>
                      changeGroup(i, {
                        ...group,
                        min_choices: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  {text('เลือกได้สูงสุด', 'Maximum choices')}
                  <input
                    type="number"
                    required
                    min={0}
                    max={30}
                    value={group.max_choices}
                    onChange={(e) =>
                      changeGroup(i, {
                        ...group,
                        max_choices: Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
            </details>
            {group.options.map((option, j) => {
              const change = (next: Option) =>
                changeGroup(i, {
                  ...group,
                  options: group.options.map((value, index) =>
                    index === j ? next : value,
                  ),
                });
              return (
                <div
                  key={option.id ?? j}
                  className="menu-modifier-editor-fields menu-modifier-editor-option"
                >
                  <label>
                    {text('ชื่อของเพิ่ม', 'Extra name')}
                    <input
                      required
                      maxLength={200}
                      placeholder={text('เช่น ไข่ดาว', 'e.g. Fried egg')}
                      value={option.label}
                      onChange={(e) =>
                        change({ ...option, label: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    {text('ราคาเพิ่ม (฿)', 'Extra price (฿)')}
                    <input
                      required
                      inputMode="decimal"
                      maxLength={19}
                      value={option.extra_price}
                      onChange={(e) =>
                        change({ ...option, extra_price: e.target.value })
                      }
                    />
                  </label>
                  <label className="menu-modifier-editor-check">
                    <input
                      type="checkbox"
                      checked={option.saleable}
                      onChange={(e) =>
                        change({ ...option, saleable: e.target.checked })
                      }
                    />
                    {text('ลูกค้าเลือกได้', 'Customers can choose this')}
                  </label>
                  {!option.id && (
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() =>
                        changeGroup(i, {
                          ...group,
                          options: group.options.filter(
                            (_, index) => index !== j,
                          ),
                        })
                      }
                    >
                      {text('เอารายการนี้ออก', 'Remove this extra')}
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="button button-secondary"
              disabled={group.options.length >= 30}
              onClick={() =>
                changeGroup(i, {
                  ...group,
                  options: [
                    ...group.options,
                    { label: '', extra_price: '0.00', saleable: true },
                  ],
                })
              }
            >
              {text('เพิ่มอีกอย่าง', 'Add another extra')}
            </button>{' '}
            {!group.id && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  update(current.groups.filter((_, index) => index !== i))
                }
              >
                {text('เอาชุดนี้ออก', 'Remove this set')}
              </button>
            )}
          </fieldset>
        ))}
        <div className="catalog-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={current.groups.length >= 20}
            onClick={() =>
              update([
                ...current.groups,
                {
                  label: defaultGroupName,
                  min_choices: 0,
                  max_choices: 1,
                  options: [{ label: '', extra_price: '0.00', saleable: true }],
                },
              ])
            }
          >
            {current.groups.length
              ? text('เพิ่มอีกชุด', 'Add another set')
              : text('เพิ่มรายการพิเศษ', 'Add an extra')}
          </button>
          <Button
            type="submit"
            disabled={!draft || !valid || !current.groups.length}
          >
            {save.isPending
              ? text('กำลังบันทึก', 'Saving')
              : text('บันทึกรายการพิเศษ', 'Save extras')}
          </Button>
        </div>
      </fieldset>
      {save.isSuccess && (
        <p role="status">{text('บันทึกรายการพิเศษแล้ว', 'Extras saved')}</p>
      )}
      {save.isError && (
        <p role="alert">
          {save.error instanceof ApiError && save.error.status === 409 ? (
            <>
              {text(
                'เมนูเปลี่ยนหลังจากที่เปิดหน้านี้',
                'The menu changed while you were editing.',
              )}{' '}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  setDraft(null);
                  save.reset();
                  void query.refetch();
                }}
              >
                {text('โหลดข้อมูลใหม่', 'Reload')}
              </button>
            </>
          ) : (
            text(
              'บันทึกตัวเลือกไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง',
              'Could not save options. Check the fields and try again.',
            )
          )}
        </p>
      )}
    </form>
  );
}
