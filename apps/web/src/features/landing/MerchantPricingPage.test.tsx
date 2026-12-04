import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render as rtlRender,
  screen,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider, useLanguage } from '../../app/language';
import { render } from '../../test/render';
import { MerchantPricingPage } from './MerchantPricingPage';

const mocks = vi.hoisted(() => ({
  status: 'anonymous' as 'anonymous' | 'loading' | 'error' | 'authenticated',
  emailVerified: true,
}));

const fetchMock = vi.fn();

vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: mocks.status,
      session:
        mocks.status === 'authenticated'
          ? {
              user: {
                id: 'merchant-user-1',
                display_name: 'Somchai Owner',
                email_verified: mocks.emailVerified,
              },
            }
          : null,
    },
    refresh: vi.fn(),
  }),
  useOptionalAuth: () => ({
    state: {
      status: mocks.status,
      session:
        mocks.status === 'authenticated'
          ? {
              user: {
                id: 'merchant-user-1',
                display_name: 'Somchai Owner',
                email_verified: mocks.emailVerified,
              },
            }
          : null,
    },
    signOut: vi.fn(),
  }),
}));

function renderPricingPage(entry = '/merchants/pricing') {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/merchants/pricing" element={<MerchantPricingPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function LanguageSwitchHarness() {
  const { setLanguage } = useLanguage();
  return (
    <>
      <button type="button" onClick={() => setLanguage('en')}>
        English
      </button>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={['/merchants/pricing']}>
          <MerchantPricingPage />
        </MemoryRouter>
      </QueryClientProvider>
    </>
  );
}

describe('MerchantPricingPage', () => {
  beforeEach(() => {
    mocks.status = 'anonymous';
    mocks.emailVerified = true;
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders three plans, comparison table, and switches between monthly and yearly billing', () => {
    renderPricingPage();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'เลือกแพ็กเกจที่เหมาะกับร้านของคุณ',
      }),
    ).toBeVisible();
    const breadcrumb = within(
      screen.getByRole('navigation', { name: 'เส้นทางนำทาง' }),
    );
    expect(breadcrumb.getByRole('link', { name: 'หน้าแรก' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(
      breadcrumb.getByRole('link', { name: 'สมัครร้านค้า' }),
    ).toHaveAttribute('href', '/merchants');
    expect(breadcrumb.getByText('แพ็กเกจและค่าบริการ')).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(screen.getByRole('heading', { name: 'Starter' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Pro' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Business' })).toBeVisible();
    expect(screen.getByText('฿490')).toBeVisible();
    expect(screen.getByText('฿1,290')).toBeVisible();
    expect(
      screen.getByText(
        'ช่วงเปิดให้บริการ (Pilot Program) · ทดลองใช้ฟรี 30 วันหลังตั้งค่าร้านเสร็จ',
      ),
    ).toBeVisible();
    expect(
      screen.getAllByText('ช่วง Pilot · ทดลองใช้ฟรี 30 วันหลังตั้งค่าร้าน'),
    ).toHaveLength(2);

    expect(
      screen.getByRole('link', { name: 'เริ่มใช้งานฟรี' }),
    ).toHaveAttribute('href', '/merchants?plan=starter&billing=monthly');
    expect(
      screen.getByRole('link', { name: 'เลือกแพ็กเกจ Pro' }),
    ).toHaveAttribute('href', '/merchants?plan=pro&billing=monthly');
    expect(screen.getByRole('link', { name: 'ติดต่อทีมงาน' })).toHaveAttribute(
      'href',
      '/help#help-support',
    );

    const yearlyButton = screen.getByRole('button', { name: /รายปี/ });
    expect(yearlyButton).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(yearlyButton);
    expect(yearlyButton).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByText('฿390')).toBeVisible();
    expect(screen.getByText('฿1,090')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'เลือกแพ็กเกจ Pro' }),
    ).toHaveAttribute('href', '/merchants?plan=pro&billing=yearly');

    const table = screen.getByRole('table');
    expect(
      within(table).getByRole('rowheader', {
        name: 'หน้าจอคิวครัว Real-time (รับเฉพาะ PAID)',
      }),
    ).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('routes existing store owners directly to workspace instead of onboarding', async () => {
    mocks.status = 'authenticated';
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/v1/organizations/store-status') {
        return {
          ok: true,
          json: async () => ({
            data: { has_store: true, can_create_store: false },
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [] }) };
    });

    renderPricingPage();

    const workspaceLinks = await screen.findAllByRole('link', {
      name: 'เข้าจัดการร้านค้าของคุณ',
    });
    expect(workspaceLinks).toHaveLength(2);
    for (const link of workspaceLinks) {
      expect(link).toHaveAttribute('href', '/workspace');
    }
  });

  it('shows store eligibility link when single-store mode disables store creation', async () => {
    mocks.status = 'authenticated';
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/v1/organizations/store-status') {
        return {
          ok: true,
          json: async () => ({
            data: { has_store: false, can_create_store: false },
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [] }) };
    });

    renderPricingPage();

    const statusLinks = await screen.findAllByRole('link', {
      name: 'ดูสถานะการเปิดร้าน',
    });
    expect(statusLinks).toHaveLength(2);
    for (const link of statusLinks) {
      expect(link).toHaveAttribute('href', '/merchants');
    }
  });

  it('toggles FAQ answers and translates cleanly to English without Thai characters', () => {
    localStorage.setItem('smartpos.language', 'th');
    rtlRender(
      <LanguageProvider>
        <LanguageSwitchHarness />
      </LanguageProvider>,
    );

    const faqButton = screen.getByRole('button', {
      name: 'หากเลือกแพ็กเกจ Pro ตอนนี้ จะมีการเรียกเก็บค่าบริการทันทีหรือไม่?',
    });
    expect(faqButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(faqButton);
    expect(faqButton).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]);
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Choose the plan that fits your restaurant',
      }),
    ).toBeVisible();
    expect(screen.getByRole('main').textContent).not.toMatch(
      /[\u0e01-\u0e3a\u0e40-\u0e5b]/i,
    );
    expect(screen.getByRole('contentinfo').textContent).not.toMatch(
      /[\u0e01-\u0e3a\u0e40-\u0e5b]/i,
    );
  });
});
