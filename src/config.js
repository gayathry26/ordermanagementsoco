'use strict';

const path = require('path');

module.exports = {
  appName: 'SoCo Portal',
  appTagline: 'Create Your Own Identity',
  appVersion: '1.0.0',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',

  // Standard XAMPP MySQL defaults (override via environment variables if needed)
  db: {
    host: process.env.SOCO_DB_HOST || '127.0.0.1',
    port: Number(process.env.SOCO_DB_PORT || 3306),
    user: process.env.SOCO_DB_USER || 'root',
    password: process.env.SOCO_DB_PASSWORD || '',
    database: process.env.SOCO_DB_NAME || 'soco_portal',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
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

  maxUploadBytes: 3 * 1024 * 1024, // 3 MB

  // Default expected delivery window: 7 (one week) or 14 (two weeks)
  defaultExpectedDeliveryDays: Number(process.env.SOCO_DEFAULT_DELIVERY_DAYS || 14),

  enums: {
    measurementStatuses: ['Pending', 'Completed'],
    deliveryStatuses: ['Pending', 'Processing', 'Ready for Dispatch', 'Dispatched', 'Delivered'],
    issueCategories: ['Loose Fitting', 'Tight Fitting', 'Stitching Issue', 'Fabric Issue', 'Other'],
    issueStatuses: ['Open', 'Under Review', 'In Progress', 'Resolved', 'Closed'],
  },
};
