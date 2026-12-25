// Search engine setup: robots.txt, sitemap.xml, Google Merchant Center feed, and the <head> of
// every storefront page (title, description, canonical, Open Graph, structured data, Google tags).
//
// Google tags are switched on with environment variables in Hostinger (no IDs in the code):
//   GA4_MEASUREMENT_ID       G-XXXXXXXXXX   (Google Analytics 4; default: the gmgoman.com property)
//   GOOGLE_ADS_ID            AW-XXXXXXXXX   (Google Ads conversion tag, optional)
//   GOOGLE_SITE_VERIFICATION <token>        (Search Console "HTML tag" method, optional)

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { getDatabase } = require('../config/database');
const OfferService = require('../services/offerService');
const { getSetting, maxOrderQty } = require('../services/inventoryService');

const SITE = (process.env.PUBLIC_URL || 'https://gmgoman.com').replace(/\/$/, '');
const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const BRAND = 'MEVRIO';
const SUFFIX = 'MEVRIO Oman | GMG';

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripHtml = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const abs = u => (!u ? '' : /^https?:/.test(u) ? u : SITE + (u.startsWith('/') ? u : '/' + u));
const omr3 = b => (b / 1000).toFixed(3);
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…');
const ldJson = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

// ---------- prices: exactly what the customer pays (VAT included) ----------
function payPrice(p, map) {
  const vatRate = parseFloat(getSetting('vat_rate', '0.05')) || 0;
  const vatInclusive = getSetting('vat_inclusive', 'false') === 'true';
  const pr = OfferService.priceFor(p, map);
  const withVat = b => (vatInclusive ? b : Math.round(b * (1 + vatRate)));
  const now = pr.offer ? (pr.vat_included ? pr.unit : withVat(pr.unit)) : withVat(pr.unit);
  return { now, normal: withVat(pr.original), offer: pr.offer };
}

// Google Shopping titles: what shoppers in Oman search for first (type, capacity/wattage, compatible phones).
const SHOPPING_TITLES = {
  'MEV-PB-MAG-08': 'MEVRIO 10000mAh Magnetic Power Bank 20W PD - Slim MagSafe Compatible Power Bank for iPhone 17/16/15, Silver',
  'MEV-PB-MAG-06': 'MEVRIO 3-in-1 Magnetic Power Bank 10000mAh 66W - Fast Charging MagSafe Compatible Power Bank for iPhone & Android',
  'MEV-PB-5001': 'MEVRIO 5000mAh Ultra-Slim Magnetic Power Bank 20W PD - Mini MagSafe Compatible Power Bank for iPhone',
  'MEV-CH-4515': 'MEVRIO 45W GaN Fast Charger Dual Port USB-C + USB-A - UK Plug Wall Charger Adapter for iPhone, Samsung & Laptop',
  'MEV-CH-4509': 'MEVRIO 45W GaN USB-C Fast Charger - UK Plug PD Wall Charger Adapter for Samsung, iPhone & iPad',
  'MEV-CH-2016': 'MEVRIO 20W Dual Port Fast Charger USB-C PD + QC3.0 USB-A - UK Plug Wall Charger Adapter for iPhone & Android',
  'MEV-CH-2010': 'MEVRIO 20W GaN USB-C Fast Charger - UK Plug iPhone Charger Adapter PD for iPhone 17/16/15 & iPad',
  'MEV-CC-5203': 'MEVRIO 52.5W Car Charger Dual Port USB-C PD + QC - Metal Fast Car Mobile Charger for iPhone & Samsung',
  'MEV-CB-3005': 'MEVRIO 3-in-1 Charging Cable 65W Braided 1.5m - USB-C to 2x Type-C + Lightning Fast Charging Cable for iPhone & Android',
  'MEV-CB-1004': 'MEVRIO 100W USB-C to USB-C Cable 1.5m Braided - Type-C Fast Charging Cable for MacBook, iPad, Samsung & iPhone 17/16/15',
  'MEV-CB-0651': 'MEVRIO 65W USB-C to USB-C Cable 1.5m - Type-C Fast Charging Cable for iPhone 17/16/15, Samsung & iPad'
};

const GOOGLE_CATEGORY_TEXT = {
  chargers: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
  cables: 'Electronics > Electronics Accessories > Cables',
  'car-chargers': 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers'
};

// Search words people in Oman use, per category (English + Arabic), used in titles/descriptions
const CATEGORY_SEO = {
  chargers: { title: 'Mobile Charger & Adapter in Oman – Fast USB-C GaN Chargers', desc: 'Buy fast mobile chargers and charging adapters in Oman: MEVRIO GaN 20W, 45W and 65W USB-C PD wall adapters with UK plug for iPhone, Samsung and laptops. Same-day delivery in Muscat, cash on delivery. شاحن جوال سريع ومحول شحن في عمان.' },
  'power-banks': { title: 'Power Bank in Oman – Magnetic & Fast Charging Power Banks', desc: 'Buy power banks in Oman: MEVRIO magnetic (MagSafe-style), 10,000mAh and 20,000mAh fast-charging power banks for iPhone and Android. Same-day delivery in Muscat, cash on delivery. باور بانك في عمان.' },
  cables: { title: 'Charging Cable in Oman – USB-C, Type-C, Lightning & 3-in-1 Cables', desc: 'Buy fast charging cables in Oman: MEVRIO braided Type-C to Type-C 65W/100W, Lightning (iPhone) and 3-in-1 charging cables. Same-day delivery in Muscat, cash on delivery. كيبل شحن تايب سي وايفون في عمان.' },
  'car-chargers': { title: 'Car Charger in Oman – Fast Dual-Port USB-C Car Chargers', desc: 'Buy fast car chargers in Oman: MEVRIO metal dual-port USB-C PD + QC car chargers for iPhone and Samsung. Same-day delivery in Muscat, cash on delivery. شاحن سيارة سريع في عمان.' }
};

function store() {
  return {
    name: getSetting('store_name', 'Global Markets Gateway'),
    legal: getSetting('store_legal_name', 'Global Markets Gateway LLC'),
    phone: getSetting('contact_phone', '+968 96907526'),
    email: getSetting('contact_email', ''),
    address: getSetting('store_address', 'Bousher, Muscat, Sultanate of Oman')
  };
}

function organizationLd() {
  const s = store();
  return {
    '@context': 'https://schema.org', '@type': 'OnlineStore', '@id': SITE + '/#store',
    name: s.name, alternateName: ['MEVRIO Oman', 'GMG Oman', 'ميفريو عمان'], legalName: s.legal,
    url: SITE + '/', logo: SITE + '/images/brand/logo-horizontal.png', image: SITE + '/images/brand/icon-512.png',
    telephone: s.phone, email: s.email || undefined,
    address: { '@type': 'PostalAddress', streetAddress: s.address, addressLocality: 'Bousher', addressRegion: 'Muscat', addressCountry: 'OM' },
    areaServed: [{ '@type': 'Country', name: 'Oman' }, { '@type': 'Country', name: 'United Arab Emirates' }, { '@type': 'Country', name: 'Saudi Arabia' }],
    sameAs: ['https://www.instagram.com/mevrio_oman/'],
    contactPoint: { '@type': 'ContactPoint', telephone: s.phone, contactType: 'customer service', availableLanguage: ['English', 'Arabic'] }
  };
}

const RETURN_POLICY = {
  '@type': 'MerchantReturnPolicy', applicableCountry: 'OM', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 14, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/FreeReturn'
};

function productRow(slug) {
  return getDatabase().prepare(`SELECT p.*, c.slug AS category_slug, c.name_en AS category_name,
      (SELECT group_concat(image_url, '|') FROM (SELECT image_url FROM product_images WHERE product_id = p.id ORDER BY is_primary DESC, sort_order ASC LIMIT 6)) AS images
    FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.slug = ? AND p.is_published = 1`).get(slug);
}

function productMeta(p) {
  const pr = payPrice(p, OfferService.activeOfferMap());
  const images = (p.images || '').split('|').filter(Boolean).map(abs);
  const short = stripHtml(p.short_desc_en) || stripHtml(p.full_desc_en);
  const desc = clip(`${short ? short.replace(/\.?$/, '. ') : ''}Buy ${p.name_en} in Oman for OMR ${omr3(pr.now)}. Same-day delivery in Muscat, cash on delivery, 1-year warranty.${p.name_ar ? ' ' + p.name_ar : ''}`, 300);
  const url = `${SITE}/product/${p.slug}`;
  const inStock = maxOrderQty(p.stock_quantity) > 0;
  const ld = [{
    '@context': 'https://schema.org', '@type': 'Product', '@id': url + '#product',
    name: p.name_en, description: stripHtml(p.full_desc_en) || short || p.name_en, sku: p.sku, mpn: p.sku,
    gtin13: /^\d{13}$/.test(p.barcode || '') ? p.barcode : undefined,
    image: images, url, brand: { '@type': 'Brand', name: p.brand || BRAND },
    category: GOOGLE_CATEGORY_TEXT[p.category_slug] || p.category_name || undefined,
    offers: {
      '@type': 'Offer', url, priceCurrency: 'OMR', price: omr3(pr.now),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition', seller: { '@id': SITE + '/#store' },
      hasMerchantReturnPolicy: RETURN_POLICY
    }
  }, {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      ...(p.category_slug ? [{ '@type': 'ListItem', position: 2, name: p.category_name, item: `${SITE}/category/${p.category_slug}` }] : []),
      { '@type': 'ListItem', position: p.category_slug ? 3 : 2, name: p.name_en, item: url }
    ]
  }];
  return {
    title: `${p.name_en} – Price in Oman | ${SUFFIX}`, desc, canonical: url, image: images[0], type: 'product', ld,
    extra: `<meta property="product:price:amount" content="${omr3(pr.now)}"><meta property="product:price:currency" content="OMR">`
  };
}

// ---------- head for each page ----------
const PAGES = {
  '/': () => ({
    title: 'Mobile Chargers, Power Banks & Charging Cables in Oman | MEVRIO Oman',
    desc: 'Official MEVRIO store in Oman: fast mobile chargers and adapters, magnetic power banks, car chargers and USB-C / Lightning charging cables. Same-day delivery in Muscat, delivery across Oman, cash on delivery. Wholesale for UAE & Saudi Arabia. شواحن جوال وباور بانك وكيبلات شحن في عمان.',
    canonical: SITE + '/', ld: [organizationLd(), { '@context': 'https://schema.org', '@type': 'WebSite', url: SITE + '/', name: 'MEVRIO Oman', publisher: { '@id': SITE + '/#store' } }]
  }),
  '/shop': () => ({
    title: `Shop Chargers, Power Banks & Cables in Oman | ${SUFFIX}`,
    desc: 'All MEVRIO products in Oman: GaN wall chargers, magnetic power banks, car chargers and USB-C / Lightning cables with prices in OMR. Same-day delivery in Muscat.',
    canonical: SITE + '/shop'
  }),
  '/contact': () => ({ title: `Contact MEVRIO Oman – WhatsApp, Phone & Store in Muscat | GMG`, desc: 'Contact Global Markets Gateway (MEVRIO Oman) in Bousher, Muscat by WhatsApp, phone or email for orders, warranty and wholesale / bulk supply to Oman, UAE and Saudi Arabia.', canonical: SITE + '/contact', ld: [organizationLd()] }),
  '/policies': () => ({ title: `Delivery, Returns & Warranty | ${SUFFIX}`, desc: 'Delivery across Oman, same-day in Muscat, 14-day returns and 1-year warranty on MEVRIO products.', canonical: SITE + '/policies' }),
  '/cart': () => ({ noindex: true }), '/checkout': () => ({ noindex: true }), '/track': () => ({ noindex: true })
};

function categoryMeta(slug) {
  const c = getDatabase().prepare('SELECT * FROM categories WHERE slug = ?').get(slug);
  if (!c) return { noindex: true };
  const s = CATEGORY_SEO[slug] || { title: `${c.name_en} in Oman`, desc: `Shop MEVRIO ${c.name_en.toLowerCase()} in Oman with same-day delivery in Muscat.` };
  return { title: `${s.title} | ${SUFFIX}`, desc: s.desc, canonical: `${SITE}/category/${slug}` };
}

/** Google tags + Search Console verification, from environment variables. */
function googleTags() {
  // Public IDs (they are sent to every visitor's browser anyway); an env var overrides them.
  const ga = (process.env.GA4_MEASUREMENT_ID || 'G-9JWMWMW75K').trim();
  const ads = (process.env.GOOGLE_ADS_ID || 'AW-18651828142').trim();
  const ver = (process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  let out = ver ? `<meta name="google-site-verification" content="${esc(ver)}">` : '';
  const ids = [ga, ads].filter(id => /^(G|AW)-[A-Z0-9]+$/i.test(id));
  if (ids.length) {
    out += `<script async src="https://www.googletagmanager.com/gtag/js?id=${ids[0]}"></script>`
      + `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());${ids.map(id => `gtag('config','${id}');`).join('')}window.GMG_ADS_ID=${JSON.stringify(ads || '')};window.GMG_ADS_PURCHASE=${JSON.stringify(process.env.GOOGLE_ADS_PURCHASE_LABEL || 'OI0hCLv26NIdEK6f8b1F')};</script>`;
  }
  return out;
}

function headFor(meta) {
  const parts = [];
  if (meta.noindex) parts.push('<meta name="robots" content="noindex, follow">');
  if (meta.canonical) parts.push(`<link rel="canonical" href="${esc(meta.canonical)}">`);
  if (meta.title) {
    const img = meta.image || SITE + '/images/brand/icon-512.png';
    parts.push(`<meta property="og:site_name" content="MEVRIO Oman"><meta property="og:type" content="${meta.type || 'website'}"><meta property="og:title" content="${esc(meta.title)}"><meta property="og:description" content="${esc(meta.desc)}"><meta property="og:url" content="${esc(meta.canonical || SITE)}"><meta property="og:image" content="${esc(img)}"><meta property="og:locale" content="en_US"><meta property="og:locale:alternate" content="ar_OM"><meta name="twitter:card" content="summary_large_image">`);
  }
  if (meta.extra) parts.push(meta.extra);
  (meta.ld || []).forEach(o => parts.push(ldJson(o)));
  parts.push(googleTags());
  return parts.join('\n');
}

function applyHead(html, meta) {
  if (meta.title) html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(meta.title)}</title>`);
  if (meta.desc) html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(meta.desc)}">`);
  return html.replace('</head>', headFor(meta) + '\n</head>');
}

// Page sender: the HTML file with its <head> filled in, gzipped when the browser accepts it.
const fileCache = new Map();
function readPage(file) {
  const full = path.join(PUBLIC_DIR, file);
  const st = fs.statSync(full);
  const hit = fileCache.get(full);
  if (hit && hit.mtime === st.mtimeMs) return hit.html;
  const html = fs.readFileSync(full, 'utf8');
  fileCache.set(full, { mtime: st.mtimeMs, html });
  return html;
}
function send(req, res, html, status = 200) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding');
    return res.end(zlib.gzipSync(html, { level: 6 }));
  }
  res.end(html);
}
function page(file, metaFn) {
  return (req, res, next) => {
    try {
      const meta = metaFn(req) || {};
      send(req, res, applyHead(readPage(file), meta), meta.notFound ? 404 : 200);
    } catch (e) { console.error('SEO page error:', e.message); next(); }
  };
}

// ---------- robots.txt & sitemap.xml ----------
function robots(req, res) {
  res.type('text/plain').send([
    'User-agent: *', 'Allow: /',
    'Disallow: /admin/', 'Disallow: /api/', 'Disallow: /cart', 'Disallow: /checkout', 'Disallow: /track',
    '', `Sitemap: ${SITE}/sitemap.xml`, ''
  ].join('\n'));
}

function sitemap(req, res) {
  const db = getDatabase();
  const day = s => (s ? String(s).slice(0, 10) : new Date().toISOString().slice(0, 10));
  const latest = (db.prepare('SELECT max(updated_at) d FROM products WHERE is_published = 1').get() || {}).d;
  const url = (loc, lastmod, pri, images = []) => `<url><loc>${esc(loc)}</loc><lastmod>${day(lastmod)}</lastmod><priority>${pri}</priority>${images.map(i => `<image:image><image:loc>${esc(i)}</image:loc></image:image>`).join('')}</url>`;
  const urls = [url(SITE + '/', latest, '1.0'), url(SITE + '/shop', latest, '0.9'), url(SITE + '/offers/', latest, '0.8'), url(SITE + '/prices', latest, '0.6')];
  db.prepare('SELECT slug FROM categories WHERE is_active = 1 ORDER BY sort_order').all().forEach(c => urls.push(url(`${SITE}/category/${c.slug}`, latest, '0.8')));
  db.prepare(`SELECT p.slug, p.updated_at, (SELECT group_concat(image_url, '|') FROM (SELECT image_url FROM product_images WHERE product_id = p.id ORDER BY is_primary DESC, sort_order ASC LIMIT 5)) AS images
    FROM products p WHERE p.is_published = 1 ORDER BY p.name_en`).all()
    .forEach(p => urls.push(url(`${SITE}/product/${p.slug}`, p.updated_at, '0.9', (p.images || '').split('|').filter(Boolean).map(abs))));
  urls.push(url(SITE + '/contact', null, '0.5'), url(SITE + '/policies', null, '0.3'));
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`);
}

// ---------- Google Merchant Center feed (RSS 2.0, prices exactly as on the site) ----------
function googleFeed(req, res) {
  const db = getDatabase();
  const map = OfferService.activeOfferMap();
  const rows = db.prepare(`SELECT p.*, c.slug AS category_slug, c.name_en AS category_name,
      (SELECT group_concat(image_url, '|') FROM (SELECT image_url FROM product_images WHERE product_id = p.id ORDER BY is_primary DESC, sort_order ASC LIMIT 11)) AS images
    FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.is_published = 1 ORDER BY p.name_en`).all();
  const x = s => esc(s);
  const freeShip = (parseInt(getSetting('free_shipping_threshold_baisa', '25000'), 10) || 0) <= 0;
  const items = rows.map(p => {
    const pr = payPrice(p, map);
    const imgs = (p.images || '').split('|').filter(Boolean).map(abs);
    const desc = stripHtml(p.full_desc_en) || stripHtml(p.short_desc_en) || p.name_en;
    return `<item>
<g:id>${x(p.sku)}</g:id>
<g:title>${x(clip(SHOPPING_TITLES[p.sku] || `${p.brand || BRAND} ${p.name_en.replace(/^MEVRIO\s+/i, '')}`, 150))}</g:title>
<g:description>${x(clip(desc, 4900))}</g:description>
<g:link>${SITE}/product/${x(p.slug)}</g:link>
${imgs[0] ? `<g:image_link>${x(imgs[0])}</g:image_link>` : ''}
${imgs.slice(1, 11).map(i => `<g:additional_image_link>${x(i)}</g:additional_image_link>`).join('')}
<g:availability>${maxOrderQty(p.stock_quantity) > 0 ? 'in_stock' : 'out_of_stock'}</g:availability>
<g:price>${omr3(pr.now)} OMR</g:price>
<g:condition>new</g:condition>
${freeShip ? '<g:shipping><g:country>OM</g:country><g:price>0.000 OMR</g:price></g:shipping>' : ''}
<g:custom_label_0>${x(p.category_slug || 'other')}</g:custom_label_0>
<g:brand>${x(p.brand || BRAND)}</g:brand>
${/^\d{8,14}$/.test(p.barcode || '') ? `<g:gtin>${x(p.barcode)}</g:gtin>` : `<g:mpn>${x(p.sku)}</g:mpn><g:identifier_exists>no</g:identifier_exists>`}
${GOOGLE_CATEGORY_TEXT[p.category_slug] ? `<g:google_product_category>${x(GOOGLE_CATEGORY_TEXT[p.category_slug])}</g:google_product_category>` : ''}
<g:product_type>${x(p.category_name || '')}</g:product_type>
</item>`;
  });
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>
<title>MEVRIO Oman – Global Markets Gateway</title><link>${SITE}/</link><description>MEVRIO chargers, power banks and cables in Oman</description>
${items.join('\n')}
</channel></rss>
`);
}

module.exports = {
  robots, sitemap, googleFeed, googleTags, headFor, applyHead,
  pages: {
    home: page('index.html', PAGES['/']),
    shop: page('shop.html', PAGES['/shop']),
    category: page('shop.html', req => categoryMeta(req.params.slug)),
    product: page('product.html', req => { const p = productRow(req.params.slug); return p ? productMeta(p) : { noindex: true, notFound: true }; }),
    contact: page('contact.html', PAGES['/contact']),
    policies: page('policies.html', PAGES['/policies']),
    cart: page('cart.html', PAGES['/cart']),
    checkout: page('checkout.html', PAGES['/checkout']),
    track: page('order-confirmation.html', PAGES['/track'])
  }
};
