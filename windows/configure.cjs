// Run locally with the bundled Node. No network, shell expansion, or key logging.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const root = __dirname;
const server = path.join(root, 'src', 'server.js');
const node = process.execPath;
const statusFile = path.join(root, 'codex-status.txt');
const eq = (a, b) => typeof a === 'string' && path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
function run(exe, args) {
  return spawnSync(exe, args, {cwd:root, windowsHide:true, timeout:30000, encoding:'utf8', stdio:['ignore','pipe','pipe']});
}
// Marker files written by the original installers contain their embedded ZIP digest.
const releases = [
  ['Drachenohr', '0.1.0', 'F935CEB43825D830B92B7964A4BC0C8E40A5B07B93113F7EFF5E3B1B6CA3092C'],
  ['Drachenohr-0.2.0', '0.2.0', '5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851'],
  ['Drachenohr-0.2.1', '0.2.1', '6A0A77D550B10E0D627C98E3C2C7C5A2D757EC5C423023C1A1BECDC7A16AB96A'],
  ['Drachenohr-0.3.0', '0.3.0', '29A62BA0853AF94DB7C3FC000329D25BF20C08D2D79B94C2DAEBD93274D6B520'],
  ['Drachenohr-0.4.0', '0.4.0', 'F513F805970CF54502222BDA5474CED3BD4CB26E849EDE03F05E2255429B481B'],
  ['Drachenohr-0.4.1', '0.4.1', 'AD6303FE2E3CE1B5A8E5101DBD6E440800C648B8D0A06320E880DE7628E86511'],
  ['Drachenohr-0.5.0', '0.5.0', '0DD5F7D585BC09C96A4B5923CC039121FFE4D838431F3911C3CDD405444EB9B7'],
  ['Drachenohr-0.5.1', '0.5.1', 'BD5F25D6D139D2ABA46D15CA1B3D628B2079EA71BC8613FE2854E7AD4FBAB95A']
];
// Only migrate an enabled stdio configuration from an official installer.
function stockLegacy(conf) {
  const t = conf.transport;
  if (!conf.enabled || !t || t.type !== 'stdio' || t.args?.length !== 1) return false;
  return releases.some(([dir, version, digest]) => {
    const old = path.join(process.env.LOCALAPPDATA, 'Programs', dir);
    if (!eq(t.command, path.join(old, 'node.exe')) || !eq(t.args[0], path.join(old, 'src', 'server.js')))
      return false;
    const marker = path.join(old, '.installed-' + version);
    const info = fs.lstatSync(marker, {throwIfNoEntry: false});
    return info?.isFile() && info.size === digest.length && fs.lstatSync(old).isDirectory() &&
      fs.readFileSync(marker, 'utf8') === digest;
  });
}

// "mcp add" replaces the table and can discard comments. Only replace the two
// verified path literals, preserving every other byte, including line endings.
function migrateText(text, transport) {
  const lines = text.split(/(\r?\n)/);
  let active = false, found = false;
  const seen = new Set();
  for (const [i,line] of lines.entries()) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (/^\s*\[/.test(line)) {
      active = /^\s*\[mcp_servers\.drachenohr\]\s*(#.*)?$/.test(line);
      if (active) {
        if (found) return;
        found = true;
      } else if (/^\s*\[+\s*['"]?mcp_servers['"]?\s*\.\s*['"]?drachenohr['"]?\s*[.\]]/.test(line)) return;
      continue;
    }
    if (!active) continue;
    const command = /^(\s*command\s*=\s*)('[^']*'|"(?:[^"\\]|\\.)*")(\s*(?:#.*)?)$/.exec(line);
    const args = /^(\s*args\s*=\s*\[\s*)('[^']*'|"(?:[^"\\]|\\.)*")(\s*\]\s*(?:#.*)?)$/.exec(line);
    if (!command && !args) return;
    const name = command ? 'command' : 'args';
    if (seen.has(name)) return;
    seen.add(name);
    const [, before, literal, after] = command || args;
    const oldPath = literal.startsWith("'") ? literal.slice(1,-1) : JSON.parse(literal);
    if (!eq(oldPath,command ? transport.command : transport.args[0])) return;
    const nextPath = command ? node : server;
    const next = literal.startsWith("'") && !nextPath.includes("'") ? "'" + nextPath + "'" : JSON.stringify(nextPath);
    lines[i] = before + next + after;
  }
  if (seen.size === 2) return lines.join('');
}
function replaceUnchanged(file, original, replacement) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, replacement, {flag:'wx',mode:0o600});
  try {
    if (!fs.lstatSync(file).isFile() || !fs.readFileSync(file).equals(original))
      throw new Error('Configuration changed during setup');
    fs.renameSync(temp,file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
function migrate(conf, get) {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const file = path.join(home,'config.toml');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) return;
  const original = fs.readFileSync(file);
  const text = original.toString('utf8');
  if (!Buffer.from(text).equals(original)) return;
  const changed = migrateText(text,conf.transport);
  if (!changed) return;
  const updated = Buffer.from(changed);
  replaceUnchanged(file,original,updated);
  try {
    const info = get();
    const next = info.status === 0 && JSON.parse(info.stdout);
    if (next.enabled && eq(next.transport.command,node) &&
        next.transport.args?.length === 1 && eq(next.transport.args[0],server)) return info;
  } catch { /* Restore only if the file has not changed again. */ }
  replaceUnchanged(file,updated,original);
  throw new Error('Migration verification failed');
}
function* candidates() {
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const dir = path.join(local, 'OpenAI', 'Codex', 'bin');
    try {
      const apps = fs.readdirSync(dir).map(id => path.join(dir, id, 'codex.exe')).filter(p => fs.existsSync(p));
      apps.sort((a,b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      for (const p of apps) yield [p];
    } catch {}
  }
  const dirs = [...(process.env.PATH || '').split(';'), path.join(os.homedir(), '.local', 'bin')];
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'));
  for (let dir of dirs) {
    dir = dir.replace(/^"|"$/g,'');
    if (!/^[a-z]:[\\/]/i.test(dir)) continue;
    const exe = path.join(dir, 'codex.exe');
    const js = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(exe)) yield [exe];
    if (fs.existsSync(js)) yield [node, js];
  }
}
function configure() {
  if (process.argv.includes('--skip-codex')) return '已跳过 Codex 配置。手动接入请看 Windows 使用说明。';
  for (const [exe, ...first] of candidates()) {
    const cli = (...args) => run(exe, [...first, ...args]);
    const version = cli('--version');
    if (version.status !== 0 || !/codex[- ]cli/i.test(version.stdout)) continue;
    const get = () => cli('mcp','get','drachenohr','--json');
    let info = get();
    if (info.status !== 0 && !/No MCP server named ['"]?drachenohr['"]? found/i.test(info.stderr || ''))
      return '无法读取 Codex 配置。请查看 Windows 使用说明。';
    if (info.status !== 0) {
      if (cli('mcp','add','drachenohr','--',node,server).status !== 0)
        return '注册未完成，请按 Windows 使用说明手动接入。';
      info = get();
    } else {
      const prior = JSON.parse(info.stdout);
      if (stockLegacy(prior)) info = migrate(prior,get) || info;
    }
    if (info.status !== 0) return '请在 Codex 设置中检查 drachenohr 服务。';
    const conf = JSON.parse(info.stdout);
    const t = conf.transport;
    if (!t || !eq(t.command,node) || t.args?.length !== 1 || !eq(t.args[0],server))
      return '已有其他同名配置，已保留。请查看 Windows 使用说明。';
    if (conf.enabled === false) return '请在 Codex 设置中启用 drachenohr 服务。';
    return 'Codex 已接入，请在新会话中使用。';
  }
  return '未找到 Codex，可直接使用浏览器扩展。';
}
let status;
try { status = configure(); }
catch { status = '请在 Codex 设置中检查 drachenohr 服务。'; }
fs.writeFileSync(statusFile, status + '\r\n');
process.exitCode = status.startsWith('Codex 已接入') || process.argv.includes('--skip-codex') ? 0 : 3;
