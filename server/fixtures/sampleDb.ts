import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Sample Retail & Analytics SQLite Database Fixture (Phase 0.4).
 * Provides realistic tables (customers, products, orders, order_items) with PKs and FKs
 * for testing schema discovery, read-only SQL queries, and confirmed writes.
 */
export function ensureSampleSqliteDb(targetPath: string): string {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(targetPath)) {
    return targetPath;
  }

  const db = new DatabaseSync(targetPath);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE customers (
        customer_id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        segment TEXT NOT NULL CHECK (segment IN ('Enterprise', 'Mid-Market', 'SMB')),
        country TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE products (
        product_id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT NOT NULL UNIQUE,
        product_name TEXT NOT NULL,
        category TEXT NOT NULL,
        unit_price REAL NOT NULL,
        stock_qty INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE orders (
        order_id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES customers(customer_id),
        order_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('completed', 'pending', 'cancelled', 'refunded')),
        total_amount REAL NOT NULL
      );

      CREATE TABLE order_items (
        item_id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES orders(order_id),
        product_id INTEGER NOT NULL REFERENCES products(product_id),
        quantity INTEGER NOT NULL,
        line_total REAL NOT NULL
      );

      CREATE VIEW customer_lifetime_value AS
      SELECT
        c.customer_id,
        c.full_name,
        c.segment,
        c.country,
        COUNT(o.order_id) AS total_orders,
        COALESCE(SUM(CASE WHEN o.status = 'completed' THEN o.total_amount ELSE 0 END), 0) AS completed_revenue
      FROM customers c
      LEFT JOIN orders o ON o.customer_id = c.customer_id
      GROUP BY c.customer_id, c.full_name, c.segment, c.country;
    `);

    const insertCustomer = db.prepare(
      'INSERT INTO customers (full_name, email, segment, country, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const customers = [
      ['Alice Vance', 'alice.vance@acme-corp.example', 'Enterprise', 'United States', '2025-01-15T10:00:00Z'],
      ['Marcus Chen', 'm.chen@northstar.example', 'Mid-Market', 'Canada', '2025-02-04T14:20:00Z'],
      ['Elena Rostova', 'elena@baltic-logistics.example', 'Enterprise', 'Germany', '2025-03-11T09:15:00Z'],
      ['David Kim', 'dkim@seoultech.example', 'SMB', 'South Korea', '2025-04-22T07:45:00Z'],
      ['Priya Patel', 'priya@horizon-retail.example', 'Mid-Market', 'United Kingdom', '2025-05-19T16:10:00Z'],
    ];
    for (const c of customers) insertCustomer.run(...c);

    const insertProduct = db.prepare(
      'INSERT INTO products (sku, product_name, category, unit_price, stock_qty) VALUES (?, ?, ?, ?, ?)'
    );
    const products = [
      ['SKU-1001', 'Cloud Telemetry Sensor', 'Hardware', 249.0, 120],
      ['SKU-1002', 'Edge Gateway Pro', 'Hardware', 899.0, 45],
      ['SKU-2001', 'Data Pipeline License (Annual)', 'Software', 2400.0, 999],
      ['SKU-2002', 'Compliance Audit Pack', 'Software', 1200.0, 999],
      ['SKU-3001', 'Onboarding Workshop', 'Services', 1500.0, 50],
    ];
    for (const p of products) insertProduct.run(...p);

    const insertOrder = db.prepare(
      'INSERT INTO orders (customer_id, order_date, status, total_amount) VALUES (?, ?, ?, ?)'
    );
    const orders = [
      [1, '2025-06-01', 'completed', 2898.0],
      [1, '2025-07-12', 'completed', 1200.0],
      [2, '2025-06-18', 'completed', 1749.0],
      [3, '2025-08-05', 'completed', 3299.0],
      [4, '2025-08-21', 'pending', 249.0],
      [5, '2025-09-03', 'completed', 2400.0],
      [2, '2025-09-15', 'cancelled', 899.0],
    ];
    for (const o of orders) insertOrder.run(...o);

    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, quantity, line_total) VALUES (?, ?, ?, ?)'
    );
    const items = [
      [1, 1, 2, 498.0],
      [1, 3, 1, 2400.0],
      [2, 4, 1, 1200.0],
      [3, 1, 1, 249.0],
      [3, 5, 1, 1500.0],
      [4, 2, 1, 899.0],
      [4, 3, 1, 2400.0],
      [5, 1, 1, 249.0],
      [6, 3, 1, 2400.0],
      [7, 2, 1, 899.0],
    ];
    for (const i of items) insertItem.run(...i);
  } finally {
    db.close();
  }
  return targetPath;
}
