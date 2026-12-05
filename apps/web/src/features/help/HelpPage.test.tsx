import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider, useLanguage } from '../../app/language';
import { HelpPage } from './HelpPage';

const mocks = vi.hoisted(() => ({
  auth: null as null | { state: { status: string; session: unknown } },
}));

vi.mock('../../app/AuthProvider', () => ({
  useOptionalAuth: () => mocks.auth,
}));

function HelpHarness() {
  const { setLanguage } = useLanguage();
  return (
    <>
      <button onClick={() => setLanguage('en')}>English</button>
      <button onClick={() => setLanguage('th')}>Thai</button>
      <MemoryRouter>
        <HelpPage />
      </MemoryRouter>
    </>
  );
}

describe('store help', () => {
  beforeEach(() => {
    mocks.auth = null;
  });

  it('shows store guidance, switches language and excludes developer instructions', () => {
    localStorage.setItem('smartpos.language', 'th');
    const { container } = render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );
    expect(
      screen.getByRole('heading', { name: 'คู่มือใช้งานร้าน' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(
      screen.getByRole('heading', { name: 'Store help' }),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(
      /npm|localhost|Docker|developer|repository|[\u0e01-\u0e3a\u0e40-\u0e5b]/i,
    );
  });

  it('filters guides and FAQs when searching, and resets on clear', () => {
    localStorage.setItem('smartpos.language', 'th');
    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    const searchInput = screen.getByRole('searchbox');
    expect(searchInput).toBeInTheDocument();

    // Type "เปิดกะ"
    fireEvent.change(searchInput, { target: { value: 'เปิดกะ' } });
    expect(
      screen.getByRole('heading', {
        name: 'จัดการกะและบิลค้าง',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'เตรียมร้านให้พร้อม' }),
    ).not.toBeInTheDocument();

    // Clear search
    const clearBtn = screen.getByLabelText('ล้างการค้นหา');
    fireEvent.click(clearBtn);
    expect(searchInput).toHaveValue('');
    expect(
      screen.getByRole('heading', { name: 'เตรียมร้านให้พร้อม' }),
    ).toBeInTheDocument();
  });

  it('filters by category tabs properly', () => {
    localStorage.setItem('smartpos.language', 'th');
    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    // Click "คิวครัว" category tab
    const kitchenTab = screen.getByRole('tab', { name: 'คิวครัว' });
    fireEvent.click(kitchenTab);
    expect(kitchenTab).toHaveAttribute('aria-selected', 'true');

    // Kitchen guide should be visible, POS guide should be hidden
    expect(
      screen.getByRole('heading', { name: 'รับออเดอร์และส่งงานเข้าครัว' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', {
        name: 'จัดการกะและบิลค้าง',
      }),
    ).not.toBeInTheDocument();

    // Switch back to "ทั้งหมด"
    fireEvent.click(screen.getByRole('tab', { name: 'ทั้งหมด' }));
    expect(
      screen.getByRole('heading', {
        name: 'จัดการกะและบิลค้าง',
      }),
    ).toBeInTheDocument();
  });

  it('selects categories with arrow keys and keeps one tab stop', () => {
    localStorage.setItem('smartpos.language', 'th');
    render(<LanguageProvider><HelpHarness /></LanguageProvider>);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[1].id);
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs.at(-1)).toHaveFocus();
    fireEvent.keyDown(tabs.at(-1)!, { key: 'ArrowRight' });
    expect(tabs[0]).toHaveFocus();
  });

  it('toggles FAQ accordion questions open and closed', () => {
    localStorage.setItem('smartpos.language', 'th');
    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    const questionTrigger = screen.getByRole('button', {
      name: /ทำไมออเดอร์ใหม่ถึงไม่ปรากฏในหน้าคิวครัว/i,
    });
    expect(questionTrigger).toHaveAttribute('aria-expanded', 'false');

    // Click to open
    fireEvent.click(questionTrigger);
    expect(questionTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText(/ระบบครัวจะแสดงเฉพาะออเดอร์ที่ได้รับการชำระเงินแล้ว/i),
    ).toBeInTheDocument();

    // Click to close
    fireEvent.click(questionTrigger);
    expect(questionTrigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('provides quick action shortcuts to major operational pages', () => {
    localStorage.setItem('smartpos.language', 'th');
    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    expect(
      screen.getByRole('link', { name: /ออเดอร์และคิว/i }),
    ).toHaveAttribute('href', '/orders');
    expect(screen.getByRole('link', { name: /คิวครัว/i })).toHaveAttribute(
      'href',
      '/kitchen',
    );
    expect(screen.getByRole('link', { name: /เมนูอาหาร/i })).toHaveAttribute(
      'href',
      '/menu',
    );
    expect(
      screen.getByRole('link', { name: /ตั้งค่าร้านค้า/i }),
    ).toHaveAttribute('href', '/settings');
  });
});

describe('public guest help', () => {
  it('shows customer and public help content instead of store shortcuts when not logged in', () => {
    localStorage.setItem('smartpos.language', 'th');
    mocks.auth = { state: { status: 'anonymous', session: null } };

    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    expect(
      screen.getByRole('heading', { name: 'ศูนย์ช่วยเหลือผู้ใช้งาน' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'คู่มือใช้งานร้าน' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /ออเดอร์และคิว/i }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole('link', { name: /สำรวจร้านอาหาร/i }),
    ).toHaveAttribute('href', '/shop');
    expect(screen.getByRole('link', { name: /เข้าสู่ระบบ/i })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(screen.getByRole('link', { name: /สมัครสมาชิก/i })).toHaveAttribute(
      'href',
      '/register',
    );
    expect(
      screen.getByRole('heading', { name: 'วิธีค้นหาและสั่งอาหารออนไลน์' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'เปิดร้านค้ากับ VELOPOS' }),
    ).toBeInTheDocument();
  });

  it('switches to store help when signed in', () => {
    localStorage.setItem('smartpos.language', 'th');
    mocks.auth = {
      state: {
        status: 'authenticated',
        session: { user: { id: 'user-1', display_name: 'Owner' } },
      },
    };

    render(
      <LanguageProvider>
        <HelpHarness />
      </LanguageProvider>,
    );

    expect(
      screen.getByRole('heading', { name: 'คู่มือใช้งานร้าน' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /ออเดอร์และคิว/i }),
    ).toHaveAttribute('href', '/orders');
  });
});
