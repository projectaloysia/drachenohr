# Run after npm ci and npm run build from the Drachensinn source root.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$root = (Get-Location).ProviderPath
$workspace = Join-Path $root '.local/v062'
$work = Join-Path $workspace ('build-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$payload = Join-Path $work 'payload'
$dist = Join-Path $workspace 'release'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath "$root\src\server.js")) {throw 'Start in the source root.'}
[IO.Directory]::CreateDirectory($work) | Out-Null
& "$src\MakePayload.ps1" -OutputPath $payload
if (!(Test-Path -LiteralPath "$payload\node.exe")) {throw 'Missing verified runtime.'}
[IO.Directory]::CreateDirectory($dist) | Out-Null
$icon = Join-Path $work 'Drachensinn.ico'
$images = @(16,32,48,128)
$writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$images.Count)
    $offset = 6 + 16 * $images.Count
    foreach($size in $images) {
        $len = (Get-Item -LiteralPath "$payload\extension\icon$size.png").Length
        $writer.Write([byte]$size)
        $writer.Write([byte]$size)
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([int]$len)
        $writer.Write([int]$offset)
        $offset += $len
    }
    foreach($size in $images) { $writer.Write([IO.File]::ReadAllBytes("$payload\extension\icon$size.png")) }
} finally {$writer.Dispose()}

$common = @('/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/debug-',
    '/reference:System.dll,System.Core.dll,System.Windows.Forms.dll,System.Drawing.dll',"/win32icon:$icon")
& $csc @common "/out:$payload\Drachensinn.exe" "$src\Panel.cs" "$src\ChromeHost.cs"
if ($LASTEXITCODE) {throw 'Failed to compile the panel.'}
& $csc /nologo /codepage:65001 /platform:x64 /target:exe /optimize+ /debug- /reference:System.dll,System.Core.dll,System.Web.Extensions.dll "/out:$payload\Drachenohr.NativeHost.exe" "$src\NativeHost.cs"
if ($LASTEXITCODE) {throw 'Failed to compile the Chrome Native Messaging host.'}
Copy-Item -LiteralPath "$src\configure.cjs" -Destination $payload -Force
[IO.File]::WriteAllText("$payload\Windows 使用说明.txt", ([IO.File]::ReadAllText("$src\Windows.txt") -replace '\r?\n',([Environment]::NewLine)),[Text.UTF8Encoding]::new($true))
$archive = Join-Path $work 'files.zip'
function Write-ReleaseArchive([string]$path, [string]$dir, [string[]]$paths) {
    $stream = [IO.File]::Create($path)
    try {
        $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
        try {
            foreach($relative in $paths) {
                $full = Join-Path $dir $relative
                $file = Get-Item -LiteralPath $full -Force
                if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $relative -match '(^|[\\/])(\.git|\.npmrc|\.drachenohr|\.codex|\.local|codex-status\.txt|config\.toml|pairing-key|\.env(\..*)?)([\\/]|$)') { throw "Unexpected path $relative" }
                $entry = $zip.CreateEntry($relative.Replace('\','/'),[IO.Compression.CompressionLevel]::Optimal)
                $entry.LastWriteTime = [DateTimeOffset]'2026-12-19T00:00:00Z'
                $output = $entry.Open()
                try {
                    $inputFile = [IO.File]::OpenRead($full)
                    try { $inputFile.CopyTo($output) } finally { $inputFile.Dispose() }
                } finally { $output.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
}
$paths = @([IO.Directory]::EnumerateFiles($payload,'*',[IO.SearchOption]::AllDirectories) | ForEach-Object {$_.Substring($payload.Length+1)} | Sort-Object)
Write-ReleaseArchive $archive $payload $paths
$hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
[IO.File]::WriteAllText("$work\Payload.cs", ('internal static class Payload { internal const string Hash = "' + $hash + '"; }'))
$name = 'drachensinn-companion-0.6.2-windows-x64.exe'
& $csc @common '/reference:Microsoft.CSharp.dll,System.IO.Compression.dll' "/resource:$archive,files.zip" "/out:$dist\$name" "$src\Setup.cs" "$src\ChromeHost.cs" "$work\Payload.cs"
if ($LASTEXITCODE) {throw 'Failed to compile the installer.'}
Get-FileHash -LiteralPath "$dist\$name" -Algorithm SHA256 | Format-List Path,Hash
