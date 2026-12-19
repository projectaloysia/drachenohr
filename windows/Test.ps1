# PowerShell 7 smoke test. Never run the installation entry point or touch HKCU.
[CmdletBinding()]
param([string]$Installer = '.local\v062\release\drachensinn-companion-0.6.2-windows-x64.exe')
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Get-Item -LiteralPath $Installer).FullName))
if ($assembly.GetName().Version -ne [version]'0.6.2.0') {throw 'Installer version mismatch'}
$unpack = $assembly.GetType('Setup').GetMethod('Unpack',[Reflection.BindingFlags]'NonPublic,Static')
$dir = Join-Path (Get-Location).ProviderPath ('.local\v062\测试 ' + [guid]::NewGuid().ToString('N').Substring(0,8))
[string]$browser = Join-Path $dir 'Browser'
[string]$companion = Join-Path $dir 'Companion'
[IO.Directory]::CreateDirectory($dir) | Out-Null
$unpack.Invoke($null,@($browser,$false,$false))
$unpack.Invoke($null,@($browser,$true,$false))
if ((Get-ChildItem -LiteralPath $browser -Force | Where-Object { $_.Name -ne 'extension' })) {throw 'Browser payload contains extra files'}
$unpack.Invoke($null,@($companion,$false,$true))
$unpack.Invoke($null,@($companion,$true,$true))
$files = @(Get-ChildItem -LiteralPath 'dist/drachensinn' -File)
foreach ($name in 'manifest.json','media.js','MEDIABUNNY-LICENSE.txt','encode.js','eye.js','frames.js') {
    if ($name -cnotin $files.Name) {throw "Missing browser build output $name"}
}
if (@(Get-ChildItem -LiteralPath "$browser\extension" -Force -Recurse).Count -ne $files.Count) {
    throw 'Unexpected Browser files'
}
foreach($file in $files) {
    $hash = (Get-FileHash -LiteralPath $file.FullName).Hash
    foreach($mode in $browser,$companion) {
        if ((Get-FileHash -LiteralPath "$mode\extension\$($file.Name)").Hash -ne $hash) {
            throw "Extension file mismatch $($file.Name)"
        }
    }
}
foreach ($file in 'src/server.js','src/desktop-video.js','extension/watch.js','extension/watch.css','extension/watch.html',
                  'plugin.json','.codex-plugin/plugin.json','skills/drachensinn/SKILL.md',
                  'skills/drachensinn/references/desktop.md','skills/drachensinn/scripts/receive.mjs') {
    if ((Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath "$companion\$file").Hash) {
        throw "Companion file mismatch $file"
    }
}
foreach ($extra in 'dist','tests','.codex','.local','node_modules/esbuild','node_modules/mediabunny','node_modules/playwright-core') {
    if (Test-Path -LiteralPath "$companion\$extra") {throw "Unexpected payload: $extra"}
}
if ([Reflection.AssemblyName]::GetAssemblyName("$companion\Drachensinn.exe").Version -ne [version]'0.6.2.0') {
    throw 'Panel version mismatch'
}
$hostManifest = Get-Content -Raw -LiteralPath "$companion\native-host.json" | ConvertFrom-Json
if ($hostManifest.name -cne 'org.drachenohr.companion' -or $hostManifest.type -cne 'stdio' -or
    $hostManifest.allowed_origins.Count -ne 1 -or $hostManifest.allowed_origins[0] -cne 'chrome-extension://dmmeobmmkhkmmjmjknooaomabkdlhjio/' -or
    $hostManifest.path -cne 'Drachenohr.NativeHost.exe' -or !(Test-Path -LiteralPath (Join-Path $companion $hostManifest.path))) {throw 'Invalid Native Messaging host manifest'}
Push-Location -LiteralPath $companion
try {
    & .\node.exe --input-type=module -e "import assert from 'node:assert/strict'; import { DURATIONS, DEFAULT_SECONDS } from './extension/duration.js'; assert.deepEqual(DURATIONS,[5,15,30,60,120,180,300]); assert.equal(DEFAULT_SECONDS,30);"
    if ($LASTEXITCODE) {throw 'Unexpected duration presets in the packaged extension.'}
    @'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partition,snapshot } from './extension/timeline.js';
import { ClipBuffer } from './extension/buffer.js';
import { watchAssets } from './src/watch.js';
import { reconstruct } from './skills/drachensinn/scripts/receive.mjs';
const plugin = JSON.parse(readFileSync('plugin.json','utf8'));
const legacy = JSON.parse(readFileSync('.codex-plugin/plugin.json','utf8'));
assert.equal(plugin.version,'0.6.2');
assert.ok(plugin.extensions['com.openai'].interface);
assert.ok(!('skills' in plugin));
assert.equal(legacy.version,plugin.version);
assert.equal(legacy.skills,'./skills/');
assert.equal(typeof reconstruct, 'function');
const assets = watchAssets({ demo: true });
assert.match(assets.get('')[1].toString(), /data-drachenauge/);
for (const name of ['media.js','encode.js','eye.js','frames.js']) assert.ok(assets.get(name)[1].length);
const clips=partition(65480);
assert.equal(clips.length,7);
assert.equal(clips.at(-1).end,65480);
assert.equal(snapshot(new Float32Array(16000*9),clips[0]).length,288044);
const ring = new ClipBuffer(300);
ring.push(new Float32Array(24000), 1500);
assert.equal(ring.extract(1).range.durationMs, 1000);
assert.equal(ring.extract().range.durationMs, 1500);
assert.equal(ring.latest(), null);
'@ | & .\node.exe --input-type=module -
    if ($LASTEXITCODE) {throw 'Missing or invalid packaged media support.'}
} finally { Pop-Location }
$marker010 = 'F935CEB43825D830B92B7964A4BC0C8E40A5B07B93113F7EFF5E3B1B6CA3092C'
$marker020 = '5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851'
$marker021 = '6A0A77D550B10E0D627C98E3C2C7C5A2D757EC5C423023C1A1BECDC7A16AB96A'
$marker030 = '29A62BA0853AF94DB7C3FC000329D25BF20C08D2D79B94C2DAEBD93274D6B520'
$marker040 = 'F513F805970CF54502222BDA5474CED3BD4CB26E849EDE03F05E2255429B481B'
$marker041 = 'AD6303FE2E3CE1B5A8E5101DBD6E440800C648B8D0A06320E880DE7628E86511'
$marker050 = '0DD5F7D585BC09C96A4B5923CC039121FFE4D838431F3911C3CDD405444EB9B7'
$marker051 = 'BD5F25D6D139D2ABA46D15CA1B3D628B2079EA71BC8613FE2854E7AD4FBAB95A'
$markers = @{'0.1.0'=$marker010; '0.2.0'=$marker020; '0.2.1'=$marker021; '0.3.0'=$marker030; '0.4.0'=$marker040; '0.4.1'=$marker041; '0.5.0'=$marker050; '0.5.1'=$marker051}
# Test the registration migration predicate using paths inside the temporary
# directory. No RegistryKey is opened by this test.
$upgrade = $assembly.GetType('ChromeHost').GetMethod('CanUpgrade',[Reflection.BindingFlags]'NonPublic,Static')
foreach ($version in ($markers.Keys | Sort-Object)) {
    if ($version -eq '0.1.0') {continue}
    [string]$oldHost = Join-Path $dir "Drachenohr-$version"
    [IO.Directory]::CreateDirectory($oldHost) | Out-Null
    [string]$oldManifest = "$oldHost\native-host.json"
    Copy-Item -LiteralPath "$companion\native-host.json" -Destination $oldManifest
    if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted unmarked host'}
    [IO.File]::WriteAllText("$oldHost\.installed-$version",$marker010)
    if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted wrong host marker'}
    [IO.File]::WriteAllText("$oldHost\.installed-$version",$markers[$version])
    if (!$upgrade.Invoke($null,@($oldManifest,$companion))) {throw "Did not recognize stock $version registration"}
    if ($upgrade.Invoke($null,@("$dir\foreign\native-host.json",$companion))) {throw 'Accepted unrelated host'}
    [IO.File]::AppendAllText($oldManifest,' ')
    if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted customized host manifest'}
}
Write-Output '0.2.0 through 0.5.1 host migration checks passed without accessing HKCU.'
$cli = Get-Command codex.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
$save = @{}
foreach($name in 'USERPROFILE','HOME','LOCALAPPDATA','APPDATA','PATH','CODEX_HOME','TEMP','TMP') {
    $save[$name] = [Environment]::GetEnvironmentVariable($name)
}
$profileDir = Join-Path $dir 'profile #1'
function Assert-CompanionExit([int]$expected) {
    & "$companion\node.exe" "$companion\configure.cjs" @args
    if ($LASTEXITCODE -ne $expected) { throw "Expected configure exit $expected but got $LASTEXITCODE" }
}
try {
    $env:USERPROFILE=$env:HOME=$env:LOCALAPPDATA=$env:APPDATA=$profileDir
    $env:TEMP=$env:TMP=Join-Path $dir 'temp'
    $env:CODEX_HOME=Join-Path $profileDir '.codex'
    $env:PATH=''
    [IO.Directory]::CreateDirectory($profileDir) | Out-Null
    [IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
    Push-Location -LiteralPath $companion
    try {
        @'
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const probe = createServer().listen(0, '127.0.0.1');
await once(probe,'listening');
const port = probe.address().port;
await new Promise(done => probe.close(done));
const client = new Client({name:'package-test', version:'0.6.2'});
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args:['src/server.js'],
    env:{USERPROFILE:process.env.USERPROFILE, HOME:process.env.HOME, DRACHENOHR_PORT:String(port)}
  }));
  assert.equal(client.getServerVersion().version,'0.6.2');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t=>t.name).sort(), ['hear_latest','watch_bilibili']);
  const denied = await client.callTool({name:'hear_latest',arguments:{}});
  assert.equal(denied.isError,true);
  assert.match(denied.content[0].text,/Drachenauge WebM/);
  const link = await client.callTool({name:'watch_bilibili',
    arguments:{url:'https://www.bilibili.com/video/BV1XAULzKEse/'}});
  assert.equal(JSON.parse(link.content[0].text).state,'needs_page_clip');
} finally { await client.close(); }
'@ | & .\node.exe --input-type=module -
        if ($LASTEXITCODE) {throw 'Packaged MCP check failed.'}
    } finally {Pop-Location}
    Assert-CompanionExit 3
    Assert-CompanionExit 0 '--skip-codex'
    if ((Test-Path -LiteralPath "$profileDir\.drachenohr") -or (Test-Path -LiteralPath $env:CODEX_HOME)) {throw 'Unexpected settings created'}
    Write-Output 'Extraction, repeat verification, manifest, missing Codex and skip mode passed.'
    if ($cli) {
        $env:PATH=Split-Path -Parent $cli
        $config = Join-Path $env:CODEX_HOME 'config.toml'
        [IO.Directory]::CreateDirectory($env:CODEX_HOME) | Out-Null
        if ($env:CODEX_HOME -ne "$profileDir\.codex") {throw 'Not isolated.'}
        Write-Output 'Testing Codex registration in the isolated temporary profile only.'
        Assert-CompanionExit 0
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 0
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed existing registration'}
        foreach ($version in ($markers.Keys | Sort-Object)) {
            $legacy = if ($version -eq '0.1.0') { "$profileDir\Programs\Drachenohr" } else { "$profileDir\Programs\Drachenohr-$version" }
            $marker = $markers[$version]
            [IO.Directory]::CreateDirectory($legacy) | Out-Null
            & $cli mcp add drachenohr -- "$legacy\node.exe" "$legacy\src\server.js" | Out-Null
            if ($LASTEXITCODE) {throw 'Cannot prepare legacy registration.'}
            Assert-CompanionExit 3
            [IO.File]::WriteAllText("$legacy\.installed-$version",('0' * 64))
            Assert-CompanionExit 3
            [IO.File]::WriteAllText("$legacy\.installed-$version",$marker)
            $default = [IO.File]::ReadAllBytes($config)
            foreach ($extra in 'enabled = false','tool_timeout_sec = 37',"[mcp_servers.drachenohr.env]`nEXAMPLE = 'custom'") {
                Add-Content -LiteralPath $config -Value $extra
                $hash=(Get-FileHash -LiteralPath $config).Hash
                Assert-CompanionExit 3
                if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customized legacy configuration'}
                [IO.File]::WriteAllBytes($config,$default)
            }
            Assert-CompanionExit 0
            $latest = & $cli mcp get drachenohr --json | ConvertFrom-Json
            if ($latest.transport.command -ne "$companion\node.exe" -or $latest.transport.args[0] -ne "$companion\src\server.js") {throw "Migration failed from $version."}
            # Command uses a literal path with a '#' and args uses a quoted path.
            # Preserve inline, standalone and trailing comments and another table.
            $oldArg = ConvertTo-Json -InputObject "$legacy\src\server.js" -Compress
            $newArg = ConvertTo-Json -InputObject "$companion\src\server.js" -Compress
            $commented = @(
                '# Begin custom Codex section'
                '[mcp_servers.drachenohr]  # 保持可读'
                ''
                "command = '$legacy\node.exe'  # executable"
                '# Arbitrary comment before args'
                "args = [$oldArg] # run"
                ''
                '# End custom Codex section'
                ''
                '[mcp_servers.another]'
                "command = 'node' # unrelated"
            ) -join [Environment]::NewLine
            $expected = $commented.Replace("$legacy\node.exe","$companion\node.exe").Replace($oldArg,$newArg)
            [IO.File]::WriteAllText($config,$commented)
            Assert-CompanionExit 0
            if ([IO.File]::ReadAllText($config) -cne $expected) {throw "Lost comments or unrelated data during migration from $version."}
            [IO.File]::WriteAllText($config,$commented.Replace('# End custom Codex section','enabled = false'))
            $hash=(Get-FileHash -LiteralPath $config).Hash
            Assert-CompanionExit 3
            if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customization after comments.'}
            [IO.File]::WriteAllBytes($config,$default)
        }
        & $cli mcp add drachenohr -- node "$profileDir\custom.js" | Out-Null
        if ($LASTEXITCODE) {throw 'Cannot prepare custom registration.'}
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 3
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customized configuration'}
        Write-Output 'Isolated registration, repeat, migration from 0.1.0 through 0.5.1, comments, disabled and custom settings passed.'
    } else {Write-Output 'Codex CLI unavailable. Skipped CLI tests.'}
} finally {
    foreach($entry in $save.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$entry.Value) }
}
Write-Output "Test files are isolated in $dir"
