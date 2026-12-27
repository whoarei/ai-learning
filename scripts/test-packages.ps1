# The release runner has a clean checkout. Check the source archive against
# the Git index and run the UI suite using only the unpacked Windows programs.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$stage = Join-Path $root 'artifacts/stage'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = [IO.Compression.ZipFile]::OpenRead((Join-Path $stage "LearningStudio-$version-source.zip"))
try {
    $actual = @($src.Entries | ForEach-Object { $_.FullName })
    $expected = @(git -C $root -c core.quotepath=false ls-files | ForEach-Object { 'LearningStudio-src/' + $_ })
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read Git index' }
    $diff = Compare-Object $expected $actual -CaseSensitive
    if ($diff) { $diff | Format-Table; throw 'Source archive differs from Git index' }
} finally { $src.Dispose() }
$dir = Join-Path $root ('artifacts-test/release-' + [guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath (Join-Path $stage "LearningSuite-$version-windows-x64.zip") -DestinationPath $dir
$env:STUDIO_BIN = Join-Path $dir 'LearningStudio'
$env:STUDIO_HUB_BIN = Join-Path $dir 'LearningHub-windows-x64/learning-hub.exe'
npm.cmd run test:ui
if ($LASTEXITCODE -ne 0) { throw 'Packaged desktop tests failed' }
