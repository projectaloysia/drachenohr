# PowerShell 7 smoke test. Never run the installation entry point or touch HKCU.
[CmdletBinding()]
param([string]$Installer = '.local\v021\release\Drachenohr-Companion-0.2.1-windows-x64.exe')
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Get-Item -LiteralPath $Installer).FullName))
$unpack = $assembly.GetType('Setup').GetMethod('Unpack',[Reflection.BindingFlags]'NonPublic,Static')
$dir = Join-Path (Get-Location).ProviderPath ('.local\v021\测试 ' + [guid]::NewGuid().ToString('N').Substring(0,8))
[string]$browser = Join-Path $dir 'Browser'
[string]$companion = Join-Path $dir 'Companion'
[IO.Directory]::CreateDirectory($dir) | Out-Null
$unpack.Invoke($null,@($browser,$false,$false))
$unpack.Invoke($null,@($browser,$true,$false))
if ((Get-ChildItem -LiteralPath $browser -Force | Where-Object { $_.Name -ne 'extension' })) {throw 'Browser payload contains extra files'}
$unpack.Invoke($null,@($companion,$false,$true))
$unpack.Invoke($null,@($companion,$true,$true))
$files = @(git -c core.quotepath=false ls-files -- extension)
if ($LASTEXITCODE -or 'extension/manifest.json' -notin $files) {throw 'Run from the source checkout root.'}
foreach($file in $files) {
    $hash = (Get-FileHash -LiteralPath $file).Hash
    if ((Get-FileHash -LiteralPath (Join-Path $browser $file)).Hash -ne $hash -or (Get-FileHash -LiteralPath (Join-Path $companion $file)).Hash -ne $hash) {
        throw "Extension file mismatch $file"
    }
}
$hostManifest = Get-Content -Raw -LiteralPath "$companion\native-host.json" | ConvertFrom-Json
if ($hostManifest.name -cne 'org.drachenohr.companion' -or $hostManifest.type -cne 'stdio' -or
    $hostManifest.allowed_origins.Count -ne 1 -or $hostManifest.allowed_origins[0] -cne 'chrome-extension://dmmeobmmkhkmmjmjknooaomabkdlhjio/' -or
    $hostManifest.path -cne 'Drachenohr.NativeHost.exe' -or !(Test-Path -LiteralPath (Join-Path $companion $hostManifest.path))) {throw 'Invalid Native Messaging host manifest'}
Push-Location -LiteralPath $companion
try {
    & .\node.exe --input-type=module -e "import assert from 'node:assert/strict'; import { DURATIONS, DEFAULT_SECONDS } from './extension/duration.js'; assert.deepEqual(DURATIONS,[5,15,30,60,120,180,300]); assert.equal(DEFAULT_SECONDS,30);"
    if ($LASTEXITCODE) {throw 'Unexpected duration presets in the packaged extension.'}
} finally { Pop-Location }
$marker010 = 'F935CEB43825D830B92B7964A4BC0C8E40A5B07B93113F7EFF5E3B1B6CA3092C'
$marker020 = '5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851'
# Test the registration migration predicate using paths inside the temporary
# directory. No RegistryKey is opened by this test.
$upgrade = $assembly.GetType('ChromeHost').GetMethod('CanUpgrade',[Reflection.BindingFlags]'NonPublic,Static')
[string]$oldHost = Join-Path $dir 'Drachenohr-0.2.0'
[IO.Directory]::CreateDirectory($oldHost) | Out-Null
[string]$oldManifest = "$oldHost\native-host.json"
Copy-Item -LiteralPath "$companion\native-host.json" -Destination $oldManifest
if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted unmarked host'}
[IO.File]::WriteAllText("$oldHost\.installed-0.2.0",$marker010)
if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted wrong host marker'}
[IO.File]::WriteAllText("$oldHost\.installed-0.2.0",$marker020)
if (!$upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Did not recognize stock 0.2.0 registration'}
if ($upgrade.Invoke($null,@("$dir\foreign\native-host.json",$companion))) {throw 'Accepted unrelated host'}
[IO.File]::AppendAllText($oldManifest,' ')
if ($upgrade.Invoke($null,@($oldManifest,$companion))) {throw 'Accepted customized host manifest'}
Write-Output '0.2.0 host migration checks passed without accessing HKCU.'
$cli = Get-Command codex.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
$save = @{}
foreach($name in 'USERPROFILE','HOME','LOCALAPPDATA','APPDATA','PATH','CODEX_HOME','TEMP','TMP') {
    $save[$name] = [Environment]::GetEnvironmentVariable($name)
}
$profileDir = Join-Path $dir 'profile'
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
    Assert-CompanionExit 3
    Assert-CompanionExit 0 '--skip-codex'
    if ((Test-Path -LiteralPath "$profileDir\.drachenohr") -or (Test-Path -LiteralPath $env:CODEX_HOME)) {throw 'Unexpected settings created'}
    Write-Output 'Extraction, repeat verification, manifest, missing Codex and skip mode passed.'
    if ($cli) {
        $env:PATH=Split-Path -Parent $cli
        $config = Join-Path $env:CODEX_HOME 'config.toml'
        [IO.Directory]::CreateDirectory($env:CODEX_HOME) | Out-Null
        if ($env:CODEX_HOME -ne "$profileDir\.codex") {throw 'Not isolated.'}
        Assert-CompanionExit 0
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 0
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed existing registration'}
        foreach ($version in '0.1.0','0.2.0') {
            $legacy = if ($version -eq '0.1.0') { "$profileDir\Programs\Drachenohr" } else { "$profileDir\Programs\Drachenohr-0.2.0" }
            $marker = if ($version -eq '0.1.0') { $marker010 } else { $marker020 }
            [IO.Directory]::CreateDirectory($legacy) | Out-Null
            & $cli mcp add drachenohr -- "$legacy\node.exe" "$legacy\src\server.js"
            if ($LASTEXITCODE) {throw 'Cannot prepare legacy registration.'}
            Assert-CompanionExit 3
            [IO.File]::WriteAllText("$legacy\.installed-$version",('0' * 64))
            Assert-CompanionExit 3
            [IO.File]::WriteAllText("$legacy\.installed-$version",$marker)
            $default = [IO.File]::ReadAllBytes($config)
            foreach ($extra in 'enabled = false','tool_timeout_sec = 37') {
                Add-Content -LiteralPath $config -Value $extra
                $hash=(Get-FileHash -LiteralPath $config).Hash
                Assert-CompanionExit 3
                if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customized legacy configuration'}
                [IO.File]::WriteAllBytes($config,$default)
            }
            Assert-CompanionExit 0
            $latest = & $cli mcp get drachenohr --json | ConvertFrom-Json
            if ($latest.transport.command -ne "$companion\node.exe" -or $latest.transport.args[0] -ne "$companion\src\server.js") {throw "Migration failed from $version."}
        }
        & $cli mcp add drachenohr -- node "$profileDir\custom.js"
        if ($LASTEXITCODE) {throw 'Cannot prepare custom registration.'}
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 3
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customized configuration'}
        Write-Output 'Isolated Codex registration, repeat, 0.1.0 and 0.2.0 migration, disabled and custom settings passed.'
    } else {Write-Output 'Codex CLI unavailable. Skipped CLI tests.'}
} finally {
    foreach($entry in $save.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$entry.Value) }
}
Write-Output "Test files are isolated in $dir"
