# Assemble the two verified Windows builds with their offline handbook.
# Never include the data directories or keys of a running copy.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected release version' }
$folder = (Resolve-Path -LiteralPath (Join-Path $root 'artifacts')).Path
$filename = "LearningSuite-$version-windows-x64.zip"
$output = Join-Path $folder $filename
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipArchive]::new(
   [IO.File]::Open($output,[IO.FileMode]::Create,[IO.FileAccess]::Write),
   [IO.Compression.ZipArchiveMode]::Create,$false,[Text.Encoding]::UTF8)
$keep = @(
  'LearningStudio/learning-studio.exe','LearningStudio/learning-mcp.exe','LearningStudio/learning-runner.exe',
  'LearningStudio/javascript-seven.course.json','LearningStudio/START-HERE.txt','LearningStudio/THIRD-PARTY-NOTICES.txt',
  'LearningHub-windows-x64/learning-hub.exe','LearningHub-windows-x64/START-HERE.txt',
  'LearningHub-windows-x64/config.example.yaml','LearningHub-windows-x64/THIRD-PARTY-NOTICES.txt'
)
try {
  foreach($package in @('LearningHub','LearningStudio')) {
    $file = Join-Path $folder "$package-$version-windows-x64.zip"
    $expected = (Get-Content -LiteralPath ($file+'.sha256') -Raw).Split(' ')[0]
    if ((Get-FileHash -LiteralPath $file).Hash -ne $expected) { throw "Archive mismatch: $package" }
    $source = [IO.Compression.ZipFile]::OpenRead($file)
    try {
      foreach($entry in $source.Entries){
        if ($entry.FullName -notin $keep) { throw "Unexpected release file $($entry.FullName)" }
        $keep = @($keep | Where-Object { $_ -ne $entry.FullName })
        $inputStream = $entry.Open()
        $outputStream = $zip.CreateEntry($entry.FullName).Open()
        try { $inputStream.CopyTo($outputStream) } finally { $inputStream.Dispose(); $outputStream.Dispose() }
      }
    } finally { $source.Dispose() }
  }
  if ($keep.Count -gt 0) {throw 'Missing release files'}
  $guide=Join-Path $root 'docs/课程中心手册.html'
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$guide,'课程中心手册.html') | Out-Null
} finally { $zip.Dispose() }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $output).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($output+'.sha256',$hash+'  '+$filename+[Environment]::NewLine,[Text.Encoding]::ASCII)
Get-Item -LiteralPath $output |Format-List FullName,Length
