import { DatabaseSync } from 'node:sqlite';

export interface Supplier {
  id: string;
  name: string;
  region: string;
  leadDays: number;
  capacity: number;
}

export interface Product {
  sku: string;
  name: string;
  primarySupplier: string;
  altSupplier: string;
  unitPrice: number;
  altPremium: number;
}

export interface Order {
  id: string;
  customer: string;
  sku: string;
  qty: number;
  dueDay: number;
  priority: 'high' | 'normal';
}

// All data is synthetic and for demo purposes only.
const suppliers: Supplier[] = [
  { id: 'SUP-ALPHA', name: 'Alpha Components', region: 'East Asia', leadDays: 12, capacity: 900 },
  { id: 'SUP-BRAVO', name: 'Bravo Plastics', region: 'Central Europe', leadDays: 6, capacity: 500 },
  { id: 'SUP-CEDAR', name: 'Cedar Textiles', region: 'South Asia', leadDays: 14, capacity: 700 },
  { id: 'SUP-DELTA', name: 'Delta Packaging', region: 'Nordics', leadDays: 4, capacity: 400 },
];

const products: Product[] = [
  { sku: 'OCT-PLUSH', name: 'Octocat Plush', primarySupplier: 'SUP-CEDAR', altSupplier: 'SUP-BRAVO', unitPrice: 24, altPremium: 0.18 },
  { sku: 'OCT-MUG', name: 'Octocat Mug', primarySupplier: 'SUP-ALPHA', altSupplier: 'SUP-DELTA', unitPrice: 14, altPremium: 0.12 },
  { sku: 'OCT-HOODIE', name: 'Octocat Hoodie', primarySupplier: 'SUP-CEDAR', altSupplier: 'SUP-BRAVO', unitPrice: 55, altPremium: 0.22 },
  { sku: 'OCT-STICKER', name: 'Sticker Pack', primarySupplier: 'SUP-DELTA', altSupplier: 'SUP-BRAVO', unitPrice: 6, altPremium: 0.08 },
  { sku: 'OCT-KEYCAP', name: 'Octocat Keycap Set', primarySupplier: 'SUP-ALPHA', altSupplier: 'SUP-BRAVO', unitPrice: 39, altPremium: 0.25 },
];

const customers = ['Retailer Atlas', 'Shop Borealis', 'Store Cobalt', 'Market Dune', 'Outlet Ember', 'Depot Fjord'];

function seededOrders(): Order[] {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  return Array.from({ length: 40 }, (_, i) => {
    const p = products[Math.floor(rand() * products.length)];
    const lead = suppliers.find((s) => s.id === p.primarySupplier)!.leadDays;
    return {
      id: `ORD-${(1001 + i).toString()}`,
      customer: customers[Math.floor(rand() * customers.length)],
      sku: p.sku,
      qty: 20 + Math.floor(rand() * 180),
      dueDay: lead + 2 + Math.floor(rand() * 16),
      priority: rand() < 0.3 ? 'high' : 'normal',
    };
  });
}

export function createDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS suppliers (id TEXT PRIMARY KEY, name TEXT, region TEXT, leadDays INTEGER, capacity INTEGER);
    CREATE TABLE IF NOT EXISTS products (sku TEXT PRIMARY KEY, name TEXT, primarySupplier TEXT, altSupplier TEXT, unitPrice REAL, altPremium REAL);
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, customer TEXT, sku TEXT, qty INTEGER, dueDay INTEGER, priority TEXT);
  `);
  const count = (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c;
  if (count === 0) {
    const s = db.prepare('INSERT INTO suppliers VALUES (?,?,?,?,?)');
    suppliers.forEach((x) => s.run(x.id, x.name, x.region, x.leadDays, x.capacity));
    const p = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?)');
    products.forEach((x) => p.run(x.sku, x.name, x.primarySupplier, x.altSupplier, x.unitPrice, x.altPremium));
    const o = db.prepare('INSERT INTO orders VALUES (?,?,?,?,?,?)');
    seededOrders().forEach((x) => o.run(x.id, x.customer, x.sku, x.qty, x.dueDay, x.priority));
  }
  return {
    suppliers: () => db.prepare('SELECT * FROM suppliers').all() as unknown as Supplier[],
    products: () => db.prepare('SELECT * FROM products').all() as unknown as Product[],
    orders: () => db.prepare('SELECT * FROM orders ORDER BY dueDay').all() as unknown as Order[],
  };
}

export type Db = ReturnType<typeof createDb>;
