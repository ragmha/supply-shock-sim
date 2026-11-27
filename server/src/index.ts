import './telemetry';
import express from 'express';
import path from 'node:path';
import { createDb } from './db';
import { simulate } from './simulate';
import { chaosMiddleware, getChaos, setChaos } from './chaos';

const db = createDb(process.env.SQLITE_PATH ?? ':memory:');
const app = express();
app.use(express.json());

const version = process.env.APP_VERSION ?? 'dev';

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', version, chaos: getChaos() });
});

app.get('/api/catalog', (_req, res) => {
  res.json({ suppliers: db.suppliers(), products: db.products(), orders: db.orders() });
});

app.post('/api/simulate', chaosMiddleware, (req, res) => {
  const { supplierId, delayDays, demandSurgePct } = req.body ?? {};
  if (typeof supplierId !== 'string' || !Number.isFinite(delayDays) || !Number.isFinite(demandSurgePct ?? 0)) {
    res.status(400).json({ error: 'supplierId (string), delayDays (number) and demandSurgePct (number) are required' });
    return;
  }
  try {
    res.json(
      simulate(
        { supplierId, delayDays: Number(delayDays), demandSurgePct: Number(demandSurgePct ?? 0) },
        { suppliers: db.suppliers(), products: db.products(), orders: db.orders() },
      ),
    );
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/chaos', (_req, res) => res.json(getChaos()));

app.post('/api/chaos', (req, res) => {
  const expected = process.env.CHAOS_KEY;
  if (expected && req.header('x-chaos-key') !== expected) {
    res.status(401).json({ error: 'Invalid chaos key' });
    return;
  }
  try {
    res.json(setChaos(req.body ?? {}));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

const webDir = path.join(__dirname, '..', 'public');
app.use(express.static(webDir));
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => console.log(`Supply Shock Simulator ${version} listening on :${port}`));
