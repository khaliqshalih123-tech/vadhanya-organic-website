// Safe read-only pre-deployment static verification suite (zero runtime deps, zero live credentials)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
let failures = 0;

function fail(tag, msg) {
  console.error(`FAIL ${tag}: ${msg}`);
  failures++;
}

function walk(dir, filter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, filter));
    else if (!filter || filter(p)) out.push(p);
  }
  return out;
}

function existsExact(targetPath) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).includes(base);
}

const rootHtml = fs.readdirSync(ROOT).filter(n => n.endsWith('.html')).map(n => path.join(ROOT, n));
const adminHtml = walk(path.join(ROOT, 'admin'), p => p.endsWith('.html'));
const allHtml = [...rootHtml, ...adminHtml];
const rootJs = ['cart.js', 'realtime.js', 'push-client.js', 'sw.js', 'store-catalog.js', 'store-reviews.js']
  .map(n => path.join(ROOT, n))
  .filter(p => fs.existsSync(p));
const adminJs = walk(path.join(ROOT, 'admin', 'js'), p => p.endsWith('.js'));
const classicJs = [...rootJs, ...adminJs];
const fnJs = walk(path.join(ROOT, 'functions'), p => p.endsWith('.js'));
const cssFiles = [path.join(ROOT, 'style.css'), path.join(ROOT, 'admin', 'css', 'admin.css')].filter(p => fs.existsSync(p));

// 1. Classic JS syntax check
for (const f of classicJs) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) fail('JS', `${path.relative(ROOT, f)}\n${r.stderr}`);
}
console.log(`Classic JS syntax: ${classicJs.length} checked`);

// 2. Functions ESM syntax & route handler export check
let apiRouteCount = 0;
let middlewareCount = 0;
for (const f of fnJs) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: src, encoding: 'utf8' });
  if (r.status !== 0) fail('ESM', `${rel}\n${r.stderr}`);

  if (!rel.startsWith('functions/_lib/')) {
    const hasHandler = /export\s+(?:async\s+)?function\s+onRequest(?:Get|Post|Put|Patch|Delete|Head|Options)?\b/.test(src);
    if (!hasHandler) fail('ROUTE', `${rel} exports no onRequest* handler`);
    if (rel.endsWith('/_middleware.js')) middlewareCount++;
    else apiRouteCount++;
  }
}
console.log(`Functions ESM & routes: ${fnJs.length} files (${apiRouteCount} API routes, ${middlewareCount} middleware)`);

// 3. Asset casing & existence check across all HTML + CSS + root/admin JS
const assetsDir = path.join(ROOT, 'assets');
const exactAssets = new Set(fs.readdirSync(assetsDir));
const lowerAssets = new Map([...exactAssets].map(n => [n.toLowerCase(), n]));
const assetPat = /assets\/([^"')>\r\n$]+?\.(?:webp|png|jpg|jpeg|svg|mp4|gif|ico))/gi;
for (const f of [...allHtml, ...cssFiles, ...rootJs]) {
  const noComments = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = assetPat.exec(noComments)) !== null) {
    const ref = m[1].replace(/%20/g, ' ');
    if (!exactAssets.has(ref)) {
      const hint = lowerAssets.has(ref.toLowerCase()) ? ` (disk casing: ${lowerAssets.get(ref.toLowerCase())})` : ' (MISSING)';
      fail('ASSET', `${path.relative(ROOT, f)} -> assets/${ref}${hint}`);
    }
  }
}
console.log(`Asset casing & existence: ${allHtml.length} HTML + ${cssFiles.length} CSS + ${rootJs.length} JS checked`);

// 4. Local relative href/src & CSS url() checks
for (const f of allHtml) {
  const txt = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const dir = path.dirname(f);
  for (const m of txt.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const ref = m[1];
    if (/^(https?:|mailto:|tel:|data:|blob:|#|javascript:|\/api\/|\$\{)/i.test(ref)) continue;
    if (ref.includes("' +") || ref.includes('+ ')) continue; // JS string concatenation inside inline script
    const clean = decodeURIComponent(ref.split('?')[0].split('#')[0]);
    if (!clean) continue;
    const target = clean.startsWith('/') ? path.join(ROOT, clean) : path.join(dir, clean);
    const ok = existsExact(target)
      || (fs.existsSync(target) && fs.statSync(target).isDirectory() && existsExact(path.join(target, 'index.html')))
      || existsExact(target + '.html');
    if (!ok) fail('LINK', `${path.relative(ROOT, f)} -> ${ref}`);
  }
}
for (const cssFile of cssFiles) {
  const txt = fs.readFileSync(cssFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const dir = path.dirname(cssFile);
  for (const m of txt.matchAll(/url\(([^)]+)\)/gi)) {
    const raw = m[1].trim().replace(/^['"]|['"]$/g, '');
    if (/^(https?:|data:|blob:|#)/i.test(raw)) continue;
    const clean = decodeURIComponent(raw.split('?')[0].split('#')[0]);
    const target = clean.startsWith('/') ? path.join(ROOT, clean) : path.join(dir, clean);
    if (!existsExact(target)) fail('CSS_URL', `${path.relative(ROOT, cssFile)} -> ${raw}`);
  }
}
console.log(`Local links & CSS URLs: ${allHtml.length} HTML + ${cssFiles.length} CSS checked`);

// 5. Duplicate HTML IDs check
for (const f of allHtml) {
  const txt = fs.readFileSync(f, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const counts = {};
  for (const m of txt.matchAll(/\bid="([^"]+)"/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  const dups = Object.entries(counts).filter(([, c]) => c > 1);
  if (dups.length) fail('DUP_ID', `${path.relative(ROOT, f)} has duplicate IDs: ${dups.map(([k, v]) => `${k}(${v})`).join(', ')}`);
}
console.log(`Duplicate HTML IDs: ${allHtml.length} HTML checked`);

// 6. Hardcoded UPI & mojibake regression check
for (const f of [...rootHtml, ...rootJs]) {
  const txt = fs.readFileSync(f, 'utf8');
  if (/vadhanya@upi/i.test(txt)) fail('UPI', `hardcoded vadhanya@upi found in ${path.relative(ROOT, f)}`);
  if (/\? Subscribed|\uFFFD/.test(txt)) fail('ENCODING', `corrupted character / mojibake found in ${path.relative(ROOT, f)}`);
}

// 7. Secret & dangerous key checks across deployable + function files (never prints secret values)
const placeholderPat = /YOUR_|REPLACE_ME|PLACEHOLDER|EXAMPLE|DUMMY|SAMPLE|XXXX+/i;
const secretRules = [
  { name: 'jwt_token', re: /eyJ[A-Za-z0-9_-]{25,}/g },
  { name: 'supabase_pat', re: /sbp_[A-Za-z0-9]{20,}/g },
  { name: 'supabase_secret_key', re: /sb_secret_[A-Za-z0-9_-]{20,}/g, skipPlaceholder: true },
  { name: 'stripe_live_key', re: /sk_live_/g },
  { name: 'razorpay_live_key', re: /rzp_live_/g },
];
for (const f of [...allHtml, ...classicJs, ...fnJs]) {
  const relFile = path.relative(ROOT, f).replace(/\\/g, '/');
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of secretRules) {
      const matches = [...line.matchAll(rule.re)];
      if (!matches.length) continue;
      const realHit = rule.skipPlaceholder ? matches.some(m => !placeholderPat.test(m[0])) : true;
      if (realHit) fail('SECRET', `potential ${rule.name} pattern in ${relFile}:${i + 1}`);
    }
  }
}

// 8. Browser code must never reference server-only key env vars or unsafe JS sinks
for (const f of [...allHtml, ...classicJs]) {
  const relFile = path.relative(ROOT, f).replace(/\\/g, '/');
  const txt = fs.readFileSync(f, 'utf8');
  if (/\beval\s*\(|\bnew\s+Function\s*\(|\bdocument\.write\s*\(/.test(txt)) {
    fail('UNSAFE_JS', `dangerous sink (eval/Function/document.write) in ${relFile}`);
  }
  if (/process\.env\.(SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY)/.test(txt)) {
    fail('ENV_LEAK', `server env reference in browser code ${relFile}`);
  }
}

// 9. Cloudflare config sanity (_headers, _redirects, _routes.json)
const headersPath = path.join(ROOT, '_headers');
if (!fs.existsSync(headersPath)) {
  fail('CONFIG', '_headers missing');
} else {
  const hTxt = fs.readFileSync(headersPath, 'utf8');
  for (const req of ['X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options', 'Permissions-Policy', 'Strict-Transport-Security', 'Content-Security-Policy', '/admin/*', '/api/*']) {
    if (!hTxt.includes(req)) fail('HEADERS', `missing expected directive/path "${req}" in _headers`);
  }
}

const redirectsPath = path.join(ROOT, '_redirects');
if (fs.existsSync(redirectsPath)) {
  const seenSrc = new Set();
  for (const raw of fs.readFileSync(redirectsPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) fail('REDIRECT', `malformed rule: "${line}"`);
    if (seenSrc.has(parts[0])) fail('REDIRECT', `duplicate source rule: ${parts[0]}`);
    seenSrc.add(parts[0]);
    if (parts[0] === parts[1]) fail('REDIRECT', `self-redirect loop: ${parts[0]}`);
  }
}

const routesPath = path.join(ROOT, '_routes.json');
if (!fs.existsSync(routesPath)) {
  fail('CONFIG', '_routes.json missing');
} else {
  try {
    const rt = JSON.parse(fs.readFileSync(routesPath, 'utf8'));
    if (rt.version !== 1 || !Array.isArray(rt.include) || !Array.isArray(rt.exclude)) {
      fail('ROUTES', '_routes.json must have version: 1, include[], and exclude[]');
    } else {
      if (!rt.include.includes('/api/*')) fail('ROUTES', '_routes.json must include /api/*');
      if (!rt.include.includes('/admin/*')) fail('ROUTES', '_routes.json must include /admin/* for middleware');
      if (rt.exclude.includes('/admin/*') || rt.exclude.includes('/*')) fail('ROUTES', '_routes.json must not exclude /admin/* or /*');
    }
  } catch (e) {
    fail('ROUTES', `invalid JSON in _routes.json: ${e.message}`);
  }
}
console.log('Cloudflare config (_headers, _redirects, _routes.json): checked');

// 10. dist/ allowlist safety audit (when dist/ is present)
const distDir = path.join(ROOT, 'dist');
if (fs.existsSync(distDir)) {
  const distFiles = walk(distDir).map(p => path.relative(distDir, p).replace(/\\/g, '/'));
  for (const rel of distFiles) {
    if (
      /\.(sql|md|env|vars|toml|pem|key|sh|mjs)$/i.test(rel)
      || /(^|\/)\.env/i.test(rel)
      || /(^|\/)\.dev\.vars/i.test(rel)
      || rel.startsWith('functions/')
      || rel.startsWith('scripts/')
      || rel.startsWith('supabase/')
      || rel.startsWith('oracleJdk')
      || rel.includes('demo-data.js')
      || rel === 'assets/about-us.html'
    ) {
      fail('DIST_LEAK', `disallowed file present inside dist/: ${rel}`);
    }
  }
  if (!distFiles.includes('index.html')) fail('DIST', 'dist/index.html missing');
  if (!distFiles.includes('404.html')) fail('DIST', 'dist/404.html missing');
  if (!distFiles.includes('_routes.json')) fail('DIST', 'dist/_routes.json missing (run npm run build)');
  if (!distFiles.includes('store-reviews.js')) fail('DIST', 'dist/store-reviews.js missing (run npm run build)');
  console.log(`dist/ safety audit: ${distFiles.length} public files verified`);
} else {
  console.log('dist/ not present yet (run npm run build before deploying)');
}

if (failures > 0) {
  console.error(`\nFAILED with ${failures} issue(s).`);
  process.exit(1);
}
console.log('\nALL STATIC PRE-DEPLOYMENT CHECKS PASSED.');
