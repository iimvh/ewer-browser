// Publish the newest Windows release to the product page. Checks that the release names
// neither this account nor this project folder, then writes site/downloads (the release ZIP,
// an extension-only ZIP and SHA256SUMS.txt) and site/release.json. Safe to run again.
// Usage: node site-release.mjs [release.zip]   (default: newest ZIP in target\dist)
//        node site-release.mjs --scan <file>...  (only search files or ZIPs for local names)
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, readdir, readFile, rename, stat, writeFile} from 'node:fs/promises';
import {homedir, hostname, userInfo} from 'node:os';
import {basename, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateRawSync} from 'node:zlib';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const dist = join(root, 'target', 'dist');
const site = join(root, 'site');
// The extension's native host name is public and fixed: renaming it breaks installations.
// It is left out of the account-name search only, and the number of places is printed.
const hostName = 'dev.hackid.ewer_browser';

const git = key => { try { return execFileSync('git', ['config', key], {cwd: root, encoding: 'utf8'}).trim(); } catch { return ''; } };
const spellings = path => {
  const noDrive = path.replace(/^[a-z]:[\\/]/i, '');
  return [path, noDrive].flatMap(p => ['\\', '/', '\\\\'].map(slash => p.split(/[\\/]+/).join(slash)));
};
const needles = [
  ['account name', [userInfo().username]],
  ['profile folder', spellings(homedir())],
  ['project folder', spellings(root)],
  ['computer name', [hostname()]],
  ['git identity', [git('user.name'), git('user.email')]]
].flatMap(([label, values]) => [...new Set(values.filter(Boolean))].map(value => ({label, value})));

// Bytes as a lower-case string with one character per byte, so a search ignores case.
const fold = bytes => bytes.toString('latin1').toLowerCase();
const encodings = value => {
  const wide = Buffer.from(value, 'utf16le');
  return [['UTF-8', fold(Buffer.from(value))], ['UTF-16LE', fold(wide)], ['UTF-16BE', fold(Buffer.from(wide).swap16())]];
};
let hostNames = 0;
function find(where, bytes, labels = needles) {
  const text = fold(bytes);
  let masked = text;
  for (const [, form] of encodings(hostName)) {
    const parts = masked.split(form);
    hostNames += parts.length - 1;
    masked = parts.join('\0'.repeat(form.length));
  }
  return labels.flatMap(({label, value}) => encodings(value).flatMap(([encoding, form]) => {
    const at = (label === 'account name' ? masked : text).indexOf(form);
    return at < 0 ? [] : [`${where}: ${label} "${value}" (${encoding}) at byte ${at}`];
  }));
}

// The entries of a ZIP without ZIP64, which a release of a few megabytes never needs.
function unzip(zip) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06'));
  if (end < 0) throw Error('Not a ZIP file.');
  let at = zip.readUInt32LE(end + 16);
  return Array.from({length: zip.readUInt16LE(end + 10)}, () => {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw Error('Damaged ZIP directory.');
    const method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), local = zip.readUInt32LE(at + 42);
    const nameLength = zip.readUInt16LE(at + 28);
    const length = 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const header = Buffer.from(zip.subarray(at, at + length));
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw Error('Unsupported ZIP compression.');
    at += length;
    return {name: header.toString('utf8', 46, 46 + nameLength).replaceAll('\\', '/'), header, packed,
      localExtra: zip.subarray(local + 30, start), data: method ? inflateRawSync(packed) : packed};
  });
}

// A new ZIP that reuses the compressed bytes and dates of the given entries.
function rezip(entries) {
  const files = [], directory = [];
  let offset = 0;
  for (const {name, header, packed} of entries) {
    const path = Buffer.from(name);
    // Shared by both headers: version, flags, method, time, date, CRC and the two sizes.
    const common = Buffer.from(header.subarray(6, 28));
    common.writeUInt16LE(common.readUInt16LE(2) & ~8, 2); // The sizes are in the header.
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    common.copy(local, 4);
    local.writeUInt16LE(path.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    common.copy(central, 6);
    central.writeUInt16LE(path.length, 28);
    central.writeUInt32LE(offset, 42);
    files.push(local, path, packed);
    directory.push(central, path);
    offset += local.length + path.length + packed.length;
  }
  const table = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(table.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, table, end]);
}

// Searches a file. For a ZIP: every unpacked entry, every entry name and header, and the
// whole archive for the paths. Compressed bytes match a short name by chance.
export function scan(file, bytes) {
  if (!bytes.subarray(0, 4).equals(Buffer.from('PK\x03\x04'))) return find(file, bytes);
  return [
    ...find(file, bytes, needles.filter(n => /folder/.test(n.label))),
    ...unzip(bytes).flatMap(e => [...find(`${file}!${e.name} (header)`, Buffer.concat([e.header, e.localExtra])),
      ...find(`${file}!${e.name}`, e.data)])
  ];
}

function report(leaks) {
  console.log('searched for', needles.map(n => n.value).join(' | '));
  console.log(`native host name ${hostName} found in ${hostNames} places (not counted as the account name)`);
  if (leaks.length) throw Error('Local names found:\n' + leaks.join('\n'));
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Write beside the target, then rename, so a stopped run never leaves half a file.
async function publish(path, content) {
  await writeFile(path + '.tmp', content);
  await rename(path + '.tmp', path);
}

async function newestRelease() {
  const names = (await readdir(dist).catch(() => [])).filter(n => /^ewer-browser-windows-x64-.+\.zip$/.test(n));
  const dated = await Promise.all(names.map(async n => ({path: join(dist, n), time: (await stat(join(dist, n))).mtimeMs})));
  if (!dated.length) throw Error('No release in target\\dist. Run package.ps1 first.');
  return dated.sort((a, b) => b.time - a.time)[0].path;
}

async function main(args) {
  if (args[0] === '--scan') {
    const files = args.slice(1);
    const leaks = (await Promise.all(files.map(async f => scan(basename(f), await readFile(f))))).flat();
    report(leaks);
    console.log('PASS no local names in', files.length, 'file(s)');
    return;
  }
  const source = args[0] ? resolve(args[0]) : await newestRelease();
  const zip = await readFile(source);
  const recorded = (await readFile(source + '.sha256', 'utf8')).split(/\s+/)[0].toLowerCase();
  if (recorded !== sha256(zip)) throw Error(source + ' does not match its .sha256 file.');
  const entries = unzip(zip);
  const manifestEntry = entries.find(e => e.name === 'extension/manifest.json');
  if (!manifestEntry || !entries.some(e => e.name === 'ewer-browser.exe')) throw Error(source + ' is not a complete release.');
  const manifest = JSON.parse(manifestEntry.data.toString('utf8'));
  // manifest.json sits at the top, so the extracted folder is the one to load in Chrome.
  const extension = rezip(entries.filter(e => e.name.startsWith('extension/') && !e.name.endsWith('/'))
    .map(e => ({...e, name: e.name.slice('extension/'.length)})));
  const downloads = {windows: ['ewer-browser-windows-x64.zip', zip], extension: ['ewer-browser-extension.zip', extension]};
  report(Object.values(downloads).flatMap(([name, bytes]) => scan(name, bytes)));

  await mkdir(join(site, 'downloads'), {recursive: true});
  const release = {version: manifest.version, minimumChromeVersion: manifest.minimum_chrome_version,
    build: basename(source, '.zip').split('-').at(-1), files: {}};
  for (const [kind, [name, bytes]] of Object.entries(downloads)) {
    await publish(join(site, 'downloads', name), bytes);
    release.files[kind] = {name, size: bytes.length, sha256: sha256(bytes)};
  }
  await publish(join(site, 'downloads', 'SHA256SUMS.txt'),
    Object.values(release.files).map(f => `${f.sha256}  ${f.name}\n`).join(''));
  await publish(join(site, 'release.json'), JSON.stringify(release, null, 2) + '\n');
  console.log('published', basename(source));
  for (const file of Object.values(release.files)) console.log(file.name, file.size, 'bytes', file.sha256);
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
