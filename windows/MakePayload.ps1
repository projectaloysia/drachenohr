# From a clean Drachensinn source root on Windows x64, after npm run build:
#   pwsh -NoProfile -File windows/Build.ps1
# Input releases and SHA-256 values:
#   https://nodejs.org/en/blog/release/v24.24.0
#   https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
# Always stage into a new directory. Never package developer caches or test profiles.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputPath)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = (Get-Location).ProviderPath
$work = Join-Path $root '.local/v062'
$cache = Join-Path $work 'runtime-cache'
$out = $OutputPath
$version = 'v24.24.0'
$name = "node-$version-win-x64"
$zipHash = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$exeHash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
if (!(Test-Path -LiteralPath (Join-Path $root 'src\server.js') -PathType Leaf)) {
    throw 'Run MakePayload.ps1 from the Drachensinn source directory.'
}
if (Test-Path -LiteralPath $out) {
    throw 'Refusing to mix files with a previous build.'
}
[IO.Directory]::CreateDirectory($cache) | Out-Null
$archive = Join-Path $cache "$name.zip"
$previousCache = Join-Path $root '.local/v061/runtime-cache'
$previous = Join-Path $previousCache "$name.zip"
if (!(Test-Path -LiteralPath $archive) -and (Test-Path -LiteralPath $previous -PathType Leaf) -and
    (Get-FileHash -LiteralPath $previous -Algorithm SHA256).Hash -eq $zipHash) {
    [IO.File]::Copy($previous, $archive)
}
if (!(Test-Path -LiteralPath $archive -PathType Leaf)) {
    $download = Join-Path $cache ([guid]::NewGuid().ToString('N') + '.download')
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$version/$name.zip" -OutFile $download -TimeoutSec 240
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $zipHash) { throw 'Node download SHA-256 mismatch' }
    [IO.File]::Move($download, $archive)
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $zipHash) { throw 'Node archive SHA-256 mismatch' }
$stage = Join-Path $cache ('stage-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($stage) | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    $exe = Join-Path $stage 'node.exe'
    [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry("$name/node.exe"), $exe)
    [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry("$name/LICENSE"), (Join-Path $stage 'NODE-LICENSE.txt'))
} finally { $zip.Dispose() }
if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -ne $exeHash) { throw 'Node binary SHA-256 mismatch' }
$signature = Get-AuthenticodeSignature -LiteralPath $exe
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )CN=OpenJS Foundation(,|$)') {
    throw 'Expected the valid OpenJS Foundation Authenticode signature.'
}

# No recursive copy from a browser profile, build directory or developer tree.
# The two generated files are intentionally ignored by Git.
$generated = @('extension/media.js','extension/MEDIABUNNY-LICENSE.txt')
$tracked = @(git -c core.quotepath=false ls-files)
if ($LASTEXITCODE -ne 0) { throw 'Build from a Git checkout.' }
$sources = @(
    'package.json','package-lock.json','README.md','GUIDE.md','EXPERIMENT.md','DRACHENAUGE.md',
    'plugin.json','.codex-plugin/plugin.json','skills/drachensinn/SKILL.md',
    'skills/drachensinn/references/desktop.md','skills/drachensinn/scripts/receive.mjs',
    'src/bridge.js','src/desktop-video.js','src/native.js','src/pair.js','src/server.js','src/watch.js',
    'demo/demo.css','demo/demo.js','demo/index.html','demo/logo.svg','demo/scenes.webm','demo/server.js',
    'fixtures/01.wav','fixtures/02.wav','fixtures/KEY.md'
) + @($tracked | Where-Object { $_ -cmatch '^extension/[a-z0-9-]+\.(js|html|css|json|svg|png)$' }) + $generated
foreach ($needed in 'extension/manifest.json','extension/encode.js','extension/eye.js','extension/frames.js','extension/watch.js','extension/bili-source.js') {
    if ($needed -cnotin $sources) {throw "Missing app source: $needed"}
}
foreach ($relative in $sources) {
    if ($relative -cnotin $generated -and $relative -cnotin $tracked) {throw "Missing tracked file: $relative"}
    $source = Get-Item -LiteralPath (Join-Path $root $relative)
    if ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link in $relative" }
    if ($relative.StartsWith('extension/') -and !$relative.StartsWith('extension/watch.')) {
        $built = Join-Path $root ('dist/drachensinn/' + $source.Name)
        if (!(Test-Path -LiteralPath $built -PathType Leaf) -or
            (Get-FileHash -LiteralPath $built).Hash -ne (Get-FileHash -LiteralPath $source.FullName).Hash) {
            throw "Missing or stale browser build for $relative. Run npm run build."
        }
    }
    $dest = Join-Path $stage $relative
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
    [IO.File]::Copy($source.FullName, $dest)
}
Push-Location -LiteralPath $stage
try {
    if ((& $exe -p "process.version+' '+process.platform+' '+process.arch") -ne "$version win32 x64") {
        throw 'Unexpected bundled Node version or architecture.'
    }
    # Reuse only the npm download cache. Install a fresh production tree
    # against the current lockfile, without copying the old node_modules.
    $npmCache = Join-Path $previousCache 'npm'
    if (!(Test-Path -LiteralPath (Join-Path $npmCache '_cacache') -PathType Container)) {
        $npmCache = Join-Path $cache 'npm'
    }
    & npm.cmd ci --prefer-offline --omit=dev --ignore-scripts --no-audit --no-fund --no-bin-links --cache $npmCache
    if ($LASTEXITCODE) { throw 'Could not install production packages from package-lock.json' }
    # Lockfile-integrity-checked packages retain their original copyright and license files.
    @'
const fs = require('node:fs');
const path = require('node:path');
const lock = require('./package-lock.json');
const manifest = require('./extension/manifest.json');
const {createHash} = require('node:crypto');
const id = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex')
  .slice(0, 32).replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
if (id !== 'dmmeobmmkhkmmjmjknooaomabkdlhjio' || manifest.version !== '0.6.2' ||
    lock.version !== manifest.version || require('./package.json').version !== manifest.version) {
  throw new Error('Unexpected extension ID or version');
}
const plugin = require('./plugin.json');
const legacy = require('./.codex-plugin/plugin.json');
if (plugin.name !== 'drachensinn' || plugin.version !== manifest.version ||
    plugin.$schema !== 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json' ||
    !plugin.extensions?.['com.openai']?.interface || 'skills' in plugin ||
    legacy.name !== plugin.name || legacy.version !== plugin.version || legacy.skills !== './skills/') {
  throw new Error('Unexpected plugin descriptor, identity, version or skill path');
}
if (!manifest.web_accessible_resources.some(group => group.resources.includes('frames.js') &&
    group.matches?.includes('https://www.bilibili.com/*'))) {
  throw new Error('Missing packaged frames.js access for Bilibili');
}
if (![...manifest.permissions, ...(manifest.optional_permissions || [])].includes('nativeMessaging')) {
  throw new Error('Missing permission for Native Messaging');
}
fs.writeFileSync('native-host.json', JSON.stringify({
  name: 'org.drachenohr.companion',
  description: 'Drachenohr Companion',
  path: 'Drachenohr.NativeHost.exe',
  type: 'stdio',
  allowed_origins: ['chrome-extension://' + id + '/']
}, null, 2));
const media = lock.packages['node_modules/mediabunny'].version;
if (!fs.readFileSync('extension/media.js','utf8').startsWith('// Mediabunny '+media+' ') ||
    !fs.readFileSync('extension/MEDIABUNNY-LICENSE.txt','utf8').startsWith('Mediabunny '+media+' ')) {
  throw new Error('Mediabunny bundle or license mismatch');
}
const lines = [
  'Drachensinn | Third-party software',
  '',
  'Mediabunny '+media+' (MPL-2.0), bundled in extension/media.js.',
  'Source URL and license: extension/MEDIABUNNY-LICENSE.txt',
  '',
  'Node.js ' + process.version + ' for Windows x64, OpenJS Foundation and contributors.',
  'The complete Node.js license and bundled third-party terms are in NODE-LICENSE.txt.',
  'https://nodejs.org/dist/' + process.version + '/node-' + process.version + '-win-x64.zip',
  '',
  'Production dependencies and their licenses',
  'Original notices and complete terms are included at the following relative paths.',
  ''
];
let packages = 0;
for (const [dir, p] of Object.entries(lock.packages)) {
  if (!dir) continue;
  if (p.dev) {
    if (fs.existsSync(dir)) throw new Error('Unexpected development dependency ' + dir);
    continue;
  }
  const pkg = JSON.parse(fs.readFileSync(dir+'/package.json','utf8'));
  const licenses = fs.readdirSync(dir).filter(x=>/^(licen[cs]e|copying|copyright|notice)(\..*)?$/i.test(x));
  if (pkg.version !== p.version || !licenses.length || !p.integrity) throw new Error('Invalid package '+dir);
  lines.push(pkg.name+' '+pkg.version+' ('+p.license+')');
  for (const file of licenses) lines.push('  '+dir+'/'+file);
  packages++;
}
fs.writeFileSync('THIRD-PARTY-NOTICES.txt',lines.join('\r\n')+'\r\n');
const profile = process.env.USERPROFILE;
const prohibited = [profile,process.cwd()].filter(Boolean).flatMap(v=>[v,v.replaceAll('\\','/'),JSON.stringify(v).slice(1,-1)]);
let files=0, bytes=0;
function inspect(dir) {
  for (const e of fs.readdirSync(dir,{withFileTypes:true})) {
    const f = path.join(dir,e.name);
    if (e.isSymbolicLink() || /^(pairing-key|\.env(?:\..*)?|\.npmrc|\.git|\.codex|\.local|config\.toml|codex-status\.txt)$/i.test(e.name)) throw new Error('Unexpected entry '+f);
    if (e.isDirectory()) { inspect(f); continue; }
    if (!e.isFile()) throw new Error('Unexpected entry '+f);
    files++; bytes+=fs.statSync(f).size;
    if (f==='node.exe') continue;
    const data=fs.readFileSync(f);
    if (prohibited.some(v=>data.includes(v))) throw new Error('Absolute build path in '+f);
    if (!f.startsWith('node_modules'+path.sep) && /\.(?:js|mjs|md|html|json|txt)$/i.test(f) &&
        /https?:\/\/(?:chatgpt\.com\/(?:c|share)\/|127\.0\.0\.1:\d+\/[0-9a-f]{36}\/|[^\s/]*(?:bilivideo\.(?:com|cn)|mountaintoys\.cn)(?::\d+)?\/\S+\.m4s\?)/i.test(data.toString('utf8')))
      throw new Error('Unexpected private session or media address in '+f);
  }
}
inspect('.');
console.log(process.version,packages+' packages',files+' files',bytes+' bytes');
'@ | & $exe -
    if ($LASTEXITCODE) { throw 'Third-party notices or payload validation failed' }
    & $exe --input-type=module -e "await import('@modelcontextprotocol/sdk/server/mcp.js'); await import('ws'); await import('zod'); await import('./src/bridge.js'); await import('./src/native.js'); await import('./demo/server.js'); await import('./src/watch.js'); await import('./src/desktop-video.js');" smoke
    if ($LASTEXITCODE) { throw 'Runtime import smoke test failed' }
} finally { Pop-Location }
[IO.Directory]::Move($stage, $out)
Write-Output 'Node.js, production dependencies and offline assets verified.'
