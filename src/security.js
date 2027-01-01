'use strict';

const crypto = require('crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const config = require('./config');

// ============================================================================
// Password Hashing using Node.js built-in crypto.scryptSync
// Format: scrypt$<hex-salt>$<hex-derived-key>
// ============================================================================

function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

async function verifyPassword(plainPassword, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, originalHex] = parts;
  const derived = await scrypt(String(plainPassword), salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function generateSecurePassword(length = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function generateCode(prefix) {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${rand}`;
}

// ============================================================================
// Native Multipart/Form-Data Parser & Magic-Byte Image Validator (No Libraries)
// ============================================================================

function detectImageExtension(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'png';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function parseMultipartFormData(req, maxTotalBytes = config.maxUploadBytes + 128 * 1024) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!match) {
      return reject(Object.assign(new Error('Missing multipart boundary.'), { statusCode: 400 }));
    }
    const boundary = match[1] || match[2];
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxTotalBytes) {
        if (totalBytes - chunk.length <= maxTotalBytes) {
          chunks.length = 0;
          reject(Object.assign(new Error('Upload exceeds the maximum size limit.'), { statusCode: 413 }));
        }
        return;
      }
      chunks.push(chunk);
    });

    req.on('error', (err) => reject(err));

    req.on('end', () => {
      if (totalBytes > maxTotalBytes) return;
      const body = Buffer.concat(chunks);
      const delimiter = Buffer.from(`--${boundary}`);
      const fields = Object.create(null);
      const files = Object.create(null);

      let start = body.indexOf(delimiter);
      while (start !== -1) {
        start += delimiter.length;
        // End boundary "--"
        if (body[start] === 0x2d && body[start + 1] === 0x2d) break;
        // Skip CRLF
        if (body[start] === 0x0d && body[start + 1] === 0x0a) start += 2;

        const nextBoundary = body.indexOf(delimiter, start);
        if (nextBoundary === -1) break;

        // Strip trailing CRLF before next boundary
        let partEnd = nextBoundary;
        if (body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) {
          partEnd -= 2;
        }

        const part = body.subarray(start, partEnd);
        const headerEnd = part.indexOf('\r\n\r\n');
        if (headerEnd !== -1) {
          const headerText = part.subarray(0, headerEnd).toString('utf8');
          const content = part.subarray(headerEnd + 4);
          const nameMatch = headerText.match(/name="([^"]+)"/i);
          const fileMatch = headerText.match(/filename="([^"]*)"/i);

          if (nameMatch) {
            const fieldName = nameMatch[1];
            if (fileMatch) {
              if (fileMatch[1] && content.length > 0) {
                files[fieldName] = {
                  originalName: fileMatch[1],
                  buffer: content,
                  size: content.length,
                };
              }
            } else {
              fields[fieldName] = content.toString('utf8');
            }
          }
        }
        start = nextBoundary;
      }

      resolve({ fields, files });
    });
  });
}

module.exports = {
  hashPassword,
  verifyPassword,
  generateSecurePassword,
  generateCode,
  parseMultipartFormData,
  detectImageExtension,
};
