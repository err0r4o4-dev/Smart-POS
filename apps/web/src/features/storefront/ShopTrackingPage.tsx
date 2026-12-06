import { useLanguage } from '../../app/language';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Card, Loading } from '../../components/ui/primitives';
import {
  StorefrontError,
  storefrontRequest,
  type CustomerReview,
  type OnlineOrder,
} from '../../lib/storefront-api';
import { ShopError } from './StorefrontPage';
import { OrderDetails } from './OrderDetails';
import { ShopOrderSteps } from './ShopOrderSteps';
import { CustomerOrderCard } from './CustomerOrderCard';
import { myOrdersPath, readSavedOrder } from './shop-saved-orders';
import { moneyText } from '../../lib/pos-api';
import { ReviewStars } from './ReviewStars';
import { ReviewRatingInput } from './ReviewRatingInput';
import './shop-reviews.css';
import './payment-waiting.css';
import { ArrowLeft, FlaskConical, PencilLine, Send } from 'lucide-react';

import {
  countdownText,
  paymentSecondsLeft,
  readPaymentReturn,
  requestShopPayment,
  returnKey,
  savePaymentReturn,
  shopPaymentMode,
  type PaymentMode,
  type PaymentStatus,
} from './shop-payment';
import type { ShopSettings } from '../../lib/storefront-api';

/**
 * Public storefront payment mode. Tracking reuses settings the storefront
 * already loaded; a payment action on a directly opened tracking link loads
 * them first. Unknown means test: the badge stays and only test checkout URLs
 * are accepted, so a live URL is never trusted without live settings.
 */
function useShopPaymentMode(slug: string) {
  const client = useQueryClient();
  const key = ['storefront', slug, 'settings'];
  const known = (settings?: ShopSettings): PaymentMode => {
    const mode = shopPaymentMode(settings);
    return mode === 'off' ? 'test' : mode;
  };
  return {
    mode: known(client.getQueryData<ShopSettings>(key)),
    resolve: async (): Promise<PaymentMode> => {
      const cached = client.getQueryData<ShopSettings>(key);
      if (cached) return known(cached);
      try {
        return known(
          await client.fetchQuery({
            queryKey: key,
            queryFn: ({ signal }) =>
              storefrontRequest<ShopSettings>(`/${slug}`, { signal }),
            retry: false,
          }),
        );
      } catch {
        return 'test';
      }
    },
  };
}

/** Live countdown to pay_by while the QR can still be paid. */
function PaymentCountdown({ payBy }: { payBy?: string }) {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!payBy) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [payBy]);
  const seconds = paymentSecondsLeft(payBy, now);
  if (seconds === null || seconds <= 0) return null;
  return (
    <p className="customer-payment-countdown" aria-live="off">
      {t('storefront.customer.paymentCountdown', {
        time: countdownText(seconds),
      })}
    </p>
  );
}

function PaymentCheckingHelp() {
  const { t } = useLanguage();
  return (
    <p className="customer-payment-note">
      {t('storefront.customer.paymentMoneyTakenHelp')}
    </p>
  );
}

const reviewCommentLimit = 1000;

function OrderReview({
  slug,
  orderId,
  token,
  saved,
}: {
  slug: string;
  orderId: string;
  token: string;
  saved?: CustomerReview;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const commentLength = Array.from(comment).length;
  const writtenComment = comment.trim();
  const submission = useMutation({
    mutationFn: ({ score, text }: { score: number; text: string }) =>
      storefrontRequest<CustomerReview>(`/${encodeURIComponent(slug)}/review`, {
        body: {
          order_id: orderId,
          access_token: token,
          rating: score,
          ...(text ? { comment: text } : {}),
        },
      }),
    onSuccess: (review) => {
      client.setQueryData<OnlineOrder>(
        ['storefront-tracking', slug, orderId, token],
        (order) => (order ? { ...order, review } : order),
      );
      void client.invalidateQueries({ queryKey: ['storefront-directory'] });
      void client.invalidateQueries({
        queryKey: ['storefront', slug, 'settings'],
        exact: true,
      });
    },
  });
  const current = submission.data ?? saved;
  const canSubmit =
    rating > 0 && commentLength <= reviewCommentLimit && !submission.isPending;
  return (
    <section
      className="shop-review-panel"
      aria-labelledby="shop-review-heading"
    >
      <header className="shop-review-heading">
        <PencilLine size={22} aria-hidden="true" />
        <div>
          <h2 id="shop-review-heading">{t('storefront.writeOrderReview')}</h2>
          <p>
            {t(current ? 'storefront.ratingThanks' : 'storefront.ratingIntro')}
          </p>
        </div>
      </header>
      {current ? (
        <div className="shop-review-saved" role="status">
          <ReviewStars rating={current.rating} />
          <p>
            {t('storefront.savedRating', { rating: String(current.rating) })}
          </p>
          {current.comment && (
            <p className="shop-review-comment">{current.comment}</p>
          )}
        </div>
      ) : (
        <form
          className="shop-written-review-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit)
              submission.mutate({ score: rating, text: writtenComment });
          }}
        >
          <ReviewRatingInput
            name="order-rating"
            rating={rating}
            onChange={setRating}
            disabled={submission.isPending}
          />
          <div className="shop-review-field">
            <label htmlFor="order-review-comment">
              {t('storefront.reviewCommentLabel')}
            </label>
            <textarea
              id="order-review-comment"
              aria-describedby="order-review-privacy order-review-comment-count"
              aria-invalid={commentLength > reviewCommentLimit || undefined}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              disabled={submission.isPending}
              rows={4}
              maxLength={reviewCommentLimit * 2}
            />
            <p id="order-review-privacy">{t('storefront.reviewPrivacy')}</p>
            <p id="order-review-comment-count">
              {t('storefront.reviewCommentCount', {
                count: commentLength,
                max: reviewCommentLimit,
              })}
            </p>
          </div>
          <Button type="submit" disabled={!canSubmit}>
            <Send size={16} aria-hidden="true" />
            {t(
              submission.isPending
                ? 'storefront.savingReview'
                : writtenComment
                  ? 'storefront.submitReview'
                  : 'storefront.submitRating',
            )}
          </Button>
        </form>
      )}
      {submission.isError && (
        <p className="shop-review-error" role="alert">
          {t('storefront.reviewSaveError')}
        </p>
      )}
    </section>
  );
}
/**
 * Whether a returned payment is still settling. Right after checkout returns,
 * OPEN may only mean the provider confirmation has not arrived yet, so the
 * wait continues until the API reports PAID, EXPIRED or a released hold.
 */
function isPaymentChecking(attempt: PaymentStatus | undefined) {
  return Boolean(
    attempt &&
    !attempt.stock_hold_released &&
    (attempt.state === 'PROCESSING' ||
      attempt.state === 'CHECKING' ||
      attempt.state === 'OPEN'),
  );
}

const paymentReturnHelpAfterMs = 60000;

/** The single screen shown from checkout return until the order is shown. */
function PaymentWaiting({ longWait = false }: { longWait?: boolean }) {
  const { t } = useLanguage();
  return (
    <div className="shop-cart-page">
      <Card className="shop-checkout payment-waiting-card">
        <h1>{t('storefront.customer.paymentTitle')}</h1>
        <div className="payment-waiting" role="status">
          <span className="payment-waiting-ring" aria-hidden="true" />
          <p className="payment-waiting-label">
            {t('storefront.customer.checkingPayment')}
          </p>
          <p className="payment-waiting-hint">
            {t('storefront.customer.checkingPaymentHint')}
          </p>
        </div>
        {longWait && <PaymentCheckingHelp />}
      </Card>
    </div>
  );
}

/** True once `ms` has passed since mount. */
function useElapsed(ms: number) {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setElapsed(true), ms);
    return () => window.clearTimeout(timer);
  }, [ms]);
  return elapsed;
}

const paymentReturnRetry = {
  retry: (_failureCount: number, error: Error) =>
    error instanceof StorefrontError
      ? error.status === 429 || error.status >= 500
      : error instanceof TypeError,
  retryDelay: (failureCount: number, error: Error) =>
    Math.max(
      Math.min(3000 * 2 ** failureCount, 30000),
      error instanceof StorefrontError
        ? (error.retryAfterSeconds ?? 0) * 1000
        : 0,
    ),
};

export function ShopTrackingPage() {
  const { slug = '', orderId = '' } = useParams();
  const { hash, search, pathname, state } = useLocation();
  const paymentVerified =
    (state as { paymentVerified?: unknown } | null)?.paymentVerified === true;
  const navigate = useNavigate();
  const token = new URLSearchParams(hash.slice(1)).get('access') ?? '';
  const params = new URLSearchParams(search);
  const savedLink =
    !hash && params.getAll('saved').length === 1 && params.get('saved') === '1';
  const paymentReturn =
    !hash &&
    params.getAll('payment_return').length === 1 &&
    params.get('payment_return') === '1';
  const saved =
    !savedLink && paymentReturn ? readPaymentReturn(slug, orderId) : null;
  const savedOrder =
    savedLink || (paymentReturn && !saved)
      ? readSavedOrder(slug, orderId)
      : undefined;
  const fromSavedOrders = savedLink || Boolean(savedOrder);
  const returnToken = saved?.token;
  const verify = saved?.verifyBeforeTracking ?? false;
  const tableReturn = saved?.tableReturn;
  const longWait = useElapsed(paymentReturnHelpAfterMs);
  const payment = useQuery({
    queryKey: ['storefront-payment-return', slug, orderId, returnToken],
    queryFn: async ({ signal }) => {
      const accessToken = returnToken ?? '';
      try {
        return await requestShopPayment(
          slug,
          orderId,
          accessToken,
          'recover',
          signal,
        );
      } catch (error) {
        if (
          !(error instanceof StorefrontError) ||
          error.status !== 409 ||
          error.code !== 'CONFLICT'
        ) {
          throw error;
        }
        // Session recovery and the recorded payment status can disagree.
        return requestShopPayment(slug, orderId, accessToken, 'status', signal);
      }
    },
    enabled: Boolean(returnToken && verify),
    ...paymentReturnRetry,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Kept stable once recovery answers so a later OPEN grace expiry cannot
  // swap the newer status result back to the older recovery result.
  const checkStatus = isPaymentChecking(payment.data?.attempt);
  const status = useQuery({
    queryKey: ['storefront-payment-return-status', slug, orderId, returnToken],
    queryFn: ({ signal }) =>
      requestShopPayment(slug, orderId, returnToken ?? '', 'status', signal),
    enabled: Boolean(returnToken && verify && checkStatus),
    refetchInterval: (query) =>
      !query.state.error && isPaymentChecking(query.state.data?.attempt)
        ? 3000
        : false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    ...paymentReturnRetry,
    gcTime: 0,
  });
  const current = checkStatus ? status : payment;
  const attempt = (checkStatus ? (status.data ?? payment.data) : payment.data)
    ?.attempt;
  const paid = attempt?.state === 'PAID';

  useEffect(() => {
    if (!returnToken || (verify && !paid)) return;
    try {
      sessionStorage.removeItem(returnKey(slug, orderId));
    } catch {
      // Tracking can still open with the recovered token.
    }
    // A table guest returns to the table's own order list.
    if (tableReturn) {
      void navigate(tableReturn, { replace: true });
      return;
    }
    const remaining = new URLSearchParams(search);
    remaining.delete('payment_return');
    void navigate(
      {
        pathname,
        search: remaining.toString(),
        hash: '#access=' + returnToken,
      },
      // Tracking keeps the payment loader until the order itself has loaded.
      { replace: true, state: { paymentVerified: true } },
    );
  }, [
    returnToken,
    verify,
    paid,
    tableReturn,
    slug,
    orderId,
    search,
    pathname,
    navigate,
  ]);

  const { t } = useLanguage();
  if (returnToken && verify) {
    // Transient failures retry inside the queries, so only a final error
    // (for example an invalid link) ends the wait.
    const waiting = !current.error && isPaymentChecking(attempt);
    if (current.isPending || paid || waiting)
      return <PaymentWaiting longWait={waiting && longWait} />;
    const closed =
      !current.error &&
      (attempt?.state === 'EXPIRED' || attempt?.stock_hold_released);
    return (
      <div className="shop-cart-page">
        <Card className="shop-checkout">
          <h1>{t('storefront.customer.paymentTitle')}</h1>
          {current.error ? (
            <ShopError error={current.error} />
          ) : (
            attempt && (
              <p role="status">
                {t(`storefront.paymentStates.${attempt.state}`)}
              </p>
            )
          )}
          {closed && (
            <div className="shop-actions">
              <Link className="shop-secondary-action" to={`/shop/${slug}`}>
                {t('storefront.backToStorefront')}
              </Link>
            </div>
          )}
        </Card>
      </div>
    );
  }
  return (
    <TrackingContents
      paymentVerified={paymentVerified}
      key={JSON.stringify([
        slug,
        orderId,
        token,
        fromSavedOrders,
        savedOrder?.token,
      ])}
      slug={slug}
      orderId={orderId}
      token={savedOrder?.token ?? token}
      fromSavedOrders={fromSavedOrders}
      resumePayment={Boolean(savedOrder?.onlinePayment)}
    />
  );
}

function SavedOrderPayment({
  slug,
  orderId,
  token,
  refreshOrder,
}: {
  slug: string;
  orderId: string;
  token: string;
  refreshOrder: () => void;
}) {
  const { t, language } = useLanguage();
  const payment = useQuery({
    queryKey: ['storefront-saved-payment', slug, orderId, token],
    queryFn: async ({ signal }) => {
      let status;
      try {
        status = await requestShopPayment(
          slug,
          orderId,
          token,
          'status',
          signal,
        );
      } catch (error) {
        if (error instanceof StorefrontError && error.status === 404) {
          // Tracking already verified the order; there is no payment attempt yet.
          return null;
        }
        throw error;
      }
      const { state, stock_hold_released } = status.attempt;
      if (
        stock_hold_released ||
        (state !== 'OPEN' && state !== 'PROCESSING' && state !== 'CHECKING')
      )
        return status;
      return requestShopPayment(slug, orderId, token, 'recover', signal);
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  const start = useMutation({
    mutationFn: () => requestShopPayment(slug, orderId, token, 'checkout'),
    onSuccess: () => void payment.refetch(),
  });
  const latest =
    start.data?.attempt.state === 'PAID' ? start.data : payment.data;
  const paid = latest?.attempt.state === 'PAID';
  const busy = payment.isPending || payment.isFetching || start.isPending;
  const canStart =
    !busy &&
    !payment.isError &&
    (payment.data === null || latest?.attempt.state === 'REQUESTED') &&
    !latest?.attempt.stock_hold_released;
  const canResume =
    !busy && !payment.isError && latest?.attempt.state === 'OPEN' && latest.url;
  const closed =
    latest?.attempt.state === 'EXPIRED' || latest?.attempt.stock_hold_released;
  const [returnError, setReturnError] = useState(false);

  return (
    <Card className="shop-payment-panel">
      <h2>{t('storefront.customer.paymentTitle')}</h2>
      {busy ? (
        <Loading>{t('storefront.customer.checkingPayment')}</Loading>
      ) : (
        <>
          {payment.error && <ShopError error={payment.error} />}
          {start.error && <ShopError error={start.error} />}
          {latest && (
            <p role="status">
              {t(`storefront.paymentStates.${latest.attempt.state}`)}
            </p>
          )}
          {latest === null && (
            <p role="status">{t('storefront.paymentStates.OPEN')}</p>
          )}
        </>
      )}
      <div className="shop-actions">
        {canResume && (
          <a
            className="button"
            href={latest.url}
            rel="noreferrer"
            onClick={(event) => {
              try {
                savePaymentReturn(slug, orderId, token, true);
                setReturnError(false);
              } catch {
                event.preventDefault();
                setReturnError(true);
              }
            }}
          >
            {language === 'th' ? 'ชำระต่อ' : 'Continue payment'}
          </a>
        )}
        {canStart && (
          <Button onClick={() => start.mutate()}>
            {language === 'th' ? 'เปิดหน้าชำระเงิน' : 'Open payment'}
          </Button>
        )}
        {closed && (
          <Link className="shop-secondary-action" to={`/shop/${slug}`}>
            {t('storefront.backToStorefront')}
          </Link>
        )}
        {!closed && (
          <Button
            className="button-secondary"
            disabled={busy}
            onClick={() => {
              if (paid) refreshOrder();
              else void payment.refetch();
            }}
          >
            {language === 'th' ? 'ตรวจสอบสถานะอีกครั้ง' : 'Check status again'}
          </Button>
        )}
      </div>
      {returnError && (
        <p role="alert">{t('storefront.theBrowserCouldNotSaveTheTracking')}</p>
      )}
    </Card>
  );
}

function StoreQueue({
  slug,
  orderId,
  token,
}: {
  slug: string;
  orderId: string;
  token: string;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const queue = useQuery({
    queryKey: ['storefront-store-queue', slug, orderId, token],
    queryFn: async ({ signal }) => {
      const result = await storefrontRequest<OnlineOrder>(`/${slug}/track`, {
        body: {
          order_id: orderId,
          access_token: token,
          include_store_queue: true,
        },
        signal,
      });
      if (!result.store_queue) throw new Error('Store queue unavailable');
      return result.store_queue;
    },
    enabled: open,
    refetchInterval: open ? 30000 : false,
    gcTime: 0,
    retry: false,
  });
  const labels = {
    PENDING: t('storefront.queueWaiting'),
    PREPARING: t('storefront.queuePreparing'),
    READY: t('storefront.queueReady'),
  };
  return (
    <div>
      <div className="shop-actions">
        <Button
          type="button"
          aria-controls="tracked-store-queue"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t('storefront.viewStoreQueue')}
        </Button>
      </div>
      <div id="tracked-store-queue" hidden={!open}>
        {open && (
          <>
            {queue.isPending && (
              <p role="status">{t('storefront.storeQueueLoading')}</p>
            )}
            {queue.isError && (
              <>
                <p role="alert">{t('storefront.storeQueueError')}</p>
                <Button type="button" onClick={() => void queue.refetch()}>
                  {t('storefront.storeQueueRetry')}
                </Button>
              </>
            )}
            {queue.isSuccess &&
              (queue.data.length === 0 ? (
                <p>{t('storefront.storeQueueEmpty')}</p>
              ) : (
                <ul
                  className="shop-order-lines"
                  aria-label={t('storefront.viewStoreQueue')}
                >
                  {queue.data.map((item) => (
                    <li key={item.queue_number}>
                      <strong>{item.queue_number}</strong>
                      <span>{labels[item.status]}</span>
                    </li>
                  ))}
                </ul>
              ))}
          </>
        )}
      </div>
    </div>
  );
}

function TrackingContents({
  slug,
  orderId,
  token,
  fromSavedOrders,
  resumePayment,
  paymentVerified = false,
}: {
  slug: string;
  orderId: string;
  token: string;
  fromSavedOrders: boolean;
  resumePayment: boolean;
  paymentVerified?: boolean;
}) {
  const { t, language } = useLanguage();
  const valid = /^[a-f0-9]{64}$/.test(token);
  const [payment, setPayment] = useState<PaymentStatus | null>(null);
  const [url, setUrl] = useState('');
  const [returnError, setReturnError] = useState(false);
  const order = useQuery({
    queryKey: ['storefront-tracking', slug, orderId, token],
    queryFn: ({ signal }) =>
      storefrontRequest<OnlineOrder>(`/${slug}/track`, {
        body: {
          order_id: orderId,
          access_token: token,
        },
        signal,
      }),
    enabled: valid,
    retry: false,
    refetchInterval: (query) =>
      query.state.data &&
      ['PENDING', 'PREPARING', 'READY'].includes(query.state.data.status)
        ? 15000
        : false,
    gcTime: 0,
  });
  const revision = order.data?.revision;
  const status = order.data?.status;
  const paymentStatus = order.data?.payment_status;
  const refetch = order.refetch;
  const canWatch = valid && !order.isError;
  useEffect(() => {
    if (
      !canWatch ||
      revision === undefined ||
      !paymentStatus ||
      (status !== 'PENDING' && status !== 'PREPARING' && status !== 'READY')
    )
      return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function watch() {
      let delay = 500;
      try {
        const update = await storefrontRequest<{ changed: boolean }>(
          `/${encodeURIComponent(slug)}/track/watch`,
          {
            body: {
              order_id: orderId,
              access_token: token,
              revision,
              status,
              payment_status: paymentStatus,
            },
            signal: controller.signal,
          },
        );
        if (!controller.signal.aborted && update.changed) await refetch();
      } catch (error) {
        if (error instanceof StorefrontError && error.status === 404) {
          if (!controller.signal.aborted) await refetch();
          return;
        }
        delay =
          error instanceof StorefrontError && error.status === 429
            ? Math.max(30, error.retryAfterSeconds ?? 0) * 1000
            : 30000;
      }
      if (!controller.signal.aborted)
        timer = window.setTimeout(() => void watch(), delay);
    }
    void watch();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    canWatch,
    orderId,
    paymentStatus,
    refetch,
    revision,
    slug,
    status,
    token,
  ]);
  const shopMode = useShopPaymentMode(slug);
  const paymentMode = shopMode.mode;
  const paymentAction = useMutation({
    mutationFn: async (action: 'checkout' | 'recover' | 'status') =>
      requestShopPayment(
        slug,
        orderId,
        token,
        action,
        undefined,
        action === 'status' ? paymentMode : await shopMode.resolve(),
      ),
    onMutate: () => {
      setUrl('');
    },
    onSuccess: (result) => {
      setPayment(result.attempt);
      setUrl(result.url);
      if (result.attempt.state === 'PAID') void order.refetch();
    },
  });
  const unpaidPending =
    order.data?.status === 'PENDING' &&
    order.data.payment_status === 'UNPAID' &&
    order.data.payment_method !== 'CASH';
  // Right after a verified payment the same loader continues until the
  // order can be shown, so the customer never sees an empty tracking shell.
  if (paymentVerified && valid && order.isPending) return <PaymentWaiting />;
  return (
    <div className="shop-tracking-page customer-tracking-page">
      <div className="shop-page-heading">
        <h1>
          {fromSavedOrders
            ? language === 'th'
              ? 'รายละเอียดคำสั่งซื้อ'
              : 'Order details'
            : t('storefront.customer.trackingTitle')}
        </h1>

        <Link
          className="shop-secondary-action"
          to={fromSavedOrders ? myOrdersPath : `/shop/${slug}`}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {fromSavedOrders
            ? t('storefront.customer.myOrders')
            : t('storefront.backToStorefront')}
        </Link>
      </div>

      <ShopOrderSteps active={3} />

      {!fromSavedOrders && (
        <p className="notice shop-tracking-privacy">
          {language === 'th'
            ? 'เก็บลิงก์นี้เป็นส่วนตัว ผู้ที่มีลิงก์สามารถดูออเดอร์ได้'
            : 'Keep this link private. Anyone with it can view the order.'}
        </p>
      )}

      {!valid ? (
        <ShopError
          error={
            new Error(t('storefront.incompleteTrackingLinkUseTheLinkReceived'))
          }
        />
      ) : (
        <>
          {order.isPending && (
            <Loading>{t('storefront.checkingOrderStatus')}</Loading>
          )}

          {order.error && (
            <ShopError error={order.error} retry={() => void order.refetch()} />
          )}

          {order.data && (!fromSavedOrders || !order.error) && (
            <>
              {unpaidPending && resumePayment && !order.error && (
                <SavedOrderPayment
                  slug={slug}
                  orderId={orderId}
                  token={token}
                  refreshOrder={() => void order.refetch()}
                />
              )}
              {unpaidPending && !fromSavedOrders && (
                <section
                  className="shop-payment-panel customer-payment-row"
                  aria-labelledby="customer-payment-title"
                >
                  <div className="customer-payment-card">
                    <div className="customer-payment-heading">
                      <h2 id="customer-payment-title">
                        {t('storefront.customer.paymentTitle')}
                      </h2>
                      {paymentMode === 'test' && (
                        <span className="customer-test-badge">
                          <FlaskConical size={14} aria-hidden="true" />
                          {t('storefront.customer.paymentTestMode')}
                        </span>
                      )}
                    </div>
                    {paymentMode === 'test' && (
                      <p className="customer-payment-note">
                        {t('storefront.customer.paymentTestModeNote')}
                      </p>
                    )}
                    <div className="shop-actions">
                      <Button
                        disabled={
                          paymentAction.isPending ||
                          payment?.state === 'PAID' ||
                          payment?.state === 'CHECKING' ||
                          payment?.stock_hold_released
                        }
                        onClick={() => paymentAction.mutate('checkout')}
                      >
                        {language === 'th' ? 'เริ่มชำระเงิน' : 'Start payment'}
                      </Button>
                      <Button
                        className="button-secondary"
                        disabled={
                          paymentAction.isPending ||
                          payment?.state === 'PAID' ||
                          payment?.state === 'CHECKING' ||
                          payment?.stock_hold_released
                        }
                        onClick={() => paymentAction.mutate('recover')}
                      >
                        {language === 'th'
                          ? 'กู้คืนหน้าชำระเงิน'
                          : 'Recover checkout'}
                      </Button>
                      <Button
                        className="button-secondary"
                        disabled={paymentAction.isPending}
                        onClick={() => paymentAction.mutate('status')}
                      >
                        {language === 'th'
                          ? 'ตรวจสอบสถานะชำระเงิน'
                          : 'Check payment status'}
                      </Button>
                    </div>
                    {paymentAction.error && (
                      <ShopError error={paymentAction.error} />
                    )}
                    {payment && (
                      <p role="status">
                        {payment.state === 'PAID'
                          ? t('storefront.paymentStates.PAID')
                          : t('storefront.paymentStatusLabel', {
                              status: t(
                                `storefront.paymentStates.${payment.state}`,
                              ),
                            })}
                        {payment.stock_hold_released &&
                          (language === 'th'
                            ? ' · การกันสินค้าถูกปล่อยแล้ว กรุณาติดต่อร้าน'
                            : ' · Stock hold released. Contact the store.')}
                      </p>
                    )}
                    {payment?.state === 'OPEN' && url && (
                      <PaymentCountdown payBy={payment.pay_by} />
                    )}
                    {payment?.state === 'CHECKING' && <PaymentCheckingHelp />}
                    {url && (
                      <a
                        className="button"
                        href={url}
                        rel="noreferrer"
                        onClick={(event) => {
                          try {
                            savePaymentReturn(slug, orderId, token, true);
                            setReturnError(false);
                          } catch {
                            event.preventDefault();
                            setReturnError(true);
                          }
                        }}
                      >
                        {language === 'th' ? 'ไปหน้าชำระเงิน' : 'Go to payment'}
                      </a>
                    )}
                    {returnError && (
                      <p role="alert">
                        {language === 'th'
                          ? 'ไม่สามารถบันทึกลิงก์ติดตามในเบราว์เซอร์ กรุณาเปิดใช้งานที่เก็บข้อมูลแล้วลองใหม่'
                          : 'Unable to save the tracking link in this browser. Enable storage and try again.'}
                      </p>
                    )}
                  </div>
                  <aside
                    className="customer-payment-summary"
                    aria-labelledby="customer-payment-summary-title"
                  >
                    <h3 id="customer-payment-summary-title">
                      {t('storefront.customer.paymentSummary')}
                    </h3>
                    <ul>
                      {order.data.items.map((line) => (
                        <li key={line.line_key ?? line.variant_id}>
                          <span>
                            {line.product_name} × {Number(line.quantity)}
                            {line.selected_options?.length ? (
                              <small className="menu-option-summary">
                                {line.selected_options
                                  .map((option) => option.option_label)
                                  .join(', ')}
                              </small>
                            ) : null}
                          </span>
                          <span>฿{moneyText(line.line_total)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="customer-payment-amount">
                      <span>{t('storefront.customer.paymentAmount')}</span>
                      <strong>฿{moneyText(order.data.estimated_total)}</strong>
                    </p>
                  </aside>
                </section>
              )}
              <CustomerOrderCard order={order.data} />
              {fromSavedOrders &&
                ['EXPIRED', 'CANCELLED', 'REJECTED'].includes(
                  order.data.status,
                ) && (
                  <Link className="shop-secondary-action" to={`/shop/${slug}`}>
                    {t('storefront.backToStorefront')}
                  </Link>
                )}
              <Card className="shop-tracking-card">
                <OrderDetails order={order.data} variant="customer" />
                {order.data.payment_status === 'PAID_AT_STORE' && (
                  <StoreQueue
                    key={orderId}
                    slug={slug}
                    orderId={orderId}
                    token={token}
                  />
                )}
                {order.data.status === 'COMPLETED' &&
                  order.data.review_eligible === true && (
                    <OrderReview
                      slug={slug}
                      orderId={orderId}
                      token={token}
                      saved={order.data.review}
                    />
                  )}
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
