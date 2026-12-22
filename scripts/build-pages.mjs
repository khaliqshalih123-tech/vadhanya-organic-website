// Non-destructive Cloudflare Pages staging build (Zero source files modified or deleted)
// Copies ONLY allowlisted public storefront & admin files into ./dist
// Excludes: oracleJdk-27/, supabase/, functions/ (compiled separately by Pages),
//           *.md, .dev.vars, .env*, wrangler.toml, scripts/, node_modules/,
//           legacy admin/js/demo-data.js, and stray assets/about-us.html.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');

const ALLOW_ROOT_EXT = new Set(['.html']);
const ALLOW_ROOT_FILES = new Set([
  'style.css',
  'cart.js',
  'realtime.js',
  'push-client.js',
  'sw.js',
  'manifest.json',
  'store-catalog.js',
  'store-reviews.js',
  'favicon.png',
  '_headers',
  '_redirects',
  '_routes.json',
  'robots.txt',
  'sitemap.xml'
]);
const EXCLUDE_RELATIVE = new Set([
  'admin/js/demo-data.js',
  'assets/about-us.html',
]);

function copyRecursive(srcDir, dstDir, relBase) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const rel = `${relBase}/${entry.name}`.replace(/\\/g, '/');
    if (EXCLUDE_RELATIVE.has(rel)) {
      console.log(`  skip (excluded): ${rel}`);
      continue;
    }
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(src, dst, rel);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
      fileCount++;
    }
  }
}

let fileCount = 0;
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const ext = path.extname(entry.name).toLowerCase();
  if (ALLOW_ROOT_FILES.has(entry.name) || ALLOW_ROOT_EXT.has(ext)) {
    fs.copyFileSync(path.join(ROOT, entry.name), path.join(DIST, entry.name));
    fileCount++;
  }
}

for (const dirName of ['assets', 'admin']) {
  const src = path.join(ROOT, dirName);
  if (fs.existsSync(src)) {
    copyRecursive(src, path.join(DIST, dirName), dirName);
  }
}

console.log(`Staged ${fileCount} public files into ./dist (zero secrets, SQL, docs, or JDK included).`);
