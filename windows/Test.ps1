# PowerShell 7 smoke test. Never run the installation entry point or touch HKCU.
[CmdletBinding()]
param([string]$Installer = '.local\v020\release\Drachenohr-Companion-0.2.0-windows-x64.exe')
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Get-Item -LiteralPath $Installer).FullName))
$unpack = $assembly.GetType('Setup').GetMethod('Unpack',[Reflection.BindingFlags]'NonPublic,Static')
$dir = Join-Path (Get-Location).ProviderPath ('.local\v020\测试 ' + [guid]::NewGuid().ToString('N').Substring(0,8))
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
        $legacy = Join-Path $profileDir 'Programs\Drachenohr'
        $config = Join-Path $env:CODEX_HOME 'config.toml'
        [IO.Directory]::CreateDirectory($env:CODEX_HOME) | Out-Null
        [IO.Directory]::CreateDirectory($legacy) | Out-Null
        if ($env:CODEX_HOME -ne "$profileDir\.codex") {throw 'Not isolated.'}
        Assert-CompanionExit 0
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 0
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed existing registration'}
        & $cli mcp add drachenohr -- "$legacy\node.exe" "$legacy\src\server.js"
        if ($LASTEXITCODE) {throw 'Cannot prepare legacy registration.'}
        Assert-CompanionExit 3
        [IO.File]::WriteAllText("$legacy\.installed-0.1.0",'marker')
        Add-Content -LiteralPath $config -Value 'enabled = false'
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 3
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed disabled configuration'}
        & $cli mcp add drachenohr -- "$legacy\node.exe" "$legacy\src\server.js"
        if ($LASTEXITCODE) {throw 'Cannot prepare legacy registration.'}
        Assert-CompanionExit 0
        $latest = & $cli mcp get drachenohr --json | ConvertFrom-Json
        if ($latest.transport.command -ne "$companion\node.exe" -or $latest.transport.args[0] -ne "$companion\src\server.js") {throw 'Migration failed.'}
        & $cli mcp add drachenohr -- node "$profileDir\custom.js"
        if ($LASTEXITCODE) {throw 'Cannot prepare custom registration.'}
        $hash=(Get-FileHash -LiteralPath $config).Hash
        Assert-CompanionExit 3
        if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) {throw 'Changed customized configuration'}
        Write-Output 'Isolated Codex registration, repeat, 0.1 migration, disabled and custom settings passed.'
    } else {Write-Output 'Codex CLI unavailable. Skipped CLI tests.'}
} finally {
    foreach($entry in $save.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$entry.Value) }
}
Write-Output "Test files are isolated in $dir"
