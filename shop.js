import { randomUUID } from 'node:crypto';
import { HttpError } from './http-error.js';
import { products, calculateTotals } from './public/model.js';

const catalog = new Map(products.map(product => [product.id, product]));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const addressFields = {
  title: 10, firstname: 80, surname: 80, number: 30,
  street: 120, postcode: 20, city: 80, country: 80
};

function validateCheckout(body) {
  if (Object.keys(body).some(key => key !== 'address' && key !== 'requestId') ||
      typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId) ||
      !body.address || typeof body.address !== 'object' || Array.isArray(body.address) ||
      Object.keys(body.address).some(key => !Object.hasOwn(addressFields, key))) {
    throw new HttpError(400, 'Enter your delivery address. This demo does not accept card details.');
  }
  const address = {};
  for (const [field, maxLength] of Object.entries(addressFields)) {
    const raw = body.address[field] ?? (field === 'title' ? '' : undefined);
    const value = typeof raw === 'string' ? raw.trim() : '';
    if ((!value && field !== 'title') || value.length > maxLength ||
        (field === 'title' && !['', 'Mr', 'Mrs', 'Ms', 'Miss', 'Dr'].includes(value))) {
      throw new HttpError(400, 'Enter a complete delivery address.');
    }
    address[field] = value;
  }
  return { address, requestId: body.requestId.toLowerCase() };
}

export function createShop(db, now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS basket_items (
      user_id INTEGER NOT NULL REFERENCES users(id),
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
      PRIMARY KEY (user_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      request_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      UNIQUE (user_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS orders_by_user ON orders(user_id, created_at DESC);
  `);

  const basketRows = db.prepare('SELECT product_id, quantity FROM basket_items WHERE user_id = ?');
  const deleteItem = db.prepare('DELETE FROM basket_items WHERE user_id = ? AND product_id = ?');
  const clearItems = db.prepare('DELETE FROM basket_items WHERE user_id = ?');
  const setItem = db.prepare(`
    INSERT INTO basket_items VALUES (?, ?, ?)
    ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = excluded.quantity
  `);
  const orderByRequest = db.prepare('SELECT snapshot FROM orders WHERE user_id = ? AND request_id = ?');
  const orderById = db.prepare('SELECT snapshot FROM orders WHERE user_id = ? AND id = ?');
  const listOrders = db.prepare(`
    SELECT id, created_at AS createdAt,
      json_extract(snapshot, '$.totalPence') AS totalPence,
      json_extract(snapshot, '$.count') AS count
    FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC
  `);
  const addOrder = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?)');

  function basket(userId) {
    const quantities = new Map(basketRows.all(userId).map(row => [row.product_id, row.quantity]));
    const lines = products.filter(product => quantities.has(product.id)).map(product => {
      const quantity = quantities.get(product.id);
      return { ...product, quantity, subtotalPence: product.pricePence * quantity };
    });
    return { lines, ...calculateTotals(lines) };
  }

  function changeQuantity(userId, productId, quantity) {
    if (!catalog.has(productId)) throw new HttpError(404, 'Product not found.');
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99) {
      throw new HttpError(400, 'Enter a whole quantity from 0 to 99.');
    }
    if (quantity === 0) deleteItem.run(userId, productId);
    else setItem.run(userId, productId, quantity);
    return basket(userId);
  }

  function checkout(userId, body) {
    const { address, requestId } = validateCheckout(body);
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = orderByRequest.get(userId, requestId);
      let order;
      if (existing) {
        order = JSON.parse(existing.snapshot);
      } else {
        const contents = basket(userId);
        if (!contents.count) throw new HttpError(409, 'Add something to your basket before placing an order.');
        order = {
          id: randomUUID(), createdAt: new Date(now()).toISOString(),
          address, payment: 'demo', ...contents
        };
        addOrder.run(order.id, userId, requestId, order.createdAt, JSON.stringify(order));
        clearItems.run(userId);
      }
      db.exec('COMMIT');
      return { order, created: !existing };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function getOrder(userId, id) {
    const row = orderById.get(userId, id);
    if (!row) throw new HttpError(404, 'Invoice not found or you don’t have access to it.');
    return JSON.parse(row.snapshot);
  }

  return {
    products, basket, changeQuantity, checkout, getOrder,
    clearBasket(userId) {
      clearItems.run(userId);
      return basket(userId);
    },
    listOrders: userId => listOrders.all(userId)
  };
}
