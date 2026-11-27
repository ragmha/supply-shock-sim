import type { Order, Product, Supplier } from './db';

export interface Scenario {
  supplierId: string;
  delayDays: number;
  demandSurgePct: number;
}

export type StrategyId = 'wait' | 'expedite' | 'substitute' | 'reprioritize' | 'smart-mix';

export interface OrderOutcome {
  orderId: string;
  customer: string;
  sku: string;
  qty: number;
  dueDay: number;
  priority: Order['priority'];
  affected: boolean;
  action: 'none' | 'wait' | 'expedite' | 'substitute';
  arrivalDay: number;
  late: boolean;
  extraCost: number;
  value: number;
}

export interface StrategyResult {
  id: StrategyId;
  label: string;
  description: string;
  onTimePct: number;
  lateOrders: number;
  highPriorityLate: number;
  revenueAtRisk: number;
  extraCost: number;
  impactScore: number;
  orders: OrderOutcome[];
}

export interface SimulationResult {
  scenario: Scenario;
  affectedOrders: number;
  strategies: StrategyResult[];
  recommended: StrategyId;
}

const EXPEDITE_COST_PER_UNIT = 2.5;
const EXPEDITE_DELAY_RECOVERY = 0.7;
const SUBSTITUTE_QUALIFICATION_DAYS = 2;
const ALT_SPARE_CAPACITY_RATIO = 0.5;
const LATE_PENALTY_RATIO = 0.35;
const HIGH_PRIORITY_LATE_PENALTY = 1500;

const STRATEGY_META: Record<StrategyId, { label: string; description: string }> = {
  wait: { label: 'Wait it out', description: 'Do nothing and absorb the delay.' },
  expedite: { label: 'Expedite freight', description: 'Air-freight every affected order to recover most of the delay.' },
  substitute: { label: 'Switch supplier', description: 'Move affected orders to the alternate supplier while spare capacity lasts.' },
  reprioritize: { label: 'Protect VIP orders', description: 'Expedite only high-priority orders; normal orders wait.' },
  'smart-mix': { label: 'Smart mix', description: 'Per order, pick the cheapest action that still lands on time.' },
};

type Action = OrderOutcome['action'];

export function simulate(
  scenario: Scenario,
  data: { suppliers: Supplier[]; products: Product[]; orders: Order[] },
): SimulationResult {
  const supplierById = new Map(data.suppliers.map((s) => [s.id, s]));
  const productBySku = new Map(data.products.map((p) => [p.sku, p]));
  if (!supplierById.has(scenario.supplierId)) {
    throw new Error(`Unknown supplier ${scenario.supplierId}`);
  }
  const surge = 1 + Math.max(0, scenario.demandSurgePct) / 100;
  const delay = Math.max(0, scenario.delayDays);

  const evaluate = (order: Order, action: Action): OrderOutcome => {
    const product = productBySku.get(order.sku)!;
    const primary = supplierById.get(product.primarySupplier)!;
    const alt = supplierById.get(product.altSupplier)!;
    const qty = Math.round(order.qty * surge);
    const value = qty * product.unitPrice;
    const affected = product.primarySupplier === scenario.supplierId;
    let arrivalDay = primary.leadDays;
    let extraCost = 0;
    if (affected) {
      if (action === 'expedite') {
        arrivalDay = primary.leadDays + Math.ceil(delay * (1 - EXPEDITE_DELAY_RECOVERY));
        extraCost = qty * EXPEDITE_COST_PER_UNIT;
      } else if (action === 'substitute') {
        arrivalDay = alt.leadDays + SUBSTITUTE_QUALIFICATION_DAYS;
        extraCost = qty * product.unitPrice * product.altPremium;
      } else {
        arrivalDay = primary.leadDays + delay;
      }
    }
    return {
      orderId: order.id,
      customer: order.customer,
      sku: order.sku,
      qty,
      dueDay: order.dueDay,
      priority: order.priority,
      affected,
      action: affected ? action : 'none',
      arrivalDay,
      late: arrivalDay > order.dueDay,
      extraCost: Math.round(extraCost),
      value,
    };
  };

  const altCapacity = new Map(data.suppliers.map((s) => [s.id, Math.floor(s.capacity * ALT_SPARE_CAPACITY_RATIO)]));
  const takeAltCapacity = (pool: Map<string, number>, order: Order): boolean => {
    const product = productBySku.get(order.sku)!;
    const qty = Math.round(order.qty * surge);
    const left = pool.get(product.altSupplier) ?? 0;
    if (left < qty) return false;
    pool.set(product.altSupplier, left - qty);
    return true;
  };

  const sortedOrders = [...data.orders].sort((a, b) => a.dueDay - b.dueDay);
  const plans: Record<StrategyId, (o: Order, pool: Map<string, number>) => OrderOutcome> = {
    wait: (o) => evaluate(o, 'wait'),
    expedite: (o) => evaluate(o, 'expedite'),
    substitute: (o, pool) => evaluate(o, takeAltCapacity(pool, o) ? 'substitute' : 'wait'),
    reprioritize: (o) => evaluate(o, o.priority === 'high' ? 'expedite' : 'wait'),
    'smart-mix': (o, pool) => {
      const waited = evaluate(o, 'wait');
      if (!waited.affected || !waited.late) return waited;
      const options = [evaluate(o, 'expedite')];
      const sub = evaluate(o, 'substitute');
      const product = productBySku.get(o.sku)!;
      if ((pool.get(product.altSupplier) ?? 0) >= sub.qty) options.push(sub);
      const onTime = options.filter((x) => !x.late).sort((a, b) => a.extraCost - b.extraCost);
      const choice = onTime[0] ?? (o.priority === 'high' ? options[0] : waited);
      if (choice.action === 'substitute') takeAltCapacity(pool, o);
      return choice;
    },
  };

  const strategies = (Object.keys(plans) as StrategyId[]).map((id) => {
    const pool = new Map(altCapacity);
    const orders = sortedOrders.map((o) => plans[id](o, pool));
    const late = orders.filter((o) => o.late);
    const revenueAtRisk = late.reduce((sum, o) => sum + o.value, 0);
    const extraCost = orders.reduce((sum, o) => sum + o.extraCost, 0);
    const highPriorityLate = late.filter((o) => o.priority === 'high').length;
    return {
      id,
      ...STRATEGY_META[id],
      onTimePct: Math.round(((orders.length - late.length) / orders.length) * 1000) / 10,
      lateOrders: late.length,
      highPriorityLate,
      revenueAtRisk,
      extraCost,
      impactScore: Math.round(extraCost + revenueAtRisk * LATE_PENALTY_RATIO + highPriorityLate * HIGH_PRIORITY_LATE_PENALTY),
      orders,
    };
  });

  const recommended = [...strategies].sort((a, b) => a.impactScore - b.impactScore)[0].id;
  return {
    scenario: { supplierId: scenario.supplierId, delayDays: delay, demandSurgePct: scenario.demandSurgePct },
    affectedOrders: strategies[0].orders.filter((o) => o.affected).length,
    strategies,
    recommended,
  };
}
