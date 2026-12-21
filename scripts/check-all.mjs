// Safe read-only pre-deployment static checker (syntax, asset casing, UPI safety, secrets)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
let failures = 0;

function walk(dir, filter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, filter));
    else if (filter(p)) out.push(p);
  }
  return out;
}

// 1. Classic JS syntax check
const classicJs = [path.join(ROOT, 'cart.js'), path.join(ROOT, 'realtime.js'), path.join(ROOT, 'store-catalog.js'), ...walk(path.join(ROOT, 'admin', 'js'), p => p.endsWith('.js'))];
for (const f of classicJs) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(`FAIL JS: ${f}\n${r.stderr}`); failures++; }
}
console.log(`Classic JS syntax: ${classicJs.length} checked`);

// 2. Functions ESM syntax check
const fnJs = walk(path.join(ROOT, 'functions'), p => p.endsWith('.js'));
for (const f of fnJs) {
  const src = fs.readFileSync(f, 'utf8');
  const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: src, encoding: 'utf8' });
  if (r.status !== 0) { console.error(`FAIL ESM: ${f}\n${r.stderr}`); failures++; }
}
console.log(`Functions ESM syntax: ${fnJs.length} checked`);

// 3. Asset casing check across root HTML + style.css + cart.js
const assetsDir = path.join(ROOT, 'assets');
const exactAssets = new Set(fs.readdirSync(assetsDir));
const lowerAssets = new Map([...exactAssets].map(n => [n.toLowerCase(), n]));
const assetPat = /assets\/([^"')>\r\n]+?\.(?:webp|png|jpg|jpeg|svg|mp4|gif|ico))/gi;
const htmlFiles = fs.readdirSync(ROOT).filter(n => n.endsWith('.html')).map(n => path.join(ROOT, n));
for (const f of [...htmlFiles, path.join(ROOT, 'style.css'), path.join(ROOT, 'cart.js')]) {
  const noComments = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = assetPat.exec(noComments)) !== null) {
    const ref = m[1].replace(/%20/g, ' ');
    if (!exactAssets.has(ref)) {
      const hint = lowerAssets.has(ref.toLowerCase()) ? ` (disk casing: ${lowerAssets.get(ref.toLowerCase())})` : ' (MISSING)';
      console.error(`FAIL ASSET: ${path.basename(f)} -> assets/${ref}${hint}`);
      failures++;
    }
  }
}
console.log(`Asset casing & existence: ${htmlFiles.length} HTML + CSS/JS checked`);

// 4. Hardcoded vadhanya@upi check in active root HTML/JS
for (const f of [...htmlFiles, path.join(ROOT, 'cart.js')]) {
  if (/vadhanya@upi/i.test(fs.readFileSync(f, 'utf8'))) {
    console.error(`FAIL UPI: hardcoded vadhanya@upi found in ${path.basename(f)}`);
    failures++;
  }
}

// 5. Secret check in deployable files
const secretPat = /eyJ[A-Za-z0-9_-]{25,}|sbp_[A-Za-z0-9]{20,}|sk_live_|rzp_live_/;
for (const f of [...htmlFiles, ...classicJs, ...fnJs]) {
  if (secretPat.test(fs.readFileSync(f, 'utf8'))) {
    console.error(`FAIL SECRET: potential secret pattern in ${path.relative(ROOT, f)}`);
    failures++;
  }
}

if (failures > 0) {
  console.error(`\nFAILED with ${failures} issue(s).`);
  process.exit(1);
}
console.log('\nALL STATIC PRE-DEPLOYMENT CHECKS PASSED.');
