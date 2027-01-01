'use strict';

const db = require('../db');
const { authenticateRequest, requireRoles } = require('../rbac');
const { readJsonBody, sendJson, sendError, logActivity } = require('../httpUtils');

async function listProducts(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin', 'principal'])) return;

  const activeOnly = urlObj.searchParams.get('active') === '1';
  const sql = activeOnly
    ? 'SELECT * FROM products WHERE is_active = 1 ORDER BY product_name ASC'
    : 'SELECT * FROM products ORDER BY is_active DESC, product_name ASC';

  const [products, academicYears] = await Promise.all([
    db.query(sql),
    db.query('SELECT id, year_label, is_current FROM academic_years ORDER BY is_current DESC, year_label DESC'),
  ]);

  sendJson(res, 200, { ok: true, products, academicYears });
}

async function createProduct(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const code = String(b.product_code || '').trim().toUpperCase();
  const name = String(b.product_name || '').trim();
  const category = String(b.category || 'Uniform').trim();
  const description = String(b.description || '').trim();
  const price = Math.max(0, Number(b.unit_price || 0));

  if (!code || !name) {
    return sendError(res, 400, 'Product code and product name are required.');
  }

  try {
    const result = await db.query(
      `INSERT INTO products (product_code, product_name, category, description, unit_price, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [code, name, category, description || null, price]
    );
    await logActivity(req, session.user, 'ADD_PRODUCT', 'product', result.insertId, `Added product ${name} (${code})`);
    sendJson(res, 201, { ok: true, product_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, 'Product code already exists.');
    }
    throw err;
  }
}

async function toggleProduct(req, res, productId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  await db.query('UPDATE products SET is_active = IF(is_active = 1, 0, 1) WHERE id = ?', [productId]);
  await logActivity(req, session.user, 'TOGGLE_PRODUCT', 'product', productId, `Toggled active status for product #${productId}`);
  sendJson(res, 200, { ok: true });
}

module.exports = {
  listProducts,
  createProduct,
  toggleProduct,
};
