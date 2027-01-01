'use strict';

const path = require('path');

const production = process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);

function integerSetting(name, fallback, minimum, maximum) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error('Invalid ' + name);
  return value;
}

module.exports = {
  production,
  schemaVersion: '20270101-cloud-run-v1',
  uploadsBucket: process.env.SOCO_UPLOADS_BUCKET || null,
  appName: 'SoCo Portal',
  appTagline: 'Create Your Own Identity',
  appVersion: '1.0.0',
  port: integerSetting('PORT', 3000, 0, 65535),
  host: process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),

  // Standard XAMPP MySQL defaults (override via environment variables if needed)
  db: {
    host: process.env.SOCO_DB_HOST || '127.0.0.1',
    port: Number(process.env.SOCO_DB_PORT || 3306),
    user: process.env.SOCO_DB_USER || 'root',
    password: process.env.SOCO_DB_PASSWORD || '',
    database: process.env.SOCO_DB_NAME || 'soco_portal',
    waitForConnections: true,
    socketPath: process.env.SOCO_DB_SOCKET || undefined,
    connectionLimit: integerSetting('SOCO_DB_CONNECTION_LIMIT', production ? 4 : 10, 1, 50),
    queueLimit: integerSetting('SOCO_DB_QUEUE_LIMIT', 32, 1, 1000),
    connectTimeout: 5000,
    timezone: 'Z',
    dateStrings: true,
  },

  sessionCookieName: 'soco_sid',
  sessionTtlMs: 30 * 60 * 1000, // 30 minutes inactivity timeout

  paths: {
    root: path.resolve(__dirname, '..'),
    publicDir: path.resolve(__dirname, '..', 'public'),
    uploadsDir: path.resolve(__dirname, '..', 'uploads'),
    issueUploadsDir: path.resolve(__dirname, '..', 'uploads', 'issues'),
  },

  alterationWindowDays: 10,
  alterationGoodDays: 4,
  alterationResolutionDays: 4,
  topUpDeliveryDays: 30,

  maxUploadBytes: 3 * 1024 * 1024, // 3 MB

  // Default expected delivery window: 7 (one week) or 14 (two weeks)
  defaultExpectedDeliveryDays: Number(process.env.SOCO_DEFAULT_DELIVERY_DAYS || 14),

  enums: {
    measurementStatuses: ['Pending', 'Completed'],
    deliveryStatuses: ['Pending', 'Processing', 'Ready for Dispatch', 'Dispatched', 'Delivered'],
    issueCategories: ['Loose Fitting', 'Tight Fitting', 'Stitching Issue', 'Fabric Issue', 'Other', 'Fitting Issue'],
    issueStatuses: ['Open', 'Under Review', 'In Progress', 'Resolved', 'Closed'],
  },
};
