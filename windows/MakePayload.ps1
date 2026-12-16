# From a clean Drachenohr source root on Windows x64, with npm.cmd on PATH:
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
$work = Join-Path $root '.local/v050'
$cache = Join-Path $work 'runtime-cache'
$out = $OutputPath
$version = 'v24.24.0'
$name = "node-$version-win-x64"
$zipHash = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$exeHash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
if (!(Test-Path -LiteralPath (Join-Path $root 'src\server.js') -PathType Leaf)) {
    throw 'Run MakePayload.ps1 from the Drachenohr source directory.'
}
if (Test-Path -LiteralPath $out) {
    throw 'Refusing to mix files with a previous build.'
}
[IO.Directory]::CreateDirectory($cache) | Out-Null
$archive = Join-Path $cache "$name.zip"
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

# Limit app files to the named release directories under source control.
$tracked = @(git -c core.quotepath=false ls-files -- extension src demo)
if ($LASTEXITCODE -ne 0 -or 'extension/manifest.json' -notin $tracked -or 'extension/duration.js' -notin $tracked -or
    'extension/timeline.js' -notin $tracked -or 'src/watch.js' -notin $tracked -or
    'extension/bili-source.js' -notin $tracked -or 'extension/session.js' -notin $tracked -or 'extension/selection.js' -notin $tracked -or 'src/native.js' -notin $tracked) {
    throw 'Build from a v0.5.0 checkout with the app sources in the Git index.'
}
$sources = @(
    'package.json','package-lock.json','README.md','GUIDE.md','EXPERIMENT.md',
    'fixtures/01.wav','fixtures/02.wav','fixtures/KEY.md'
) + $tracked
foreach ($relative in $sources) {
    $source = Get-Item -LiteralPath (Join-Path $root $relative)
    if ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link in $relative" }
    $dest = Join-Path $stage $relative
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
    [IO.File]::Copy($source.FullName, $dest)
}
Push-Location -LiteralPath $stage
try {
    if ((& $exe -p "process.version+' '+process.platform+' '+process.arch") -ne "$version win32 x64") {
        throw 'Unexpected bundled Node version or architecture.'
    }
    $npmCache = Join-Path $cache 'npm'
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
if (id !== 'dmmeobmmkhkmmjmjknooaomabkdlhjio' || manifest.version !== '0.5.0' ||
    lock.version !== manifest.version || require('./package.json').version !== manifest.version) {
  throw new Error('Unexpected extension ID or version');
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
const lines = [
  'Drachenohr | Third-party software',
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
    if (e.isSymbolicLink() || /^(pairing-key|\.env|\.npmrc|\.git|\.codex)$/i.test(e.name)) throw new Error('Unexpected entry '+f);
    if (e.isDirectory()) { inspect(f); continue; }
    if (!e.isFile()) throw new Error('Unexpected entry '+f);
    files++; bytes+=fs.statSync(f).size;
    if (f==='node.exe') continue;
    const data=fs.readFileSync(f);
    if (prohibited.some(v=>data.includes(v))) throw new Error('Absolute build path in '+f);
  }
}
inspect('.');
console.log(process.version,packages+' packages',files+' files',bytes+' bytes');
'@ | & $exe -
    if ($LASTEXITCODE) { throw 'Third-party notices or payload validation failed' }
    & $exe --input-type=module -e "await import('@modelcontextprotocol/sdk/server/mcp.js'); await import('ws'); await import('zod'); await import('./src/bridge.js'); await import('./src/native.js'); await import('./demo/server.js'); await import('./src/watch.js');" smoke
    if ($LASTEXITCODE) { throw 'Runtime import smoke test failed' }
} finally { Pop-Location }
[IO.Directory]::Move($stage, $out)
Write-Output 'Node.js, production dependencies and offline assets verified.'
