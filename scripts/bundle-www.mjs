import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const rootDir = path.resolve(import.meta.dirname, '..');
const packNative = process.argv.includes('--pack-native');

const INCLUDE_FILES = [
  'index.html',
  'fonts.css',
  'styles.css',
  'auth.css',
  'overrides.css',
  'themes.css',
  'app.js',
  'app-config.js',
  'icon.svg',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png',
  'og-image.png',
  'manifest.webmanifest',
  'sw.js',
  'version.json',
];

const INCLUDE_DIRS = ['fonts', 'css', 'js', 'assets'];

function walkDir(dirAbs, baseRel) {
  if (!fs.existsSync(dirAbs)) return [];
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  const out = [];
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    if (ent.name === 'pet-studio.js' || ent.name === 'pet-studio.css') continue;
    const abs = path.join(dirAbs, ent.name);
    const rel = `${baseRel}/${ent.name}`;
    if (ent.isDirectory()) {
      out.push(...walkDir(abs, rel));
    } else if (ent.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

function collectWebFiles() {
  const list = [];
  for (const file of INCLUDE_FILES) {
    const abs = path.join(rootDir, file);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      list.push({ abs, rel: file });
    }
  }
  for (const dir of INCLUDE_DIRS) {
    list.push(...walkDir(path.join(rootDir, dir), dir));
  }
  list.sort((a, b) => a.rel.localeCompare(b.rel));
  return list;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.rel.replace(/\\/g, '/'), 'utf8');
    const raw = fs.readFileSync(entry.abs);
    const compressed = zlib.deflateRawSync(raw);
    const useDeflate = compressed.length < raw.length;
    const dataBuf = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const files = collectWebFiles();
const versionInfo = JSON.parse(fs.readFileSync(path.join(rootDir, 'version.json'), 'utf8'));
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
if (!indexHtml.includes(`window.WHISPER_VERSION = '${versionInfo.version}'`)) {
  throw new Error(`index.html WHISPER_VERSION does not match version.json (${versionInfo.version})`);
}
const manifest = {
  version: versionInfo.version,
  generatedAt: new Date().toISOString(),
  files: {},
};

for (const f of files) {
  const bytes = fs.readFileSync(f.abs);
  manifest.files[f.rel] = {
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
  };
}

const manifestPath = path.join(rootDir, 'web-manifest.json');
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Wrote web-manifest.json (${files.length} files, v${manifest.version})`);

if (packNative) {
  const allWithManifest = [...files, { abs: manifestPath, rel: 'web-manifest.json' }];

  const androidAssetsDir = path.join(rootDir, 'native/android/app/src/main/assets/www');
  fs.rmSync(androidAssetsDir, { recursive: true, force: true });
  for (const f of allWithManifest) {
    const dest = path.join(androidAssetsDir, f.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.abs, dest);
  }
  console.log(`Packed Android assets/www (${allWithManifest.length} files)`);

  const windowsZipPath = path.join(rootDir, 'native/windows/www-bundle.zip');
  fs.mkdirSync(path.dirname(windowsZipPath), { recursive: true });
  fs.writeFileSync(windowsZipPath, buildZip(allWithManifest));
  console.log(`Packed Windows www-bundle.zip (${(fs.statSync(windowsZipPath).size / 1024).toFixed(1)} KB)`);
}
