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
import { MerchantRegisterPage } from './MerchantRegisterPage';

const mocks = vi.hoisted(() => ({
  status: 'anonymous' as 'anonymous' | 'loading' | 'error' | 'authenticated',
  emailVerified: true,
  refresh: vi.fn(),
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
    refresh: mocks.refresh,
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

function renderMerchantPage(entry = '/merchants') {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/merchants" element={<MerchantRegisterPage />} />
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
        <MemoryRouter initialEntries={['/merchants']}>
          <MerchantRegisterPage />
        </MemoryRouter>
      </QueryClientProvider>
    </>
  );
}

function mockGatewayEndpoints({
  hasStore = false,
  canCreate = true,
  mfaEnabled = false,
  sessionVerified = false,
}: {
  hasStore?: boolean;
  canCreate?: boolean;
  mfaEnabled?: boolean;
  sessionVerified?: boolean;
} = {}) {
  fetchMock.mockImplementation(async (path: string) => {
    if (path === '/api/v1/organizations/store-status') {
      return {
        ok: true,
        json: async () => ({
          data: { has_store: hasStore, can_create_store: canCreate },
        }),
      };
    }
    if (path === '/api/v1/auth/mfa') {
      return {
        ok: true,
        json: async () => ({
          data: { enabled: mfaEnabled, session_verified: sessionVerified },
        }),
      };
    }
    return { ok: true, json: async () => ({ data: [] }) };
  });
}

describe('MerchantRegisterPage', () => {
  beforeEach(() => {
    mocks.status = 'anonymous';
    mocks.emailVerified = true;
    mocks.refresh.mockReset();
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders onboarding roadmap, package info, and sign-up/login CTAs for anonymous visitors', () => {
    renderMerchantPage();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'สมัครเปิดร้านอาหารกับ VELOPOS',
      }),
    ).toBeVisible();
    const breadcrumb = within(
      screen.getByRole('navigation', { name: 'เส้นทางนำทาง' }),
    );
    expect(breadcrumb.getByRole('link', { name: 'หน้าแรก' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(breadcrumb.getByText('สมัครร้านค้า')).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(
      screen.getByRole('region', { name: 'วิธีใช้งานและขั้นตอนเปิดร้านค้า' }),
    ).toHaveAttribute('id', 'guide');
    const pricingSection = screen.getByRole('region', {
      name: 'แพ็กเกจและค่าบริการ',
    });
    expect(pricingSection).toHaveAttribute('id', 'pricing');
    expect(
      within(pricingSection).getByRole('link', {
        name: 'ดูแพ็กเกจและเปรียบเทียบราคาทั้งหมด',
      }),
    ).toHaveAttribute('href', '/merchants/pricing');

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      gateway.getByRole('link', { name: 'สมัครบัญชีเพื่อเปิดร้าน' }),
    ).toHaveAttribute('href', '/register?returnTo=%2Fmerchants');
    expect(
      gateway.getByRole('link', {
        name: 'เข้าสู่ระบบด้วยบัญชีที่มีอยู่เพื่อเปิดร้าน',
      }),
    ).toHaveAttribute('href', '/login?returnTo=%2Fmerchants');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prompts unverified signed-in users to verify their email before setup', () => {
    mocks.status = 'authenticated';
    mocks.emailVerified = false;
    renderMerchantPage();

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      gateway.getByRole('link', { name: 'ยืนยันอีเมลเพื่อดำเนินการต่อ' }),
    ).toHaveAttribute('href', '/verify-email?returnTo=%2Fmerchants');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends existing store owners to workspace instead of setup', async () => {
    mocks.status = 'authenticated';
    mockGatewayEndpoints({ hasStore: true, canCreate: false });
    renderMerchantPage();

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      await gateway.findByRole('link', { name: 'เข้าจัดการร้านค้า' }),
    ).toHaveAttribute('href', '/workspace');
    expect(
      gateway.queryByRole('link', { name: 'เริ่มตั้งค่าร้านค้า' }),
    ).not.toBeInTheDocument();
  });

  it('shows disabled notice in single-store mode when store creation is closed', async () => {
    mocks.status = 'authenticated';
    mockGatewayEndpoints({ hasStore: false, canCreate: false });
    renderMerchantPage();

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      await gateway.findByText('ระบบนี้ไม่เปิดให้สร้างร้านเพิ่ม'),
    ).toBeVisible();
    expect(
      gateway.queryByRole('link', { name: 'เริ่มตั้งค่าร้านค้า' }),
    ).not.toBeInTheDocument();
  });

  it('guides verified users without 2FA to security settings while keeping setup reachable', async () => {
    mocks.status = 'authenticated';
    mockGatewayEndpoints({
      hasStore: false,
      canCreate: true,
      mfaEnabled: false,
      sessionVerified: false,
    });
    renderMerchantPage();

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      await gateway.findByRole('link', { name: 'ตั้งค่าความปลอดภัย 2 ชั้น' }),
    ).toHaveAttribute('href', '/security');
    expect(
      gateway.getByRole('link', { name: 'ไปหน้าตั้งค่าร้านต่อ' }),
    ).toHaveAttribute('href', '/setup');
  });

  it('unlocks direct setup CTA when email and 2FA session are verified', async () => {
    mocks.status = 'authenticated';
    mockGatewayEndpoints({
      hasStore: false,
      canCreate: true,
      mfaEnabled: true,
      sessionVerified: true,
    });
    renderMerchantPage();

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(
      await gateway.findByRole('link', { name: 'เริ่มตั้งค่าร้านค้า' }),
    ).toHaveAttribute('href', '/setup');
  });

  it('retries cleanly when store status check fails', async () => {
    mocks.status = 'authenticated';
    fetchMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { has_store: false, can_create_store: true },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { enabled: true, session_verified: true },
        }),
      });

    renderMerchantPage();
    const retry = await screen.findByRole('button', { name: 'ลองใหม่' });
    fireEvent.click(retry);

    expect(
      await screen.findByRole('link', { name: 'เริ่มตั้งค่าร้านค้า' }),
    ).toHaveAttribute('href', '/setup');
  });

  it('toggles merchant FAQ answers and renders English without Thai text', () => {
    localStorage.setItem('smartpos.language', 'th');
    rtlRender(
      <LanguageProvider>
        <LanguageSwitchHarness />
      </LanguageProvider>,
    );

    const faqTrigger = screen.getByRole('button', {
      name: 'สมัครร้านค้าแล้วเปิดใช้งานได้ทันทีเลยหรือไม่?',
    });
    expect(faqTrigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(faqTrigger);
    expect(faqTrigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]);
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Open your restaurant on VELOPOS',
      }),
    ).toBeVisible();
    expect(screen.getByRole('main').textContent).not.toMatch(
      /[\u0e01-\u0e3a\u0e40-\u0e5b]/i,
    );
    expect(screen.getByRole('contentinfo').textContent).not.toMatch(
      /[\u0e01-\u0e3a\u0e40-\u0e5b]/i,
    );
  });

  it('preserves selected plan and billing parameters through registration and setup links', async () => {
    const anonymousView = renderMerchantPage(
      '/merchants?plan=pro&billing=yearly',
    );

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(gateway.getByText('แพ็กเกจที่เลือก')).toBeVisible();
    expect(gateway.getByText('Pro · รายปี')).toBeVisible();
    expect(
      gateway.getByRole('link', { name: 'เปลี่ยนแพ็กเกจ' }),
    ).toHaveAttribute('href', '/merchants/pricing');
    expect(
      gateway.getByRole('link', { name: 'สมัครบัญชีเพื่อเปิดร้าน' }),
    ).toHaveAttribute(
      'href',
      '/register?returnTo=%2Fmerchants%3Fplan%3Dpro%26billing%3Dyearly',
    );
    anonymousView.unmount();

    mocks.status = 'authenticated';
    mockGatewayEndpoints({
      hasStore: false,
      canCreate: true,
      mfaEnabled: true,
      sessionVerified: true,
    });
    renderMerchantPage('/merchants?plan=pro&billing=yearly');
    expect(
      await screen.findByRole('link', { name: 'เริ่มตั้งค่าร้านค้า' }),
    ).toHaveAttribute('href', '/setup?plan=pro&billing=yearly');
  });

  it('carries selected plan returnTo into security setup when 2FA is not verified', async () => {
    mocks.status = 'authenticated';
    mockGatewayEndpoints({
      hasStore: false,
      canCreate: true,
      mfaEnabled: false,
      sessionVerified: false,
    });
    renderMerchantPage('/merchants?plan=pro&billing=yearly');

    expect(
      await screen.findByRole('link', { name: 'ตั้งค่าความปลอดภัย 2 ชั้น' }),
    ).toHaveAttribute(
      'href',
      '/security?returnTo=%2Fmerchants%3Fplan%3Dpro%26billing%3Dyearly',
    );
  });

  it('ignores unknown plan query values safely', () => {
    renderMerchantPage('/merchants?plan=invalid&billing=weekly');

    const gateway = within(
      screen.getByRole('region', { name: 'สถานะการสมัครร้านค้า' }),
    );
    expect(gateway.queryByText('แพ็กเกจที่เลือก')).not.toBeInTheDocument();
    expect(
      gateway.getByRole('link', { name: 'สมัครบัญชีเพื่อเปิดร้าน' }),
    ).toHaveAttribute('href', '/register?returnTo=%2Fmerchants');
  });
});
