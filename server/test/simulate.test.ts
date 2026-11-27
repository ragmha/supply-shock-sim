import { describe, expect, it } from 'vitest';
import { createDb } from '../src/db';
import { simulate } from '../src/simulate';

const db = createDb();
const data = () => ({ suppliers: db.suppliers(), products: db.products(), orders: db.orders() });

describe('simulate', () => {
  it('recommends waiting when there is no delay', () => {
    const result = simulate({ supplierId: 'SUP-CEDAR', delayDays: 0, demandSurgePct: 0 }, data());
    const wait = result.strategies.find((s) => s.id === 'wait')!;
    expect(wait.lateOrders).toBe(0);
    expect(result.strategies.find((s) => s.id === 'smart-mix')!.extraCost).toBe(0);
    expect(result.recommended).toBe('wait');
  });

  it('smart mix is never worse than waiting on late orders', () => {
    const result = simulate({ supplierId: 'SUP-ALPHA', delayDays: 18, demandSurgePct: 20 }, data());
    const wait = result.strategies.find((s) => s.id === 'wait')!;
    const smart = result.strategies.find((s) => s.id === 'smart-mix')!;
    expect(wait.lateOrders).toBeGreaterThan(0);
    expect(smart.lateOrders).toBeLessThanOrEqual(wait.lateOrders);
    expect(result.strategies.map((s) => s.id)).toContain(result.recommended);
  });

  it('respects alternate supplier capacity when substituting', () => {
    const result = simulate({ supplierId: 'SUP-CEDAR', delayDays: 20, demandSurgePct: 100 }, data());
    const sub = result.strategies.find((s) => s.id === 'substitute')!;
    const used = sub.orders.filter((o) => o.action === 'substitute').reduce((n, o) => n + o.qty, 0);
    expect(used).toBeLessThanOrEqual(250); // Bravo capacity 500 * 50% spare
  });

  it('rejects unknown suppliers', () => {
    expect(() => simulate({ supplierId: 'NOPE', delayDays: 5, demandSurgePct: 0 }, data())).toThrow();
  });
});
