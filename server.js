'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('node:stream/promises');
const { createGzip } = require('node:zlib');
const config = require('./src/config');
const db = require('./src/db');
const { sendError } = require('./src/httpUtils');

const authRoutes = require('./src/routes/auth');
const dashboardRoutes = require('./src/routes/dashboard');
const schoolRoutes = require('./src/routes/schools');
const rosterRoutes = require('./src/routes/roster');
const topUpRoutes = require('./src/routes/topups');
const kamRoutes = require('./src/routes/kams');
const kamPortalRoutes = require('./src/routes/kam');
const productRoutes = require('./src/routes/products');
const orderRoutes = require('./src/routes/orders');
const measurementRoutes = require('./src/routes/measurements');
const deliveryRoutes = require('./src/routes/deliveries');
const issueRoutes = require('./src/routes/issues');
const reportRoutes = require('./src/routes/reports');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

async function serveStaticFile(req, res, baseDir, relativePath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'Method not allowed.');
  const fullPath = path.resolve(baseDir, relativePath);
  if (!fullPath.startsWith(baseDir + path.sep)) return sendError(res, 403, 'Forbidden.');
  let stat;
  try { stat = await fs.promises.stat(fullPath); }
  catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return sendError(res, 404, 'Not found.');
    throw err;
  }
  if (!stat.isFile()) return sendError(res, 404, 'Not found.');

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheable = ['.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.ico'].includes(ext);
  const headers = {
    'Content-Type': mime,
    'Cache-Control': cacheable ? 'public, max-age=0, must-revalidate' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ETag: 'W/"' + stat.size.toString(16) + '-' + Math.trunc(stat.mtimeMs).toString(16) + '"',
  };
  const compressible = stat.size > 1024 && ['.html', '.css', '.js', '.svg'].includes(ext);
  if (compressible) headers.Vary = 'Accept-Encoding';
  if ((req.headers['if-none-match'] || '').split(',').map(s => s.trim()).some(tag => tag === '*' || tag === headers.ETag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  const gzip = compressible && (req.headers['accept-encoding'] || '').split(',').some(encoding => {
    const [name, q] = encoding.trim().split(';').map(s => s.trim());
    return name === 'gzip' && (!q || Number(q.replace(/^q=/i, '')) > 0);
  });
  if (gzip) headers['Content-Encoding'] = 'gzip';
  else headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(fullPath);
  if (gzip) await pipeline(stream, createGzip(), res);
  else await pipeline(stream, res);
}

async function routeApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  // Auth
  if (method === 'POST' && pathname === '/api/auth/login') return authRoutes.handleLogin(req, res);
  if (method === 'POST' && pathname === '/api/auth/logout') return authRoutes.handleLogout(req, res);
  if (method === 'GET' && pathname === '/api/auth/me') return authRoutes.handleMe(req, res);

  // Dashboard
  if (method === 'GET' && pathname === '/api/dashboard') return dashboardRoutes.handleDashboard(req, res);

  // Admissions, school coordinators, and top-ups
  if (method === 'GET' && pathname === '/api/roster') return rosterRoutes.listRoster(req, res, urlObj);
  if (pathname === '/api/top-ups') {
    if (method === 'GET') return topUpRoutes.listTopUps(req, res, urlObj);
    if (method === 'POST') return topUpRoutes.createTopUp(req, res);
  }
  const catalog = pathname.match(/^\/api\/schools\/(\d+)\/top-up-catalog$/);
  if (catalog && method === 'GET') return topUpRoutes.getCatalog(req, res, Number(catalog[1]), urlObj);
  const progress = pathname.match(/^\/api\/top-ups\/items\/(\d+)$/);
  if (progress && method === 'PUT') return topUpRoutes.updateFulfillment(req, res, Number(progress[1]));
  const admission = pathname.match(/^\/api\/schools\/(\d+)\/students\/(\d+)\/admission$/);
  if (admission && method === 'PUT') return rosterRoutes.recordAdmission(req, res, Number(admission[1]), Number(admission[2]));
  const coordinators = pathname.match(/^\/api\/schools\/(\d+)\/coordinators$/);
  if (coordinators && ['GET', 'POST', 'PUT'].includes(method)) {
    return rosterRoutes.manageCoordinator(req, res, Number(coordinators[1]));
  }

  // Schools
  if (method === 'GET' && pathname === '/api/schools') return schoolRoutes.listSchools(req, res, urlObj);
  if (method === 'POST' && pathname === '/api/schools') return schoolRoutes.createSchool(req, res);

  let m;
  if ((m = pathname.match(/^\/api\/schools\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'GET') return schoolRoutes.getSchoolDetail(req, res, id);
    if (method === 'PUT') return schoolRoutes.updateSchool(req, res, id);
  }
  if ((m = pathname.match(/^\/api\/schools\/(\d+)\/reset-password$/)) && method === 'POST') {
    return schoolRoutes.resetPrincipalPassword(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/schools\/(\d+)\/classes$/)) && method === 'POST') {
    return schoolRoutes.addClassAndSections(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/schools\/(\d+)\/students$/)) && method === 'POST') {
    return schoolRoutes.addStudent(req, res, Number(m[1]));
  }

  if ((m = pathname.match(/^\/api\/schools\/(\d+)\/students\/(\d+)\/withdrawal$/)) && method === 'POST') {
    return schoolRoutes.recordWithdrawal(req, res, Number(m[1]), Number(m[2]));
  }

  // KAMs (Admin Management)
  if (method === 'GET' && pathname === '/api/kams') return kamRoutes.listKams(req, res);
  if (method === 'POST' && pathname === '/api/kams') return kamRoutes.createKam(req, res);
  if ((m = pathname.match(/^\/api\/kams\/(\d+)\/assignments$/)) && method === 'PUT') {
    return kamRoutes.updateKamAssignments(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/kams\/(\d+)\/toggle$/)) && method === 'PUT') {
    return kamRoutes.toggleKamActive(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/kams\/(\d+)\/reset-password$/)) && method === 'POST') {
    return kamRoutes.resetKamPassword(req, res, Number(m[1]));
  }

  // KAM Hierarchical Portal (Schools -> Classes -> Sections -> Students -> Student Profile -> Products)
  if (method === 'GET' && pathname === '/api/kam/schools') return kamPortalRoutes.listAssignedSchools(req, res);
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)$/)) && method === 'GET') {
    return kamPortalRoutes.getAssignedSchoolDetail(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes$/)) && method === 'POST') {
    return kamPortalRoutes.createClassByKam(req, res, Number(m[1]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)$/)) && method === 'PUT') {
    return kamPortalRoutes.editClassByKam(req, res, Number(m[1]), Number(m[2]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections$/))) {
    if (method === 'GET') return kamPortalRoutes.listSectionsByKam(req, res, Number(m[1]), Number(m[2]));
    if (method === 'POST') return kamPortalRoutes.createSectionByKam(req, res, Number(m[1]), Number(m[2]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections\/(\d+)$/)) && method === 'PUT') {
    return kamPortalRoutes.editSectionByKam(req, res, Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections\/(\d+)\/students$/))) {
    if (method === 'GET') return kamPortalRoutes.listSectionStudentsByKam(req, res, Number(m[1]), Number(m[2]), Number(m[3]), urlObj);
    if (method === 'POST') return kamPortalRoutes.addStudentManuallyByKam(req, res, Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections\/(\d+)\/student-template$/)) && method === 'GET') {
    return kamPortalRoutes.downloadSectionStudentTemplate(req, res, Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections\/(\d+)\/students\/import\/preview$/)) && method === 'POST') {
    return kamPortalRoutes.previewSectionStudentExcel(req, res, Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/classes\/(\d+)\/sections\/(\d+)\/students\/import\/commit$/)) && method === 'POST') {
    return kamPortalRoutes.commitSectionStudentExcel(req, res, Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/students\/(\d+)$/)) && method === 'GET') {
    return kamPortalRoutes.getStudentProfileByKam(req, res, Number(m[1]), Number(m[2]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/students\/(\d+)\/products$/)) && method === 'POST') {
    return kamPortalRoutes.addProductToStudentByKam(req, res, Number(m[1]), Number(m[2]));
  }
  if ((m = pathname.match(/^\/api\/kam\/schools\/(\d+)\/order-items\/(\d+)$/))) {
    if (method === 'PUT') return kamPortalRoutes.editProductItemByKam(req, res, Number(m[1]), Number(m[2]));
    if (method === 'DELETE') return kamPortalRoutes.removeOrCancelProductItemByKam(req, res, Number(m[1]), Number(m[2]));
  }

  // Products
  if (method === 'GET' && pathname === '/api/products') return productRoutes.listProducts(req, res, urlObj);
  if (method === 'POST' && pathname === '/api/products') return productRoutes.createProduct(req, res);
  if ((m = pathname.match(/^\/api\/products\/(\d+)\/toggle$/)) && method === 'PUT') {
    return productRoutes.toggleProduct(req, res, Number(m[1]));
  }

  // Orders
  if (method === 'GET' && pathname === '/api/orders') return orderRoutes.listOrders(req, res, urlObj);
  if (method === 'POST' && pathname === '/api/orders') return orderRoutes.createOrder(req, res);
  if ((m = pathname.match(/^\/api\/orders\/(\d+)$/)) && method === 'DELETE') {
    return orderRoutes.archiveOrder(req, res, Number(m[1]));
  }

  // Measurements
  if (method === 'GET' && pathname === '/api/measurements') return measurementRoutes.listMeasurements(req, res, urlObj);
  if ((m = pathname.match(/^\/api\/measurements\/(\d+)$/)) && method === 'PUT') {
    return measurementRoutes.updateMeasurement(req, res, Number(m[1]));
  }

  // Deliveries
  if (method === 'GET' && pathname === '/api/deliveries') return deliveryRoutes.listDeliveries(req, res, urlObj);
  if ((m = pathname.match(/^\/api\/deliveries\/(\d+)$/)) && method === 'PUT') {
    return deliveryRoutes.updateDelivery(req, res, Number(m[1]));
  }

  // Issues
  if (method === 'GET' && pathname === '/api/issues') return issueRoutes.listIssues(req, res, urlObj);
  if (method === 'GET' && pathname === '/api/issues/eligible-items') return issueRoutes.listEligibleDeliveredItems(req, res);
  if (method === 'POST' && pathname === '/api/issues') return issueRoutes.createIssue(req, res);
  if ((m = pathname.match(/^\/api\/issues\/(\d+)$/)) && method === 'PUT') {
    return issueRoutes.updateIssue(req, res, Number(m[1]));
  }

  // Reports
  if (method === 'GET' && pathname === '/api/reports/export') return reportRoutes.exportReport(req, res, urlObj);

  sendError(res, 404, 'API endpoint not found.');
}

let stopping = false;
const server = http.createServer({ headersTimeout: 10000, requestTimeout: 45000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  if (config.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/healthz') {
      res.writeHead(stopping ? 503 : 200, { 'Cache-Control': 'no-store' });
      return res.end(stopping ? 'Draining' : 'OK');
    }
    if (req.method === 'GET' && pathname === '/readyz') {
      if (stopping) return sendError(res, 503, 'Service is draining.');
      try {
        await db.testConnection();
        res.writeHead(200, { 'Cache-Control': 'no-store' });
        return res.end('OK');
      } catch {
        return sendError(res, 503, 'Database is unavailable.');
      }
    }

    if (pathname.startsWith('/api/')) {
      await routeApi(req, res, urlObj);
      return;
    }

    if (pathname.startsWith('/uploads/issues/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'Method not allowed.');
      return await issueRoutes.serveAttachment(req, res, pathname);
    }

    // Serve frontend HTML/CSS/JS/Images from public/
    if (pathname === '/' || pathname === '/login') {
      await serveStaticFile(req, res, config.paths.publicDir, 'index.html');
      return;
    }
    if (pathname === '/app' || pathname === '/dashboard') {
      await serveStaticFile(req, res, config.paths.publicDir, 'app.html');
      return;
    }

    await serveStaticFile(req, res, config.paths.publicDir, pathname.slice(1));
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('[SoCo Server Error]', err.code || err.name);
    if (!res.headersSent && !res.destroyed) {
      sendError(res, status, status >= 500 && config.production ? 'Internal server error.' : err.message || 'Internal server error.');
    }
  }
});

async function start() {
  if (config.production && (!process.env.SOCO_DB_USER || !process.env.SOCO_DB_PASSWORD ||
      (!config.db.socketPath && !process.env.SOCO_DB_HOST) || !config.uploadsBucket)) {
    throw new Error('Configure the Cloud SQL connection, database credentials and SOCO_UPLOADS_BUCKET.');
  }
  await db.testConnection();
  if (config.production) {
    await db.requireProductionSchema();
  } else {
    await db.ensureSchoolWorkflows();
    await db.ensureRuntimeTables();
  }
  if (stopping) return;
  server.listen(config.port, config.host, () => {
    console.log('SoCo Portal listening on port', server.address().port);
  });
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), 8500);
  deadline.unref();
  server.close(async () => {
    await db.pool.end().catch(() => {});
    clearTimeout(deadline);
  });
  server.closeIdleConnections();
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
server.once('error', (err) => {
  console.error('Could not listen:', err.code || err.message);
  process.exitCode = 1;
  shutdown();
});
start().catch(async (err) => {
  console.error('Could not start SoCo Portal:', err.code || err.message);
  process.exitCode = 1;
  await db.pool.end();
});
