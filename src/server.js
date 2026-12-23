// Global Markets Gateway LLC — E-Commerce Server
// Storefront + Admin panel + Odoo 19 stock/order sync + Thawani Pay (Oman)

require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const morgan = require('morgan');

const { initializeDatabase } = require('./config/database');
const { seed } = require('./database/seed');
const OdooService = require('./services/odoo/odooService');
const ThawaniService = require('./services/thawani/thawaniService');
const { getSetting } = require('./services/inventoryService');

const app = express();
app.set('trust proxy', 1); // behind Hostinger's proxy: req.ip is the customer's IP (used for Meta Conversions API matching)
const PORT = process.env.PORT || 3000;

// 1. Database: create tables, then add any missing settings / admin user / starter catalogue.
//    Seeding is safe to run on every start — it never overwrites existing data.
try {
  const db = initializeDatabase();
  seed();
  const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
  console.log(`Database connected. ${productCount} products in catalogue.`);
} catch (err) {
  console.error('Database initialization failed:', err.message);
  process.exit(1);
}

// 2. Core middleware
app.use(cors());
app.use('/api/admin/uploads', express.json({ limit: '15mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// 3. Static storefront + admin
const PUBLIC_DIR = path.resolve(__dirname, '../public');

// Uploaded product photos live in persistent storage (see config/storage.js) so redeploys keep them.
// Photos uploaded before this change (inside an old build's public/uploads) are copied over once.
{
  const fs = require('fs');
  const { UPLOADS_DIR, dirsInOldBuilds } = require('./config/storage');
  const target = path.join(UPLOADS_DIR, 'products');
  const dirs = [path.join(PUBLIC_DIR, 'uploads', 'products'), ...dirsInOldBuilds(path.join('public', 'uploads', 'products'))];
  for (const d of dirs) {
    try { for (const f of fs.readdirSync(d)) { const dst = path.join(target, f); if (f !== '.keep' && !fs.existsSync(dst)) fs.copyFileSync(path.join(d, f), dst); } } catch (e) { /* nothing to copy */ }
  }
  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
}
// Campaign pages live in their own folder (public/offers/…); make /offers open as /offers/ so relative images work.
for (const p of ['/offers', '/offer', '/catalogue', '/national-day']) app.get(p, (req, res, next) => (req.path === '/offers/' ? next() : res.redirect(301, '/offers/')));
// /offers/ is built on the server from Admin → Offers (live prices, countdown, "offer ended" after the end date)
app.get('/offers/', require('./routes/offers'));
// Product feed for Meta Commerce Manager (catalogue for Facebook/Instagram shop and ads)
app.get(['/feeds/meta.csv', '/feeds/facebook.csv'], require('./routes/feeds'));
// Search engines: robots.txt, sitemap and the Google Merchant Center product feed
const SEO = require('./routes/seo');
app.get('/robots.txt', SEO.robots);
app.get('/sitemap.xml', SEO.sitemap);
app.get('/feeds/google.xml', SEO.googleFeed);
// Storefront pages with their own title, description, canonical link, structured data and Google tags
app.get(['/', '/index.html'], SEO.pages.home);
app.get('/offers/catalogue', (req, res, next) => (req.path.endsWith('/') ? next() : res.redirect(301, '/offers/catalogue/')));

let serveGz = () => false;
// Gzip text files (CSS/JS/HTML/SVG) once and keep them in memory — mobile pages load several times faster.
// Files requested with ?v=… are versioned, so browsers and the CDN may keep them for a year.
{
  const fs = require('fs');
  const zlib = require('zlib');
  const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };
  const cache = new Map();
  serveGz = (req, res, rel) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return false;
    if (rel.endsWith('/')) rel += 'index.html';
    const type = TYPES[path.extname(rel)];
    if (!type || rel.includes('..')) return false;
    const file = path.join(PUBLIC_DIR, rel);
    let st; try { st = fs.statSync(file); } catch (e) { return false; }
    if (!st.isFile()) return false;
    let hit = cache.get(file);
    if (!hit || hit.mtime !== st.mtimeMs) {
      hit = { mtime: st.mtimeMs, gz: zlib.gzipSync(fs.readFileSync(file), { level: 9 }), etag: `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"` };
      cache.set(file, hit);
    }
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', hit.etag);
    res.setHeader('Cache-Control', req.query.v && type !== TYPES['.html'] ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === hit.etag) { res.status(304).end(); return true; }
    res.setHeader('Content-Length', hit.gz.length);
    if (req.method === 'HEAD') res.end(); else res.end(hit.gz);
    return true;
  };
  app.use((req, res, next) => {
    let rel; try { rel = decodeURIComponent(req.path); } catch (e) { return next(); }
    if (!serveGz(req, res, rel)) next();
  });
}

app.use(express.static(PUBLIC_DIR, {
  // Pages, scripts and styles are re-checked on every visit so updates show immediately;
  // photos can be cached by the browser for a week.
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    else if (/\.(png|jpe?g|webp|svg)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  }
}));

// Thumbnails: /thumbs/<size>/<original path>.webp are pre-made light copies of product photos.
// If a copy doesn't exist (e.g. a new upload), send the browser to the original image instead.
app.use('/thumbs', (req, res) => {
  const full = decodeURIComponent((req.originalUrl || req.url).split('?')[0]);
  const original = full.replace(/^\/thumbs\/\d+/, '').replace(/\.webp$/, '');
  if (!/^\/(images|uploads)\//.test(original) || original.includes('..')) return res.status(404).end();
  res.redirect(302, encodeURI(original));
});

// Clean URLs
const page = file => (req, res) => {
  if (!serveGz(req, res, '/' + file)) res.sendFile(path.join(PUBLIC_DIR, file));
};
app.get('/prices', require('./routes/prices'));
app.get('/price-list', (req, res) => res.redirect(301, '/prices'));
app.get('/shop', SEO.pages.shop);
app.get('/category/:slug', SEO.pages.category);
app.get('/product/:slug', SEO.pages.product);
app.get('/cart', SEO.pages.cart);
app.get('/checkout', SEO.pages.checkout);
app.get('/contact', SEO.pages.contact);
app.get('/policies', SEO.pages.policies);
app.get('/track', SEO.pages.track);
// The admin app lives under /admin/ (that is the installed app's scope on iPhone/Android)
app.get('/admin', (req, res, next) => (req.originalUrl.split('?')[0] === '/admin' ? res.redirect(301, '/admin/') : next()), page('admin/index.html'));
app.get('/admin/manifest.webmanifest', (req, res) => { res.setHeader('Content-Type', 'application/manifest+json'); res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(PUBLIC_DIR, 'admin/manifest.webmanifest')); });

// 4. Public APIs
app.use('/api/store', require('./routes/api/store'));
app.use('/api/products', require('./routes/api/products'));
app.use('/api/categories', require('./routes/api/categories'));
app.use('/api/cart', require('./routes/api/cart'));
app.use('/api/checkout', require('./routes/api/checkout'));
app.use('/api/orders', require('./routes/api/orders'));
app.use('/api/thawani', require('./routes/api/thawani'));

// 5. Admin APIs (all protected by requireAdmin inside each router)
app.use('/api/admin/auth', require('./routes/api/admin/auth'));
app.use('/api/admin/dashboard', require('./routes/api/admin/dashboard'));
app.use('/api/admin/products', require('./routes/api/admin/products'));
app.use('/api/admin/categories', require('./routes/api/admin/categories'));
app.use('/api/admin/uploads', require('./routes/api/admin/uploads'));
app.use('/api/admin/orders', require('./routes/api/admin/orders'));
app.use('/api/admin/odoo', require('./routes/api/admin/odoo'));
app.use('/api/admin/settings', require('./routes/api/admin/settings'));
app.use('/api/admin/offers', require('./routes/api/admin/offers'));
app.use('/api/admin/abandoned', require('./routes/api/admin/abandoned'));
app.use('/api/admin/push', require('./routes/api/admin/push'));
app.use('/api/admin/insights', require('./routes/api/admin/insights'));
app.use('/api/visits', require('./routes/api/visits'));

// 6. Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'healthy', company: 'Global Markets Gateway LLC', currency: 'OMR', timestamp: new Date().toISOString() });
});

// 7. Background jobs
// 7a. Retry orders that could not be created in Odoo (Odoo offline, etc.) — every 5 minutes
setInterval(() => {
  OdooService.processPendingRetries(3).catch(err => console.error('Odoo retry worker error:', err.message));
}, 5 * 60 * 1000);

// 7b. Automatic stock sync from Odoo (live mode only). Interval is set in Admin → Settings → Odoo.
let lastStockSync = 0;
setInterval(() => {
  const minutes = parseInt(getSetting('odoo_auto_sync_minutes', '10'), 10);
  if (getSetting('odoo_mode', 'mock') !== 'live' || !minutes) return;
  if (Date.now() - lastStockSync < minutes * 60 * 1000) return;
  lastStockSync = Date.now();
  OdooService.syncStock()
    .then(r => console.log(`Auto stock sync: ${r.updatedCount} products updated from Odoo.`))
    .catch(err => console.error('Auto stock sync failed:', err.message));
}, 60 * 1000);

// 7c. Release stock held by Thawani orders that were never paid — checked every 5 minutes
setInterval(() => {
  const timeout = parseInt(getSetting('thawani_order_timeout_minutes', '45'), 10) || 45;
  ThawaniService.expireStaleSessions(timeout).catch(err => console.error('Thawani expiry worker error:', err.message));
}, 5 * 60 * 1000);

// 8. Errors
app.use('/api', (req, res) => res.status(404).json({ success: false, error: 'Not found.' }));
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(err.status || 500).json({
    success: false,
    error: process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log('=================================================================');
    console.log('   GLOBAL MARKETS GATEWAY LLC — Online Store');
    console.log('=================================================================');
    console.log(` > Storefront : http://localhost:${PORT}`);
    console.log(` > Admin      : http://localhost:${PORT}/admin`);
    if (process.env.NODE_ENV !== 'production') {
      console.log(' > First login: admin / AdminPassword123!  (you will be asked to change it)');
    }
    console.log('=================================================================\n');
  });
}

module.exports = app;
