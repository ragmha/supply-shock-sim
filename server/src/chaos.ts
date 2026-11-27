import type { RequestHandler } from 'express';

export type ChaosMode = 'off' | 'latency' | 'errors';

export interface ChaosState {
  mode: ChaosMode;
  latencyMs: number;
  errorRate: number;
  since: string | null;
}

const state: ChaosState = { mode: 'off', latencyMs: 0, errorRate: 0, since: null };

export function getChaos(): ChaosState {
  return { ...state };
}

export function setChaos(next: Partial<ChaosState>): ChaosState {
  const mode = next.mode ?? state.mode;
  if (!['off', 'latency', 'errors'].includes(mode)) throw new Error(`Invalid chaos mode ${mode}`);
  state.mode = mode;
  state.latencyMs = mode === 'latency' ? Math.min(Math.max(next.latencyMs ?? 3000, 0), 15000) : 0;
  state.errorRate = mode === 'errors' ? Math.min(Math.max(next.errorRate ?? 0.5, 0), 1) : 0;
  state.since = mode === 'off' ? null : new Date().toISOString();
  console.warn(`[chaos] mode=${state.mode} latencyMs=${state.latencyMs} errorRate=${state.errorRate}`);
  return getChaos();
}

// Applied only to the simulation API so the UI and chaos controls stay reachable during a demo incident.
export const chaosMiddleware: RequestHandler = async (_req, res, next) => {
  if (state.mode === 'latency') {
    await new Promise((r) => setTimeout(r, state.latencyMs));
  }
  if (state.mode === 'errors' && Math.random() < state.errorRate) {
    console.error('[chaos] injected failure: supplier pricing service unavailable');
    res.status(503).json({ error: 'Supplier pricing service unavailable (injected fault)' });
    return;
  }
  next();
};
