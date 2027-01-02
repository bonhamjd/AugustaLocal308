// League store. Separate from the member store named "al308".
// Production uses "al308-league". Every other deploy context uses a
// branch store so a preview cannot write live scores.
//
// Strong reads and conditional writes are required. If the platform
// cannot do them, the request fails closed. There is no unconditional
// fallback.

const memory = new Map();

function inMemory() {
  return process.env.AL308_MEMORY_STORE === '1';
}

let requestHost = '';

function noteRequest(req) {
  try {
    requestHost = new URL(req.url).hostname;
  } catch (e) {
    requestHost = '';
  }
}

function contextName() {
  return process.env.CONTEXT || process.env.NETLIFY_CONTEXT || 'dev';
}

function isProduction() {
  if (contextName() === 'production') return true;
  return requestHost === 'augustalocal308.com' ||
    requestHost === 'www.augustalocal308.com' ||
    requestHost === 'augustalocal308.netlify.app';
}

function isPreview() {
  return !isProduction();
}

function storeName() {
  if (isProduction()) return 'al308-league';
  const branch = String(process.env.BRANCH || process.env.HEAD || 'local')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'local';
  return 'al308-league-' + contextName() + '-' + branch;
}

let blobsMod = null;
function blobs() {
  if (!blobsMod) blobsMod = require('@netlify/blobs');
  return blobsMod;
}

function openStore() {
  const { getStore } = blobs();
  return getStore({ name: storeName(), consistency: 'strong' });
}

async function getRecord(key) {
  if (inMemory()) {
    if (!memory.has(key)) return null;
    const row = memory.get(key);
    return { data: JSON.parse(row.value), etag: row.etag };
  }
  const store = openStore();
  const got = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
  if (!got) return null;
  return { data: got.data, etag: got.etag };
}

async function putRecord(key, value, opts) {
  const options = opts || {};
  if (inMemory()) {
    const exists = memory.has(key);
    if (options.onlyIfNew && exists) return { modified: false };
    if (options.onlyIfMatch) {
      if (!exists || memory.get(key).etag !== options.onlyIfMatch) return { modified: false };
    }
    const etag = 'mem-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    memory.set(key, { value: JSON.stringify(value), etag: etag });
    return { modified: true, etag: etag };
  }
  const store = openStore();
  const write = {};
  if (options.onlyIfNew) write.onlyIfNew = true;
  if (options.onlyIfMatch) write.onlyIfMatch = options.onlyIfMatch;
  const result = await store.setJSON(key, value, write);
  if (!result || result.modified !== true) return { modified: false };
  return result;
}

async function deleteRecord(key) {
  if (inMemory()) {
    memory.delete(key);
    return;
  }
  await openStore().delete(key);
}

function resetMemory() {
  memory.clear();
}

module.exports = {
  inMemory,
  noteRequest,
  isProduction,
  isPreview,
  storeName,
  getRecord,
  putRecord,
  deleteRecord,
  resetMemory,
};
