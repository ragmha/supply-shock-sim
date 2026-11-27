import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface Supplier { id: string; name: string; region: string; leadDays: number; capacity: number }
interface OrderOutcome {
  orderId: string; customer: string; sku: string; qty: number; dueDay: number;
  priority: 'high' | 'normal'; affected: boolean; action: string; arrivalDay: number;
  late: boolean; extraCost: number; value: number;
}
interface Strategy {
  id: string; label: string; description: string; onTimePct: number; lateOrders: number;
  highPriorityLate: number; revenueAtRisk: number; extraCost: number; impactScore: number;
  orders: OrderOutcome[];
}
interface SimulationResult { affectedOrders: number; strategies: Strategy[]; recommended: string }
interface Chaos { mode: 'off' | 'latency' | 'errors'; latencyMs: number; errorRate: number; since: string | null }

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export default function App() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState('SUP-CEDAR');
  const [delayDays, setDelayDays] = useState(10);
  const [demandSurgePct, setDemandSurgePct] = useState(15);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<{ status: string; version: string; chaos: Chaos } | null>(null);
  const [chaosKey, setChaosKey] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    fetch('/api/catalog').then((r) => r.json()).then((c) => setSuppliers(c.suppliers)).catch(() => setError('Catalog unavailable'));
  }, []);

  const refreshHealth = useCallback(() => {
    fetch('/api/health').then((r) => r.json()).then(setHealth).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    refreshHealth();
    const t = setInterval(refreshHealth, 5000);
    return () => clearInterval(t);
  }, [refreshHealth]);

  const runSimulation = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    const started = performance.now();
    try {
      const r = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ supplierId, delayDays, demandSurgePct }),
      });
      const body = await r.json();
      if (id !== requestId.current) return;
      setLatency(Math.round(performance.now() - started));
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setResult(body);
      setError(null);
    } catch (e) {
      if (id === requestId.current) setError((e as Error).message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [supplierId, delayDays, demandSurgePct]);

  useEffect(() => {
    const t = setTimeout(runSimulation, 200);
    return () => clearTimeout(t);
  }, [runSimulation]);

  const setChaos = async (mode: Chaos['mode']) => {
    const r = await fetch('/api/chaos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(chaosKey ? { 'x-chaos-key': chaosKey } : {}) },
      body: JSON.stringify({ mode, latencyMs: 4000, errorRate: 0.6 }),
    });
    if (!r.ok) setError((await r.json()).error ?? 'Chaos change rejected');
    refreshHealth();
  };

  const active = useMemo(
    () => result?.strategies.find((s) => s.id === (selected ?? result.recommended)) ?? null,
    [result, selected],
  );
  const baseline = result?.strategies.find((s) => s.id === 'wait');
  const disrupted = suppliers.find((s) => s.id === supplierId);
  const chaosMode = health?.chaos.mode ?? 'off';

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-widest text-violet-300">Octocat Supply</p>
          <h1 className="text-3xl font-bold">Supply Shock Simulator</h1>
          <p className="mt-1 text-slate-400">Break a supplier. See who gets hurt. Pick the cheapest way back on time.</p>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-sm">
          <span className={`h-2.5 w-2.5 rounded-full ${!health ? 'bg-slate-500' : chaosMode === 'off' && !error ? 'bg-emerald-400' : 'bg-rose-500 animate-pulse'}`} />
          <span>{health ? `v${health.version}` : 'offline'}</span>
          {latency !== null && <span className="text-slate-400">{latency} ms</span>}
        </div>
      </header>

      <section className="mb-6 grid gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 md:grid-cols-3">
        <label className="block">
          <span className="text-sm text-slate-400">Disrupted supplier</span>
          <select
            className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({s.region})</option>
            ))}
          </select>
          {disrupted && <span className="mt-1 block text-xs text-slate-500">Normal lead time {disrupted.leadDays} days</span>}
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Delay: <strong className="text-slate-100">{delayDays} days</strong></span>
          <input className="mt-4 w-full" type="range" min={0} max={30} value={delayDays} onChange={(e) => setDelayDays(+e.target.value)} />
        </label>
        <label className="block">
          <span className="text-sm text-slate-400">Demand surge: <strong className="text-slate-100">+{demandSurgePct}%</strong></span>
          <input className="mt-4 w-full" type="range" min={0} max={100} step={5} value={demandSurgePct} onChange={(e) => setDemandSurgePct(+e.target.value)} />
        </label>
      </section>

      {error && (
        <div className="mb-6 rounded-xl border border-rose-800 bg-rose-950/60 px-4 py-3 text-rose-200">
          ⚠ {error} — showing last good result.
        </div>
      )}

      {result && baseline && (
        <>
          <div className="mb-4 flex flex-wrap gap-6 text-sm text-slate-400">
            <span><strong className="text-slate-100">{result.affectedOrders}</strong> orders depend on this supplier</span>
            <span><strong className="text-rose-300">{baseline.lateOrders}</strong> late if you do nothing</span>
            <span><strong className="text-rose-300">{money(baseline.revenueAtRisk)}</strong> revenue at risk</span>
            {loading && <span className="text-violet-300">recalculating…</span>}
          </div>

          <section className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {result.strategies.map((s) => {
              const isRec = s.id === result.recommended;
              const isActive = s.id === active?.id;
              return (
                <button
                  key={s.id}
                  onClick={() => setSelected(s.id)}
                  className={`relative rounded-2xl border p-4 text-left transition ${
                    isActive ? 'border-violet-400 bg-violet-950/40' : 'border-slate-800 bg-slate-900 hover:border-slate-600'
                  }`}
                >
                  {isRec && (
                    <span className="absolute -top-2.5 right-3 rounded-full bg-violet-500 px-2 py-0.5 text-xs font-semibold">Recommended</span>
                  )}
                  <h3 className="font-semibold">{s.label}</h3>
                  <p className="mt-1 min-h-10 text-xs text-slate-400">{s.description}</p>
                  <div className="mt-3 text-3xl font-bold">{s.onTimePct}%</div>
                  <div className="text-xs text-slate-400">on time</div>
                  <dl className="mt-3 space-y-1 text-sm">
                    <div className="flex justify-between"><dt className="text-slate-400">Extra cost</dt><dd>{money(s.extraCost)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-400">At risk</dt><dd>{money(s.revenueAtRisk)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-400">VIP late</dt><dd className={s.highPriorityLate ? 'text-rose-300' : ''}>{s.highPriorityLate}</dd></div>
                  </dl>
                </button>
              );
            })}
          </section>

          {active && (
            <section className="mb-8 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
              <h2 className="border-b border-slate-800 px-6 py-4 font-semibold">Order impact — {active.label}</h2>
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-900 text-left text-slate-400">
                    <tr>
                      {['Order', 'Customer', 'SKU', 'Qty', 'Due', 'Arrives', 'Action', 'Extra cost', 'Status'].map((h) => (
                        <th key={h} className="px-4 py-2 font-medium">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {active.orders.filter((o) => o.affected).map((o) => (
                      <tr key={o.orderId} className="border-t border-slate-800">
                        <td className="px-4 py-2 font-mono">{o.orderId}{o.priority === 'high' && <span className="ml-1 text-amber-300">★</span>}</td>
                        <td className="px-4 py-2">{o.customer}</td>
                        <td className="px-4 py-2">{o.sku}</td>
                        <td className="px-4 py-2">{o.qty}</td>
                        <td className="px-4 py-2">day {o.dueDay}</td>
                        <td className="px-4 py-2">day {o.arrivalDay}</td>
                        <td className="px-4 py-2 capitalize">{o.action}</td>
                        <td className="px-4 py-2">{money(o.extraCost)}</td>
                        <td className="px-4 py-2">
                          <span className={`rounded-full px-2 py-0.5 text-xs ${o.late ? 'bg-rose-900 text-rose-200' : 'bg-emerald-900 text-emerald-200'}`}>
                            {o.late ? `${o.arrivalDay - o.dueDay}d late` : 'on time'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <section className="rounded-2xl border border-dashed border-slate-700 p-6">
        <h2 className="font-semibold">Ops chaos panel</h2>
        <p className="mt-1 text-sm text-slate-400">
          Inject a fault into the simulation API, then watch Azure Monitor alert and Azure SRE Agent investigate.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="password"
            placeholder="Chaos key"
            value={chaosKey}
            onChange={(e) => setChaosKey(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
          {(['off', 'latency', 'errors'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setChaos(m)}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${
                chaosMode === m ? (m === 'off' ? 'bg-emerald-600' : 'bg-rose-600') : 'bg-slate-800 hover:bg-slate-700'
              }`}
            >
              {m === 'off' ? 'Healthy' : m === 'latency' ? 'Slow supplier API (4s)' : 'Failing supplier API (60%)'}
            </button>
          ))}
          {health?.chaos.since && <span className="text-xs text-slate-500">since {new Date(health.chaos.since).toLocaleTimeString()}</span>}
        </div>
      </section>

      <footer className="mt-8 text-center text-xs text-slate-600">All suppliers, customers and orders are synthetic demo data.</footer>
    </div>
  );
}
