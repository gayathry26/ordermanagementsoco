'use strict';

const { randomUUID } = require('node:crypto');
const { createReadStream, promises: fs } = require('node:fs');
const path = require('node:path');
const config = require('./config');
const { detectImageExtension } = require('./security');

const prefix = '/uploads/issues/';
const contentTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
let bucket;

function storageFile(name) {
  if (!config.uploadsBucket) return null;
  const { Storage } = require('@google-cloud/storage');
  bucket ||= new Storage().bucket(config.uploadsBucket);
  return bucket.file('issue-attachments/' + name);
}

function getAttachmentName(urlPath) {
  const name = urlPath.startsWith(prefix) && urlPath.slice(prefix.length);
  return name && /^[a-zA-Z0-9_-]{1,96}\.(?:png|jpg|webp)$/.test(name) ? name : null;
}

async function save(file) {
  if (!file) return null;
  const ext = detectImageExtension(file.buffer);
  if (!ext || file.buffer.length > config.maxUploadBytes) {
    throw Object.assign(new Error('Attach a JPG, PNG or WEBP image no larger than 3 MB.'), { statusCode: 400 });
  }
  const name = 'issue_' + randomUUID() + '.' + ext;
  const remote = storageFile(name);
  if (remote) {
    await remote.save(file.buffer, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: contentTypes[ext], cacheControl: 'private, no-store' },
    });
  } else {
    await fs.mkdir(config.paths.issueUploadsDir, { recursive: true });
    await fs.writeFile(path.join(config.paths.issueUploadsDir, name), file.buffer, { flag: 'wx' });
  }
  return prefix + name;
}

async function remove(urlPath) {
  const name = urlPath && getAttachmentName(urlPath);
  if (!name) return;
  const remote = storageFile(name);
  if (remote) await remote.delete({ ignoreNotFound: true });
  else await fs.rm(path.join(config.paths.issueUploadsDir, name), { force: true });
}

async function open(name) {
  const contentType = contentTypes[name.split('.').pop()];
  const remote = storageFile(name);
  if (remote) {
    const [meta] = await remote.getMetadata();
    return { contentType, size: Number(meta.size), stream: () => remote.createReadStream() };
  }
  const location = path.join(config.paths.issueUploadsDir, name);
  const stat = await fs.stat(location);
  if (!stat.isFile()) throw Object.assign(new Error('Attachment not found.'), { code: 'ENOENT' });
  return { contentType, size: stat.size, stream: () => createReadStream(location) };
}

module.exports = { getAttachmentName, save, remove, open };
