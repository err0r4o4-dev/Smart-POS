import type { OnlineOrder, OrderStatus } from '../../lib/storefront-api';

const flow: OrderStatus[] = ['PENDING', 'PREPARING', 'READY', 'COMPLETED'];
const endings: OrderStatus[] = ['REJECTED', 'CANCELLED', 'EXPIRED'];

type Step = {
  status: OrderStatus;
  state: 'done' | 'current' | 'pending';
  at?: string;
  /** Store-written reason the customer is told they will see (reject/cancel). */
  note?: string;
};

/** Full PENDING→COMPLETED sequence; an ending status replaces the unreached steps. */
export function timelineSteps(order: OnlineOrder): Step[] {
  const firstAt = (status: OrderStatus) =>
    order.events.find((event) => event.status === status)?.created_at;
  const ended = endings.includes(order.status);
  const reached = ended
    ? Math.max(0, ...order.events.map((event) => flow.indexOf(event.status)))
    : Math.max(0, flow.indexOf(order.status));
  const steps: Step[] = flow
    .slice(0, ended ? reached + 1 : flow.length)
    .map((status, index) => ({
      status,
      state:
        ended || index < reached
          ? 'done'
          : index === reached
            ? order.status === 'COMPLETED'
              ? 'done'
              : 'current'
            : 'pending',
      at: index <= reached ? firstAt(status) : undefined,
    }));
  if (ended) {
    const ending = order.events
      .filter((event) => event.status === order.status)
      .at(-1);
    steps.push({
      status: order.status,
      state: 'current',
      at: ending?.created_at,
      note: ending?.message?.trim() || undefined,
    });
  }
  return steps;
}
