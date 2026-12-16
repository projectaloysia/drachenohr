// Run locally with the bundled Node. No network, shell expansion, or key logging.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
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
  ['Drachenohr-0.2.0', '0.2.0', '5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851']
];
// Updating a named MCP server can discard its settings. Only update the
// unmodified, two-line entry created by a known Windows installer.
function stockLegacy(conf) {
  const t = conf.transport;
  if (!conf.enabled || !t || t.type !== 'stdio' || t.args?.length !== 1) return false;
  const stock = releases.some(([dir, version, digest]) => {
    const old = path.join(process.env.LOCALAPPDATA, 'Programs', dir);
    if (!eq(t.command, path.join(old, 'node.exe')) || !eq(t.args[0], path.join(old, 'src', 'server.js')))
      return false;
    const marker = path.join(old, '.installed-' + version);
    const info = fs.lstatSync(marker, {throwIfNoEntry: false});
    return info?.isFile() && info.size === digest.length && fs.lstatSync(old).isDirectory() &&
      fs.readFileSync(marker, 'utf8') === digest;
  });
  if (!stock) return false;
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const text = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
  const group = text.split(/^\s*\[/m).find(section => section.startsWith('mcp_servers.drachenohr]'));
  if (!group || /^\s*\[\s*['"]?mcp_servers['"]?\s*\.\s*['"]?drachenohr['"]?\s*\./m.test(text)) return false;
  const lines = group.trimEnd().split(/\r?\n/).map(x => x.trim());
  return lines.length === 3 && lines[0] === 'mcp_servers.drachenohr]' &&
    /^command = (?:"[^"]*"|'[^']*')$/.test(lines[1]) &&
    /^args = \[(?:"[^"]*"|'[^']*')\]$/.test(lines[2]);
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
    if (info.status !== 0 || stockLegacy(JSON.parse(info.stdout))) {
      if (cli('mcp','add','drachenohr','--',node,server).status !== 0)
        return '注册未完成，请按 Windows 使用说明手动接入。';
      info = get();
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
