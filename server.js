'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./src/config');
const db = require('./src/db');
const { sendError } = require('./src/httpUtils');

const authRoutes = require('./src/routes/auth');
const dashboardRoutes = require('./src/routes/dashboard');
const schoolRoutes = require('./src/routes/schools');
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

function serveStaticFile(res, baseDir, relativePath) {
  const safePath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(baseDir, safePath);
  if (!fullPath.startsWith(baseDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(fullPath).pipe(res);
  });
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

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      await routeApi(req, res, urlObj);
      return;
    }

    // Serve uploaded issue images safely
    if (pathname.startsWith('/uploads/issues/')) {
      const filename = path.basename(pathname);
      serveStaticFile(res, config.paths.issueUploadsDir, filename);
      return;
    }

    // Serve frontend HTML/CSS/JS/Images from public/
    if (pathname === '/' || pathname === '/login') {
      serveStaticFile(res, config.paths.publicDir, 'index.html');
      return;
    }
    if (pathname === '/app' || pathname === '/dashboard') {
      serveStaticFile(res, config.paths.publicDir, 'app.html');
      return;
    }

    serveStaticFile(res, config.paths.publicDir, pathname.slice(1));
  } catch (err) {
    console.error('[SoCo Server Error]', err);
    if (!res.headersSent) {
      sendError(res, err.statusCode || 500, err.message || 'Internal server error.');
    }
  }
});

server.listen(config.port, config.host, async () => {
  console.log(`SoCo Portal server running at http://${config.host}:${config.port}`);
  try {
    await db.testConnection();
    console.log(`Connected to MySQL database "${config.db.database}" on ${config.db.host}:${config.db.port}`);
  } catch (err) {
    console.warn(`Warning: MySQL not reachable yet (${err.message}). Start XAMPP MySQL and run "npm run db:demo".`);
  }
});
