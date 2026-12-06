import { useLanguage } from '../../app/language';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CreditCard,
  Minus,
  PackageOpen,
  Plus,
  QrCode,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { Button, Card, Loading } from '../../components/ui/primitives';
import { exactDecimal, MAX_LINE_QUANTITY, moneyText } from '../../lib/pos-api';
import {
  centsText,
  estimatedLine,
  newTrackingToken,
  StorefrontError,
  storefrontRequest,
  type OnlineOrder,
  type ShopOrderInput,
  type ShopQuote,
  type ShopSettings,
  readTableToken,
} from '../../lib/storefront-api';
import { ShopError } from './StorefrontPage';
import { recordOrderPlaced, useInterestScope } from './customer-interests';
import {
  cartLineInput,
  cartLineKey,
  useShopCart,
  type ConfiguredCartEntry,
} from './shop-cart';
import { ShopOrderSteps } from './ShopOrderSteps';
import {
  openPaymentPage,
  requestShopPayment,
  savePaymentReturn,
  shopPaymentMode,
  type PaymentMode,
} from './shop-payment';
import { rememberShopOrder } from './shop-saved-orders';
import { readCheckoutContact, saveCheckoutContact } from './checkout-contact';
import { useOptionalAuth } from '../../app/AuthProvider';
import type { DeliveryPoint } from './delivery-point';
import { DeliveryLocationPicker } from './DeliveryLocationPicker';

// Page-specific presentation only.
// Global header/footer, API, and tracking logic stay unchanged.
const palette = {
  navy: 'var(--text-primary)',
  muted: 'var(--text-secondary)',
  yellow: 'var(--primary)',
  pale: 'var(--primary-subtle)',
  border: 'var(--border)',
  price: 'var(--primary-strong)',
};

const copy = {
  th: {
    cart: 'ตะกร้าสินค้า',
    checkout: 'ตรวจสอบและยืนยันคำสั่งซื้อ',
    tracking: 'ติดตามออเดอร์',
    backCart: 'กลับไปตะกร้า',
    dining: 'รูปแบบการรับประทาน',
    takeaway: 'ซื้อกลับบ้าน',
    dineIn: 'ทานที่ร้าน',
    table: 'โต๊ะ',
    tableFirst: 'ต้องเปิดจาก QR โต๊ะ',
    tableChoose: 'ต้องเปิดจาก QR ที่โต๊ะ',
    tableDemo: 'ทานที่ร้านต้องเปิดหน้านี้จาก QR ที่โต๊ะ',
    tableSelected: 'โต๊ะที่เลือก',
    payment: 'สถานะการชำระเงิน',
    paymentMethod: 'ช่องทางชำระเงิน',
    promptPay: 'พร้อมเพย์',
    promptPayTest: 'พร้อมเพย์ (ทดสอบ ไม่ตัดเงินจริง)',
    promptPayTestBadge: 'ทดสอบ',
    promptPayTestDesc: 'โหมดทดสอบ ไม่ตัดเงินจริง',
    promptPayLiveDesc: 'สแกน QR ชำระหลังยืนยันคำสั่งซื้อ',
    payAtStore: 'ชำระเงินที่ร้าน',
    payAtStoreDesc: 'ชำระเมื่อรับสินค้าหรือที่เคาน์เตอร์ร้าน',
    cash: 'เงินสด (ชำระตอนรับอาหาร)',
    cashTitle: 'เงินสด',
    cashDesc: 'ชำระตอนรับอาหาร',
    dineInPayment: 'ยังไม่ชำระเงิน ร้านจะตรวจสอบยอดหลังส่งออเดอร์',
    summary: 'สรุปคำสั่งซื้อ',
    items: 'รายการสินค้า',
    discount: 'ส่วนลด',
    lineTotal: 'ราคารวม',
    added: 'เพิ่มลงตะกร้าแล้ว',
    decrease: 'ลดจำนวน',
    increase: 'เพิ่มจำนวน',
    dineInDemo: 'สั่งอาหารที่โต๊ะ',
    demoNote: 'กรุณาเปิดหน้านี้จาก QR ที่โต๊ะเพื่อสั่งอาหาร',
    tableRequired: 'กรุณาเปิดหน้านี้จาก QR ที่โต๊ะเพื่อสั่งอาหาร',
    demoSuccess: 'พร้อมสั่งอาหารสำหรับโต๊ะ',
    demoNotSent: 'ยืนยันคำสั่งซื้อเพื่อส่งออเดอร์ไปยังร้าน',
    checkoutHint: 'ตรวจสอบรายการ ยอดล่าสุด และข้อมูลก่อนยืนยันคำสั่งซื้อ',
    priceReviewed: 'ยอดล่าสุดจากระบบร้าน',
    orderItems: 'รายการที่ตรวจสอบแล้ว',
    customer: 'ข้อมูลผู้สั่งซื้อ',
    customerNamePlaceholder: 'เช่น สมชาย ใจดี',
    contactPhonePlaceholder: 'เช่น 081-234-5678',
    customerNotePlaceholder:
      'เช่น ไม่ใส่ผักชี แยกน้ำจิ้ม หรือมารับเวลา 12:30 น.',
    pickup: 'รับสินค้าและชำระเงินที่ร้าน',
    orderWaiting: 'กำลังตรวจสอบยอดล่าสุด…',
  },
  en: {
    cart: 'Shopping cart',
    checkout: 'Review and confirm order',
    tracking: 'Track order',
    backCart: 'Back to cart',
    dining: 'Dining option',
    takeaway: 'Takeaway',
    dineIn: 'Dine in',
    table: 'Table',
    tableFirst: 'Open from a table QR',
    tableChoose: 'Open from a table QR',
    tableDemo: 'Dine-in ordering must start from a table QR code',
    tableSelected: 'Selected table',
    payment: 'Payment status',
    paymentMethod: 'Payment method',
    promptPay: 'PromptPay',
    promptPayTest: 'PromptPay (test, no real charge)',
    promptPayTestBadge: 'Test',
    promptPayTestDesc: 'Test mode, no real charge',
    promptPayLiveDesc: 'Scan QR code after confirming order',
    payAtStore: 'Pay at the store',
    payAtStoreDesc: 'Pay when collecting or at the counter',
    cash: 'Cash (pay when you collect)',
    cashTitle: 'Cash',
    cashDesc: 'Pay when you collect',
    dineInPayment: 'Unpaid. The store will confirm the total after submission.',
    summary: 'Order summary',
    items: 'Products',
    discount: 'Discount',
    lineTotal: 'Line total',
    added: 'Added to cart',
    decrease: 'Decrease quantity',
    increase: 'Increase quantity',
    dineInDemo: 'Order at table',
    demoNote: 'Open this page from a table QR code to order dine-in.',
    tableRequired: 'Open this page from a table QR code to order dine-in.',
    demoSuccess: 'Ready to order for table',
    demoNotSent: 'Confirm the order to send it to the store.',
    checkoutHint:
      'Review the items, latest total and your details before confirming the order',
    priceReviewed: 'Latest total from the store',
    orderItems: 'Verified items',
    customer: 'Customer details',
    customerNamePlaceholder: 'e.g. Somchai Jaidee',
    contactPhonePlaceholder: 'e.g. 081-234-5678',
    customerNotePlaceholder:
      'e.g. No cilantro, sauce on the side, or pickup at 12:30',
    pickup: 'Pick up and pay at the store',
    orderWaiting: 'Checking the latest total…',
  },
} as const;

const card: CSSProperties = {
  boxSizing: 'border-box',
  minWidth: 0,
  borderRadius: 'var(--radius-card)',
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  boxShadow: 'var(--shadow-card)',
};

const title: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 9,
  margin: '0 0 12px',
  fontSize: 17,
  fontWeight: 800,
  lineHeight: 1.5,
};

const pale: CSSProperties = {
  background: palette.pale,
  borderRadius: 'var(--radius-small)',
  padding: 14,
  marginBottom: 14,
};

const control: CSSProperties = {
  boxSizing: 'border-box',
  minHeight: 44,
  width: '100%',
  padding: '10px 12px',
  border: `1px solid ${palette.border}`,
  borderRadius: 'var(--radius-control)',
  background: 'var(--surface)',
  color: palette.navy,
  fontFamily: 'inherit',
  fontSize: 14,
  lineHeight: 1.45,
};

const action: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 9,
  minHeight: 46,
  width: '100%',
  padding: '10px 14px',
  border: 0,
  borderRadius: 'var(--radius-control)',
  background: palette.yellow,
  color: palette.navy,
  fontFamily: 'inherit',
  fontSize: 14,
  lineHeight: 1.5,
  fontWeight: 800,
  cursor: 'pointer',
};

const secondary: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  minHeight: 42,
  padding: '9px 15px',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-control)',
  background: 'var(--surface)',
  color: palette.navy,
  textDecoration: 'none',
  fontFamily: 'inherit',
  fontSize: 14,
  lineHeight: 1.5,
  fontWeight: 700,
  cursor: 'pointer',
};

interface RequestIdentity {
  key: string;
  token: string;
  paymentMode?: PaymentMode;
}

type DiningType = 'takeaway' | 'dine-in' | 'delivery';
/** The shop's online payment mode, or cash collected at handover. */
type CheckoutPayment = PaymentMode | 'cash';
type ShopQuoteWithShipping = ShopQuote & { shipping_fee?: string };

interface CheckoutNavigationState {
  diningType?: DiningType;
  quote?: ShopQuoteWithShipping;
}

function pendingIdentity(slug: string): RequestIdentity | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(`shop-pending:${slug}`) ?? 'null',
    ) as RequestIdentity | null;

    return value &&
      /^[a-f0-9-]{36}$/.test(value.key) &&
      /^[a-f0-9]{64}$/.test(value.token)
      ? {
          key: value.key,
          token: value.token,
          paymentMode:
            value.paymentMode === 'off' ||
            value.paymentMode === 'test' ||
            value.paymentMode === 'live'
              ? value.paymentMode
              : undefined,
        }
      : null;
  } catch {
    return null;
  }
}

function quantityText(value: bigint): string {
  return `${value / 1000n}.${(value % 1000n).toString().padStart(3, '0')}`;
}

function displayQuantity(quantity: string): string {
  const value = exactDecimal(quantity, 3);

  if (value === null) return quantity;

  const integer = value / 1000n;
  const decimal = value % 1000n;

  return decimal === 0n
    ? integer.toString()
    : `${integer}.${decimal.toString().padStart(3, '0').replace(/0+$/, '')}`;
}

export function ShopCartPage() {
  const { slug = '' } = useParams();
  const location = useLocation();
  return (
    <CartContents
      key={`${slug}:${location.pathname}:${location.search}`}
      slug={slug}
    />
  );
}

function CartContents({ slug }: { slug: string }) {
  const { t, language } = useLanguage();
  const scope = useInterestScope();
  const ui = copy[language];
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const tableToken = readTableToken(searchParams.toString());
  const isCheckout = location.pathname.endsWith('/checkout');
  const baseShopPath = location.pathname.replace(/\/(?:cart|checkout)$/, '');
  const cartPath = `${baseShopPath}/cart${location.search}`;
  const shopPath = `${baseShopPath}${location.search}`;
  const navigate = useNavigate();
  const cart = useShopCart(slug);
  const navigationState = (location.state ??
    null) as CheckoutNavigationState | null;
  const requestedFulfillment = searchParams.get('fulfillment');
  const [diningType, setDiningType] = useState<DiningType>(
    navigationState?.diningType ??
      (tableToken
        ? 'dine-in'
        : requestedFulfillment === 'DELIVERY'
          ? 'delivery'
          : 'takeaway'),
  );
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPoint, setDeliveryPoint] = useState<DeliveryPoint | null>(
    null,
  );
  const [reviewedQuote, setReviewedQuote] =
    useState<ShopQuoteWithShipping | null>(navigationState?.quote ?? null);

  const checkoutParams = new URLSearchParams(searchParams);
  if (diningType === 'delivery') {
    checkoutParams.set('fulfillment', 'DELIVERY');
  } else {
    checkoutParams.delete('fulfillment');
  }
  const checkoutPath = `${baseShopPath}/checkout${
    checkoutParams.toString() ? `?${checkoutParams.toString()}` : ''
  }`;

  const [identity] = useState<RequestIdentity>(
    () =>
      pendingIdentity(slug) ?? {
        key: crypto.randomUUID(),
        token: newTrackingToken(),
      },
  );

  const [pending, setPending] = useState(() => pendingIdentity(slug) !== null);

  const [retryInput, setRetryInput] = useState<ShopOrderInput | null>(null);
  const [selectedPayment, setSelectedPayment] =
    useState<CheckoutPayment | null>(null);

  const [customer, setCustomer] = useState({
    customer_name: '',
    contact_phone: '',
    customer_note: '',
  });

  // Remembered contact details: per account when signed in, else per device.
  // `undefined` while the session is still loading so a guest entry is never
  // offered to an account (or the reverse).
  const auth = useOptionalAuth();
  const contactOwner =
    auth?.state.status === 'loading'
      ? undefined
      : (auth?.state.session?.user.id ?? null);
  const [loadedContactOwner, setLoadedContactOwner] = useState<
    string | null | undefined
  >(undefined);
  // Adjust state when the owner becomes known or changes (sign-in/out).
  if (contactOwner !== undefined && contactOwner !== loadedContactOwner) {
    setLoadedContactOwner(contactOwner);
    const saved = readCheckoutContact(contactOwner);
    if (saved) {
      // Only fill fields the customer has not typed into yet.
      setCustomer((current) => ({
        ...current,
        customer_name: current.customer_name || saved.customer_name,
        contact_phone: current.contact_phone || saved.contact_phone,
      }));
      setDeliveryAddress((current) => current || saved.delivery_address);
    }
  }

  const [error, setError] = useState<unknown>(null);

  const queryClient = useQueryClient();
  const shopSettingsKey = ['storefront', slug, 'settings'];
  const shop = useQuery({
    queryKey: shopSettingsKey,
    queryFn: ({ signal }) =>
      storefrontRequest<ShopSettings & { delivery_enabled?: boolean }>(
        `/${slug}`,
        { signal },
      ),
    retry: false,
  });
  const paymentMode = shopPaymentMode(shop.data);
  const availablePayment =
    shop.isSuccess &&
    (paymentMode === 'off' || shop.data.promptpay_available === true)
      ? paymentMode
      : null;
  // Cash is paid at pickup or at the table, never for delivery.
  const cashAvailable =
    shop.isSuccess &&
    shop.data.cash_available === true &&
    diningType !== 'delivery';
  const paymentChoices: CheckoutPayment[] = [
    ...(availablePayment && !(availablePayment === 'off' && cashAvailable)
      ? [availablePayment]
      : []),
    ...(cashAvailable ? (['cash'] as const) : []),
  ];
  const selectedAvailablePayment =
    selectedPayment !== null && paymentChoices.includes(selectedPayment)
      ? selectedPayment
      : null;

  const quote = useMutation({
    mutationFn: () =>
      storefrontRequest<ShopQuoteWithShipping>(`/${slug}/quote`, {
        body: {
          ...(tableToken
            ? { fulfillment: 'PICKUP', table_token: tableToken }
            : diningType === 'delivery'
              ? { fulfillment: 'DELIVERY' }
              : {}),
          items: cart.items.map(cartLineInput),
        },
      }),
    onSuccess: (result) => {
      setReviewedQuote(result);

      if (!isCheckout) {
        navigate(checkoutPath);
      }
    },
  });

  const trackingPath = `/shop/${slug}/orders/${identity.key}#access=${identity.token}`;

  const finishOrder = () => {
    try {
      sessionStorage.removeItem(`shop-pending:${slug}`);
    } catch {
      // The confirmed order can still be recovered with its original identity.
    }
  };
  const [savedOrder, setSavedOrder] = useState<'test' | 'live' | null>(null);
  const [paymentRetryAt, setPaymentRetryAt] = useState(0);
  const [paymentWait, setPaymentWait] = useState(0);
  useEffect(() => {
    if (!paymentRetryAt) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((paymentRetryAt - Date.now()) / 1000),
      );
      setPaymentWait(remaining);
      if (!remaining) setPaymentRetryAt(0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [paymentRetryAt]);

  const payment = useMutation({
    retry: false,
    onError: (problem) => {
      if (!(problem instanceof StorefrontError) || problem.status !== 429)
        return;
      const seconds = problem.retryAfterSeconds ?? 0;
      if (seconds > 0) {
        setPaymentWait(seconds);
        setPaymentRetryAt(Date.now() + seconds * 1000);
      }
    },
    mutationFn: async (mode: 'test' | 'live') => {
      if (!tableToken) {
        try {
          rememberShopOrder(slug, identity.key, identity.token, true);
        } catch {
          throw new Error(t('storefront.theBrowserCouldNotSaveTheTracking'));
        }
      }
      const { attempt, url } = await requestShopPayment(
        slug,
        identity.key,
        identity.token,
        'checkout',
        undefined,
        mode,
      );
      if (attempt.state === 'PAID') {
        finishOrder();
        navigate(trackingPath, { replace: true });
        return;
      }
      if (!url && attempt.state !== 'PROCESSING') {
        throw new Error(t('storefront.customer.paymentLinkUnavailable'));
      }
      savePaymentReturn(slug, identity.key, identity.token, true);
      if (url) {
        openPaymentPage(url);
      } else {
        navigate(`/shop/${slug}/orders/${identity.key}?payment_return=1`, {
          replace: true,
        });
      }
      finishOrder();
    },
  });

  const continueAfterOrder = (order: OnlineOrder, chosenMode?: PaymentMode) => {
    // Settings can fail to refresh while the order request is in flight.
    const settings = queryClient.getQueryState<ShopSettings>(shopSettingsKey);
    if (!chosenMode && settings?.status !== 'success') return;
    const effectiveMode =
      chosenMode ??
      (order.payment_method === 'CASH'
        ? 'off'
        : shopPaymentMode(settings?.data));

    recordOrderPlaced(
      {
        shopSlug: slug,
        shopName: settings?.data?.name ?? order.store_name,
        categoryCodes: settings?.data?.category_codes,
        items:
          Array.isArray(order.items) && order.items.length
            ? order.items
            : cart.items,
      },
      scope,
    );

    if (contactOwner !== undefined) {
      saveCheckoutContact(contactOwner, {
        customer_name: customer.customer_name,
        contact_phone: customer.contact_phone,
        delivery_address: diningType === 'delivery' ? deliveryAddress : '',
      });
    }

    cart.update([]);
    setRetryInput(null);
    setError(null);
    if (effectiveMode !== 'off' && order.payment_status !== 'PAID_AT_STORE') {
      setSavedOrder(effectiveMode);
      payment.mutate(effectiveMode);
      return;
    }
    if (!tableToken) {
      try {
        rememberShopOrder(
          slug,
          identity.key,
          identity.token,
          effectiveMode !== 'off',
        );
      } catch {
        // Confirmed orders can still be opened with the private tracking link.
      }
    }
    finishOrder();
    navigate(trackingPath, { replace: true });
  };

  const submission = useMutation({
    mutationFn: ({ input }: { input: ShopOrderInput; mode?: PaymentMode }) =>
      storefrontRequest<OnlineOrder>(`/${slug}/orders`, {
        body: input,
        key: identity.key,
      }),

    onSuccess: (order, { mode }) => continueAfterOrder(order, mode),

    onError: (problem) => {
      setError(problem);

      if (
        problem instanceof StorefrontError &&
        [
          'INVALID_INPUT',
          'PRICE_CHANGED',
          'INSUFFICIENT_STOCK',
          'STORE_CLOSED',
        ].includes(problem.code)
      ) {
        setPending(false);
        setRetryInput(null);
        quote.reset();
        void shop.refetch();
      }
    },
  });

  const recovery = useMutation({
    mutationFn: () =>
      storefrontRequest<OnlineOrder>(`/${slug}/track`, {
        body: {
          order_id: identity.key,
          access_token: identity.token,
        },
      }),

    onSuccess: (order) =>
      continueAfterOrder(order, pendingIdentity(slug)?.paymentMode),

    onError: (problem) => setError(problem),
  });

  const send = (
    input: ShopOrderInput,
    mode = pendingIdentity(slug)?.paymentMode,
  ) => {
    if (submission.isPending || !shop.isSuccess) return;

    try {
      sessionStorage.setItem(
        `shop-pending:${slug}`,
        JSON.stringify({ ...identity, paymentMode: mode }),
      );
    } catch {
      setError(new Error(t('storefront.theBrowserCouldNotSaveTheTracking')));
      return;
    }

    setPending(true);
    setRetryInput(input);
    setError(null);
    submission.mutate({ input, mode });
  };

  const resetReview = () => {
    quote.reset();
    setReviewedQuote(null);
    setError(null);
  };

  const selectDining = (mode: DiningType) => {
    if (mode !== diningType) {
      setDiningType(mode);
      resetReview();
    }
  };

  const valid =
    cart.items.length > 0 &&
    cart.items.every((item) => {
      const units = exactDecimal(item.quantity, 3);

      return (
        units !== null &&
        units > 0n &&
        units <= MAX_LINE_QUANTITY &&
        (!['COUNT', 'PACKAGING'].includes(item.unit_type) ||
          units % 1000n === 0n)
      );
    });

  const { mutate: requestQuote, isPending: isQuotePending } = quote;

  useEffect(() => {
    if (isCheckout) {
      try {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } catch {
        // Ignore scrolling in non-browser test environments.
      }
    }
  }, [isCheckout]);

  useEffect(() => {
    if (
      pending ||
      !isCheckout ||
      reviewedQuote ||
      isQuotePending ||
      !shop.data ||
      !valid ||
      tableToken === null ||
      (diningType === 'dine-in' && !tableToken)
    ) {
      return;
    }

    requestQuote();
  }, [
    diningType,
    isCheckout,
    isQuotePending,
    pending,
    requestQuote,
    reviewedQuote,
    shop.data,
    tableToken,
    valid,
  ]);

  // Existing pending-order recovery.
  if (savedOrder) {
    const rateLimited =
      payment.error instanceof StorefrontError && payment.error.status === 429;
    return (
      <div className="shop-cart-page">
        <Card className="shop-checkout">
          <h1>{t('storefront.customer.paymentTitle')}</h1>
          {payment.isPending && (
            <Loading>{t('storefront.customer.openingPayment')}</Loading>
          )}
          {rateLimited ? (
            <div className="error-state" role="alert">
              <p>{t('storefront.customer.paymentRateLimited')}</p>
              {paymentWait > 0 && (
                <p role="timer" aria-live="off">
                  {t('storefront.customer.paymentRetryIn')}{' '}
                  {Math.floor(paymentWait / 60)}:
                  {String(paymentWait % 60).padStart(2, '0')}
                </p>
              )}
            </div>
          ) : (
            payment.error && <ShopError error={payment.error} />
          )}
          <Button
            disabled={payment.isPending || paymentWait > 0}
            onClick={() => {
              if (payment.isPending || Date.now() < paymentRetryAt) return;
              payment.mutate(savedOrder);
            }}
          >
            {t('storefront.customer.retryOpeningPayment')}
          </Button>
        </Card>
      </div>
    );
  }
  if (pending) {
    const pendingActionsDisabled =
      submission.isPending || recovery.isPending || !shop.isSuccess;
    return (
      <div className="shop-cart-page">
        <Card className="shop-checkout">
          <h1>
            {submission.isPending
              ? t('storefront.submittingOrder')
              : t('storefront.checkTheOriginalRequestBeforeResubmitting')}
          </h1>

          <p>
            {t('storefront.requestId')} <code>{identity.key}</code>
          </p>

          <p>{t('storefront.ifTheNetworkFailsTheOrderMay')}</p>

          {shop.isFetching && !shop.isSuccess ? (
            <Loading>{t('storefront.loadingSettings')}</Loading>
          ) : (
            shop.error && (
              <ShopError error={shop.error} retry={() => void shop.refetch()} />
            )
          )}
          {error != null && <ShopError error={error} />}

          <div className="shop-actions">
            <Button
              disabled={pendingActionsDisabled}
              onClick={() => recovery.mutate()}
            >
              {t('storefront.checkOrderResult')}
            </Button>

            {retryInput && (
              <Button
                className="button-secondary"
                disabled={pendingActionsDisabled}
                onClick={() => send(retryInput)}
              >
                {t('storefront.retryTheSameRequest')}
              </Button>
            )}

            {recovery.error instanceof StorefrontError &&
              recovery.error.status === 404 && (
                <Button
                  className="button-secondary"
                  onClick={() => {
                    setPending(false);
                    setError(null);
                    quote.reset();
                  }}
                >
                  {t('storefront.returnToReviewWithTheSameId')}
                </Button>
              )}
          </div>

          <p>{t('storefront.contactDetailsAreNotStoredInThe')}</p>
        </Card>
      </div>
    );
  }

  const busy = quote.isPending || submission.isPending;

  const estimated = cart.items.reduce(
    (total, item) =>
      total + (estimatedLine(item.unit_price, item.quantity) ?? 0n),
    0n,
  );

  const reviewDisabled =
    busy ||
    !valid ||
    tableToken === null ||
    (diningType === 'dine-in' && !tableToken) ||
    !shop.data?.accepting_orders;
  const submitDisabled =
    busy ||
    selectedAvailablePayment === null ||
    !shop.isSuccess ||
    !shop.data?.accepting_orders ||
    (diningType === 'delivery' && (!deliveryAddress.trim() || !deliveryPoint));

  const submitOrder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (
      !reviewedQuote ||
      !isCheckout ||
      busy ||
      selectedAvailablePayment === null ||
      (diningType === 'dine-in' && !tableToken) ||
      tableToken === null ||
      (diningType === 'delivery' &&
        (!deliveryAddress.trim() || !deliveryPoint)) ||
      !valid ||
      !shop.isSuccess ||
      !shop.data?.accepting_orders
    ) {
      return;
    }

    send(
      {
        ...customer,
        items: cart.items.map(cartLineInput),
        quote_id: reviewedQuote.quote_id,
        ...(tableToken
          ? { fulfillment: 'PICKUP', table_token: tableToken }
          : diningType === 'delivery'
            ? {
                fulfillment: 'DELIVERY',
                delivery_address: deliveryAddress.trim(),
                // Guarded above; the API rejects delivery without a pin.
                delivery_latitude: deliveryPoint?.latitude,
                delivery_longitude: deliveryPoint?.longitude,
              }
            : {}),
        access_token: identity.token,
        payment_method:
          selectedAvailablePayment === 'cash' ? 'CASH' : 'PROMPTPAY',
      },
      // Cash orders skip online payment and go straight to tracking.
      selectedAvailablePayment === 'cash' ? 'off' : selectedAvailablePayment,
    );
  };

  // PAGE 2: CHECKOUT
  if (isCheckout && !reviewedQuote) {
    return (
      <div className="shop-cart-page shop-review-page">
        <PageHeader
          heading={ui.checkout}
          backText={ui.backCart}
          onBack={() => navigate(cartPath)}
        />

        <ShopOrderSteps active={2} />

        {shop.isPending || quote.isPending ? (
          <Loading>{ui.orderWaiting}</Loading>
        ) : (
          <>
            {shop.error && (
              <ShopError error={shop.error} retry={() => void shop.refetch()} />
            )}
            {quote.error && (
              <ShopError error={quote.error} retry={() => quote.mutate()} />
            )}
            {!valid && (
              <p role="alert">
                {t('storefront.enterValidQuantitiesPiecePackProductsRequire')}
              </p>
            )}
            {diningType === 'dine-in' && !tableToken && (
              <p role="alert">{ui.tableRequired}</p>
            )}
          </>
        )}

        <button
          type="button"
          onClick={() => navigate(cartPath)}
          style={{ ...secondary, width: '100%' }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {ui.backCart}
        </button>
      </div>
    );
  }

  const checkout =
    isCheckout && reviewedQuote ? (
      <div className="shop-cart-page shop-review-page">
        <PageHeader
          heading={ui.checkout}
          backText={ui.backCart}
          onBack={() => navigate(cartPath)}
        />

        <ShopOrderSteps active={2} />

        <p
          style={{
            margin: '6px 0 18px',
            fontSize: 14,
            color: palette.muted,
          }}
        >
          {ui.checkoutHint}
        </p>

        {shop.error && (
          <ShopError error={shop.error} retry={() => void shop.refetch()} />
        )}

        {error != null && <ShopError error={error} />}

        <div className="shop-review-layout">
          {/* VERIFIED ORDER */}
          <section
            style={{
              ...card,
              padding: 'var(--card-padding, 24px)',
            }}
          >
            <h2 style={title}>
              <ShoppingBag size={21} aria-hidden="true" />
              {ui.orderItems}
            </h2>

            {reviewedQuote.items.map((item) => (
              <div
                key={item.line_key ?? item.variant_id}
                style={{
                  borderBottom: `1px solid ${palette.border}`,
                  padding: '12px 0',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    alignItems: 'start',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ overflowWrap: 'anywhere' }}>
                      {item.product_name}
                    </strong>

                    <div
                      style={{
                        fontSize: 13,
                        color: palette.muted,
                        marginTop: 3,
                      }}
                    >
                      {item.variant_name} · {displayQuantity(item.quantity)}{' '}
                      {item.unit}
                    </div>
                    {item.selected_options?.length ? (
                      <div className="menu-option-summary">
                        {item.selected_options
                          .map((option) => option.option_label)
                          .join(', ')}
                      </div>
                    ) : null}
                  </div>

                  <strong
                    style={{
                      color: palette.price,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    ฿{moneyText(item.line_total)}
                  </strong>
                </div>
              </div>
            ))}

            <div
              style={{
                ...pale,
                marginTop: 18,
                marginBottom: 0,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <strong>{ui.priceReviewed}</strong>

              <h3
                style={{
                  color: palette.price,
                  fontSize: 24,
                  margin: 0,
                }}
              >
                ฿{moneyText(reviewedQuote.estimated_total)}
              </h3>
            </div>

            <p
              style={{
                margin: '11px 0 0',
                fontSize: 12,
                color: palette.muted,
              }}
            >
              {diningType === 'delivery'
                ? language === 'th'
                  ? 'ยอดรวมรวมค่าจัดส่งแล้ว ยังไม่รวมส่วนลด/รางวัลที่อาจใช้ได้ที่ POS'
                  : 'Total includes the quoted shipping fee. Excludes discounts / rewards that may apply at POS.'
                : t('storefront.excludesDiscountsRewardsThatMayApplyAt')}
            </p>

            <p
              style={{
                margin: '12px 0 0',
                fontSize: 13,
                color: palette.muted,
              }}
            >
              <Check
                size={16}
                aria-hidden="true"
                style={{
                  verticalAlign: 'middle',
                  marginRight: 6,
                }}
              />
              {language === 'th'
                ? 'ยังไม่ชำระเงิน ร้านจะตรวจสอบยอดหลังส่งคำสั่งซื้อ'
                : 'Unpaid. The store will confirm the total after submission.'}
            </p>
            {reviewedQuote.table_code && (
              <p>
                {t('storefront.tableLabel', { code: reviewedQuote.table_code })}
              </p>
            )}
            {diningType === 'delivery' && reviewedQuote.shipping_fee && (
              <p>
                {t('storefront.deliveryFeeLabel', {
                  amount: moneyText(reviewedQuote.shipping_fee),
                })}
              </p>
            )}
          </section>

          {/* CUSTOMER FORM */}
          <form
            className="shop-customer-form"
            onSubmit={submitOrder}
            style={{
              ...card,
              padding: 'var(--card-padding, 24px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--card-gap, 24px)',
            }}
          >
            <h2 style={{ ...title, marginBottom: 0 }}>{ui.customer}</h2>

            <label style={{ fontSize: 14, fontWeight: 600 }}>
              {t('storefront.pickupRecipientName')}
              <input
                style={control}
                required
                maxLength={200}
                autoComplete="name"
                placeholder={ui.customerNamePlaceholder}
                value={customer.customer_name}
                onChange={(event) =>
                  setCustomer({
                    ...customer,
                    customer_name: event.target.value,
                  })
                }
              />
            </label>

            <label style={{ fontSize: 14, fontWeight: 600 }}>
              {t('storefront.contactPhone')}
              <input
                style={control}
                required
                type="tel"
                minLength={3}
                maxLength={30}
                autoComplete="tel"
                placeholder={ui.contactPhonePlaceholder}
                value={customer.contact_phone}
                onChange={(event) =>
                  setCustomer({
                    ...customer,
                    contact_phone: event.target.value,
                  })
                }
              />
            </label>

            {diningType === 'delivery' && (
              <label style={{ fontSize: 14, fontWeight: 600 }}>
                {language === 'th'
                  ? 'ที่อยู่จัดส่งโดยละเอียด'
                  : 'Detailed delivery address'}
                <textarea
                  rows={4}
                  required
                  maxLength={1900}
                  autoComplete="street-address"
                  placeholder={
                    language === 'th'
                      ? 'บ้านเลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์'
                      : 'House number, street, district, province and postal code'
                  }
                  style={control}
                  value={deliveryAddress}
                  onChange={(event) => setDeliveryAddress(event.target.value)}
                />
              </label>
            )}

            {diningType === 'delivery' && (
              <DeliveryLocationPicker
                value={deliveryPoint}
                onChange={setDeliveryPoint}
              />
            )}

            <label style={{ fontSize: 14, fontWeight: 600 }}>
              {t('storefront.noteToStore')}
              <textarea
                rows={3}
                maxLength={1000}
                placeholder={ui.customerNotePlaceholder}
                style={{
                  ...control,
                  resize: 'vertical',
                }}
                value={customer.customer_note}
                onChange={(event) =>
                  setCustomer({
                    ...customer,
                    customer_note: event.target.value,
                  })
                }
              />
            </label>

            <fieldset className="shop-payment-method">
              <legend>{ui.paymentMethod}</legend>
              {paymentChoices.length ? (
                <div className="shop-payment-options">
                  {paymentChoices.map((choice) => {
                    const selected = selectedAvailablePayment === choice;
                    const descId = `shop-payment-desc-${choice}`;
                    const option =
                      choice === 'cash'
                        ? {
                            method: 'cash',
                            accessibleLabel: ui.cash,
                            title: ui.cashTitle,
                            description: ui.cashDesc,
                            badge: null,
                            Icon: Banknote,
                          }
                        : choice === 'off'
                          ? {
                              method: 'store',
                              accessibleLabel: ui.payAtStore,
                              title: ui.payAtStore,
                              description: ui.payAtStoreDesc,
                              badge: null,
                              Icon: Store,
                            }
                          : choice === 'test'
                            ? {
                                method: 'promptpay',
                                accessibleLabel: ui.promptPayTest,
                                title: ui.promptPay,
                                description: ui.promptPayTestDesc,
                                badge: ui.promptPayTestBadge,
                                Icon: QrCode,
                              }
                            : {
                                method: 'promptpay',
                                accessibleLabel: ui.promptPay,
                                title: ui.promptPay,
                                description: ui.promptPayLiveDesc,
                                badge: null,
                                Icon: QrCode,
                              };

                    return (
                      <label
                        key={choice}
                        className="shop-payment-option"
                        data-method={option.method}
                        data-selected={selected || undefined}
                      >
                        <span
                          className="shop-payment-option-icon"
                          aria-hidden="true"
                        >
                          <option.Icon size={24} />
                        </span>
                        <span className="shop-payment-option-copy">
                          <span className="shop-payment-option-header">
                            <span className="shop-payment-option-title">
                              {option.title}
                            </span>
                            {option.badge && (
                              <span className="shop-payment-option-badge">
                                {option.badge}
                              </span>
                            )}
                          </span>
                          <span
                            id={descId}
                            className="shop-payment-option-desc"
                          >
                            {option.description}
                          </span>
                        </span>
                        <span className="shop-payment-option-indicator">
                          <input
                            type="radio"
                            name="payment-method"
                            required
                            aria-label={option.accessibleLabel}
                            aria-describedby={descId}
                            checked={selected}
                            onChange={() => setSelectedPayment(choice)}
                          />
                          {selected && (
                            <Check
                              className="shop-payment-option-check"
                              size={16}
                              strokeWidth={3}
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : shop.isSuccess ? (
                <p role="status" className="shop-payment-unavailable">
                  {t('storefront.customer.paymentsUnavailable')}
                </p>
              ) : !shop.error ? (
                <Loading>{t('storefront.loadingSettings')}</Loading>
              ) : null}
            </fieldset>

            {availablePayment &&
              availablePayment !== 'test' &&
              selectedAvailablePayment !== 'cash' && (
                <label
                  key={`payment-consent:${availablePayment}`}
                  className="shop-consent"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    fontSize: 13,
                    fontWeight: 400,
                    lineHeight: 1.65,
                  }}
                >
                  <input
                    type="checkbox"
                    required
                    style={{
                      marginTop: 4,
                      flexShrink: 0,
                    }}
                  />
                  {availablePayment === 'live'
                    ? t('storefront.customer.confirmRealOrder')
                    : t('storefront.confirmPayAtStore')}
                </label>
              )}

            <p
              style={{
                margin: 0,
                fontSize: 12,
                lineHeight: 1.6,
                color: palette.muted,
              }}
            >
              {t('storefront.theStoreUsesYourNameAndPhone')}
            </p>

            <button
              className="shop-checkout-submit"
              type="submit"
              disabled={submitDisabled}
              style={{
                ...action,
                opacity: submitDisabled ? 0.6 : 1,
                cursor: submitDisabled ? 'not-allowed' : 'pointer',
              }}
            >
              {t('storefront.submitOrderUnpaid')}
              <ArrowRight size={18} aria-hidden="true" />
            </button>

            {shop.data && !shop.data.accepting_orders && (
              <p role="status">
                {t('storefront.theStoreHasTemporarilyPausedOrders')}
              </p>
            )}

            <button
              type="button"
              onClick={resetReview}
              style={{
                ...secondary,
                width: '100%',
              }}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {ui.backCart}
            </button>
          </form>
        </div>
      </div>
    ) : null;

  // PAGE 1: CART
  return (
    <>
      {checkout}
      <div className="shop-cart-page" hidden={isCheckout}>
        <PageHeader
          heading={t('storefront.customer.cartTitle')}
          backText={t('storefront.chooseMoreProducts')}
          to={shopPath}
        />

        <ShopOrderSteps active={1} />

        {tableToken === null && (
          <p role="alert">{t('storefront.invalidTableLink')}</p>
        )}

        {shop.isPending && (
          <Loading>{t('storefront.checkingStoreStatus')}</Loading>
        )}

        {shop.error && (
          <ShopError error={shop.error} retry={() => void shop.refetch()} />
        )}

        {cart.items.length === 0 ? (
          <div
            style={{
              ...card,
              padding: 'var(--card-padding, 24px)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              textAlign: 'center',
            }}
          >
            <ShoppingCart size={38} color={palette.muted} aria-hidden="true" />

            <h2 style={{ margin: 0 }}>{t('storefront.yourCartIsEmpty')}</h2>

            <Link to={shopPath} style={secondary}>
              {t('storefront.backToProducts')}
            </Link>
          </div>
        ) : (
          <div className="shop-cart-layout">
            {/* PRODUCTS */}
            <section
              className="shop-cart-products"
              aria-label={t('storefront.cartItems')}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--card-gap, 24px)',
                minWidth: 0,
              }}
            >
              {shop.data?.name && (
                <p className="customer-cart-store">
                  <Store size={18} aria-hidden="true" />
                  {shop.data.name}
                </p>
              )}
              {cart.items.map((item) => (
                <CartLineItem
                  key={cartLineKey(item)}
                  item={item}
                  busy={busy}
                  onUpdateQuantity={(quantity) => {
                    cart.update(
                      cart.items.map((entry) =>
                        cartLineKey(entry) === cartLineKey(item)
                          ? { ...entry, quantity }
                          : entry,
                      ),
                    );

                    resetReview();
                  }}
                  onRemove={() => {
                    cart.update(
                      cart.items.filter(
                        (entry) => cartLineKey(entry) !== cartLineKey(item),
                      ),
                    );

                    resetReview();
                  }}
                />
              ))}
              <Link className="customer-cart-add-more" to={shopPath}>
                {t('storefront.customer.addMore')}
              </Link>
            </section>

            {/* ORDER SUMMARY */}
            <aside
              className="shop-cart-summary"
              style={{
                ...card,
                minWidth: 0,
                padding: 'var(--card-padding, 24px)',
              }}
            >
              {/* FULFILLMENT OPTION (reference screen 7) */}
              <section style={{ marginBottom: 15 }}>
                <h2 id="shop-fulfillment-title" style={title}>
                  <UtensilsCrossed size={21} aria-hidden="true" />
                  {t('storefront.customer.fulfillmentTitle')}
                </h2>

                <div
                  className="customer-fulfillment-options"
                  role="group"
                  aria-labelledby="shop-fulfillment-title"
                >
                  <button
                    type="button"
                    className="customer-fulfillment-option"
                    aria-pressed={diningType === 'takeaway'}
                    disabled={busy || !!tableToken}
                    onClick={() => selectDining('takeaway')}
                  >
                    <ShoppingBag size={20} aria-hidden="true" />
                    <span>{t('storefront.customer.fulfillmentPickup')}</span>
                    {diningType === 'takeaway' && (
                      <Check
                        className="customer-fulfillment-check"
                        size={18}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  {/* Dine-in starts only from a table QR; never invent a table. */}
                  {tableToken && (
                    <button
                      type="button"
                      className="customer-fulfillment-option"
                      aria-pressed={diningType === 'dine-in'}
                      disabled={busy}
                      onClick={() => selectDining('dine-in')}
                    >
                      <UtensilsCrossed size={20} aria-hidden="true" />
                      <span>{t('storefront.customer.fulfillmentDineIn')}</span>
                      {diningType === 'dine-in' && (
                        <Check
                          className="customer-fulfillment-check"
                          size={18}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                  {!tableToken && (
                    <button
                      type="button"
                      className="customer-fulfillment-option"
                      aria-pressed={diningType === 'delivery'}
                      disabled={busy || !shop.data?.delivery_enabled}
                      aria-describedby={
                        shop.data?.delivery_enabled
                          ? undefined
                          : 'shop-fulfillment-delivery-hint'
                      }
                      onClick={() => selectDining('delivery')}
                    >
                      <Truck size={20} aria-hidden="true" />
                      <span>
                        {t('storefront.customer.fulfillmentDelivery')}
                      </span>
                      {diningType === 'delivery' && (
                        <Check
                          className="customer-fulfillment-check"
                          size={18}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                </div>
                {!tableToken &&
                  shop.isSuccess &&
                  !shop.data?.delivery_enabled && (
                    <p
                      id="shop-fulfillment-delivery-hint"
                      className="customer-fulfillment-hint"
                    >
                      {t('storefront.customer.fulfillmentDeliveryOff')}
                    </p>
                  )}
              </section>

              {/* TABLE CONTEXT */}
              {!tableToken && diningType === 'dine-in' && (
                <section
                  className="shop-cart-table-section"
                  style={{
                    marginBottom: 15,
                    paddingBottom: 15,
                    borderBottom: `1px solid ${palette.border}`,
                  }}
                >
                  <h2 style={{ ...title, fontSize: 15, marginBottom: 8 }}>
                    <UtensilsCrossed size={19} aria-hidden="true" />
                    {ui.table}
                  </h2>

                  <p
                    role="status"
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: 'var(--primary-strong)',
                    }}
                  >
                    {ui.tableRequired}
                  </p>
                </section>
              )}

              {/* PAYMENT */}
              <section style={pale}>
                <h2 style={title}>
                  <CreditCard size={20} aria-hidden="true" />
                  {ui.payment}
                </h2>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    fontSize: 13,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      width: 20,
                      height: 20,
                      borderRadius: '50%',
                      flexShrink: 0,
                      border: `4px solid ${palette.yellow}`,
                      background: palette.navy,
                      boxShadow: 'inset 0 0 0 3px white',
                    }}
                  />

                  <span>
                    {language === 'th'
                      ? 'ยังไม่ชำระเงิน ร้านจะตรวจสอบยอดหลังส่งคำสั่งซื้อ'
                      : 'Unpaid. The store will confirm the total after submission.'}
                  </span>
                </div>

                {diningType === 'takeaway' &&
                  !tableToken &&
                  shop.data?.pickup_instructions && (
                    <p
                      style={{
                        margin: '9px 0 0 30px',
                        color: palette.muted,
                        fontSize: 12,
                        overflowWrap: 'anywhere',
                        lineHeight: 1.5,
                      }}
                    >
                      {shop.data.pickup_instructions}
                    </p>
                  )}
              </section>

              {/* TOTALS */}
              <section
                style={{
                  borderTop: `1px solid ${palette.border}`,
                  paddingTop: 14,
                  marginBottom: 14,
                }}
              >
                <h2 style={title}>{ui.summary}</h2>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 10,
                    color: palette.muted,
                  }}
                >
                  <span>
                    {ui.items} ({cart.items.length})
                  </span>

                  <span
                    style={{
                      whiteSpace: 'nowrap',
                      color: palette.navy,
                    }}
                  >
                    ฿{moneyText(centsText(estimated))}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                    marginBottom: 12,
                    color: palette.muted,
                  }}
                >
                  <span>{ui.discount}</span>
                  <span>—</span>
                </div>

                <div
                  className="shop-cart-estimated-total"
                  style={{
                    marginBottom: 0,
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <strong style={{ fontSize: 13 }}>
                    {t('storefront.estimatedCartTotal')}
                  </strong>

                  <strong
                    style={{
                      color: palette.price,
                      fontSize: 23,
                    }}
                  >
                    ฿{moneyText(centsText(estimated))}
                  </strong>
                </div>
              </section>

              {/* ACTION BUTTON */}
              <button
                type="button"
                disabled={reviewDisabled}
                onClick={() => {
                  setError(null);
                  quote.mutate();
                }}
                style={{
                  ...action,
                  opacity: reviewDisabled ? 0.6 : 1,
                  cursor: reviewDisabled ? 'not-allowed' : 'pointer',
                }}
              >
                {quote.isPending
                  ? ui.orderWaiting
                  : t('storefront.reviewItemsAndLatestTotal')}
                <ArrowRight size={17} aria-hidden="true" />
              </button>

              {diningType === 'dine-in' && !tableToken && (
                <p
                  role="status"
                  style={{
                    margin: '10px 0 0',
                    fontSize: 12,
                    color: 'var(--primary-strong)',
                  }}
                >
                  {ui.tableRequired}
                </p>
              )}

              {shop.data && !shop.data.accepting_orders && (
                <p role="status">
                  {t('storefront.theStoreHasTemporarilyPausedOrders')}
                </p>
              )}

              {!valid && (
                <p role="alert">
                  {t('storefront.enterValidQuantitiesPiecePackProductsRequire')}
                </p>
              )}

              {quote.error && <ShopError error={quote.error} />}

              {error != null && <ShopError error={error} />}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}

function PageHeader({
  heading,
  backText,
  to,
  onBack,
}: {
  heading: string;
  backText: string;
  to?: string;
  onBack?: () => void;
}) {
  const content = (
    <>
      <ArrowLeft size={17} aria-hidden="true" />
      {backText}
    </>
  );

  return (
    <div className="shop-page-heading">
      <h1>{heading}</h1>

      {to ? (
        <Link className="shop-secondary-action" to={to}>
          {content}
        </Link>
      ) : (
        <button
          className="shop-secondary-action"
          type="button"
          onClick={onBack}
        >
          {content}
        </button>
      )}
    </div>
  );
}

function CartLineItem({
  item,
  busy,
  onUpdateQuantity,
  onRemove,
}: {
  item: ConfiguredCartEntry;
  busy: boolean;
  onUpdateQuantity: (quantity: string) => void;
  onRemove: () => void;
}) {
  const { t, language } = useLanguage();
  const ui = copy[language];

  const [imageFailed, setImageFailed] = useState(false);
  const [quantityInput, setQuantityInput] = useState(() =>
    displayQuantity(item.quantity),
  );
  const [editing, setEditing] = useState(false);

  const isCount = ['COUNT', 'PACKAGING'].includes(item.unit_type);
  const amount = exactDecimal(item.quantity, 3);
  const step = isCount ? 1000n : 1n;
  const lineTotal = estimatedLine(item.unit_price, item.quantity);

  const changeBy = (delta: bigint) => {
    if (
      amount === null ||
      amount + delta * step <= 0n ||
      amount + delta * step > MAX_LINE_QUANTITY
    ) {
      return;
    }

    const value = quantityText(amount + delta * step);

    setEditing(false);
    setQuantityInput(displayQuantity(value));
    onUpdateQuantity(value);
  };

  const handleQuantityChange = (input: string) => {
    if (isCount ? !/^\d*$/.test(input) : !/^\d*(\.\d{0,3})?$/.test(input)) {
      return;
    }

    setEditing(true);
    setQuantityInput(input);

    if (input === '' || input === '.') return;

    const parsed = exactDecimal(isCount ? `${input}.000` : input, 3);

    if (parsed !== null && parsed > 0n && parsed <= MAX_LINE_QUANTITY) {
      onUpdateQuantity(quantityText(parsed));
    }
  };

  return (
    <article className="shop-cart-product">
      {/* PRODUCT IMAGE */}
      <div className="shop-cart-product-media">
        {item.image_url && !imageFailed ? (
          <img
            src={item.image_url}
            alt={item.product_name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        ) : (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              width: '100%',
              height: '100%',
              color: 'var(--text-tertiary)',
            }}
          >
            <PackageOpen size={32} aria-hidden="true" />
          </div>
        )}
      </div>

      {/* PRODUCT INFORMATION */}
      <div className="shop-cart-product-content">
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2
              style={{
                margin: '0 0 5px',
                fontSize: 'clamp(17px, 1.7vw, 20px)',
                lineHeight: 1.4,
                fontWeight: 800,
                overflowWrap: 'anywhere',
              }}
            >
              {item.product_name}
            </h2>

            {item.variant_name.trim() &&
              item.variant_name.trim().toLowerCase() !== 'default' && (
                <p
                  style={{
                    margin: '0 0 7px',
                    color: palette.muted,
                    fontSize: 13,
                  }}
                >
                  {item.variant_name}
                </p>
              )}
            {item.optionLabels?.length ? (
              <p className="menu-option-summary">
                {item.optionLabels.join(', ')}
              </p>
            ) : null}

            <div
              style={{
                color: palette.price,
                fontSize: 21,
                fontWeight: 800,
              }}
            >
              ฿{moneyText(item.unit_price)}{' '}
              <span
                style={{
                  color: palette.muted,
                  fontSize: 12,
                  fontWeight: 400,
                }}
              >
                / {item.unit}
              </span>
            </div>
          </div>
        </div>

        {/* QUANTITY AND PRICE */}
        <div className="shop-cart-line-actions">
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            aria-label={`${language === 'th' ? 'ลบสินค้า' : 'Remove item'} ${item.product_name}`}
            className="shop-cart-remove-button"
          >
            <Trash2 size={16} aria-hidden="true" />
            {language === 'th' ? 'ลบสินค้า' : 'Remove'}
          </button>
          <div
            className="shop-cart-quantity-control"
            style={{
              display: 'inline-flex',
              minHeight: 42,
              border: `1px solid ${palette.border}`,
              borderRadius: 8,
              overflow: 'hidden',
            }}
          >
            <button
              type="button"
              disabled={busy || amount === null || amount <= step}
              onClick={() => changeBy(-1n)}
              aria-label={`${ui.decrease}: ${item.product_name}`}
              className="shop-cart-quantity-button"
              style={{
                alignItems: 'center',
                display: 'inline-flex',
                justifyContent: 'center',
                width: 39,
                border: 0,
                background: 'var(--secondary)',
                color: palette.navy,
                cursor:
                  busy || amount === null || amount <= step
                    ? 'not-allowed'
                    : 'pointer',
              }}
            >
              <Minus size={17} aria-hidden="true" />
            </button>

            <label
              style={{
                display: 'flex',
                width: 50,
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  width: 1,
                  height: 1,
                  overflow: 'hidden',
                  clipPath: 'inset(50%)',
                }}
              >
                {t('pos.quantity')} {item.product_name}
              </span>

              <input
                type="text"
                inputMode={isCount ? 'numeric' : 'decimal'}
                disabled={busy}
                value={editing ? quantityInput : displayQuantity(item.quantity)}
                onFocus={() => {
                  setEditing(true);
                  setQuantityInput(displayQuantity(item.quantity));
                }}
                onChange={(event) => handleQuantityChange(event.target.value)}
                onBlur={() => {
                  setEditing(false);
                  setQuantityInput(displayQuantity(item.quantity));
                }}
                style={{
                  boxSizing: 'border-box',
                  width: '100%',
                  height: 42,
                  border: 0,
                  borderLeft: `1px solid ${palette.border}`,
                  borderRight: `1px solid ${palette.border}`,
                  borderRadius: 0,
                  padding: '0 2px',
                  background: 'var(--surface)',
                  color: palette.navy,
                  fontFamily: 'inherit',
                  fontSize: 14,
                  textAlign: 'center',
                  fontWeight: 700,
                }}
              />
            </label>

            <button
              type="button"
              disabled={
                busy || amount === null || amount + step > MAX_LINE_QUANTITY
              }
              onClick={() => changeBy(1n)}
              aria-label={`${ui.increase}: ${item.product_name}`}
              className="shop-cart-quantity-button"
              style={{
                alignItems: 'center',
                display: 'inline-flex',
                justifyContent: 'center',
                width: 39,
                border: 0,
                background: 'var(--secondary)',
                color: palette.navy,
                cursor:
                  busy || amount === null || amount + step > MAX_LINE_QUANTITY
                    ? 'not-allowed'
                    : 'pointer',
              }}
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: 2,
              minWidth: 85,
            }}
          >
            <span
              style={{
                color: palette.muted,
                fontSize: 12,
              }}
            >
              {ui.lineTotal}
            </span>

            <strong
              style={{
                fontSize: 21,
                lineHeight: 1.2,
                color: palette.price,
                whiteSpace: 'nowrap',
              }}
            >
              ฿{moneyText(centsText(lineTotal ?? 0n))}
            </strong>
          </div>
        </div>
      </div>
    </article>
  );
}
