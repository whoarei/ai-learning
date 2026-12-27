# Archive the editable project only. Do not copy local databases, browser
# profiles, build output, .env files or package caches.
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Unexpected package version' }
$release = New-Item -Path (Join-Path $project 'artifacts') -ItemType Directory -Force
$path = Join-Path $release.FullName "LearningStudio-$version-source.zip"
$rootFiles = @(
  '.editorconfig','.gitignore','.prettierrc.json','.prettierignore','README.md',
  'Cargo.toml','Cargo.lock','index.html','package.json','package-lock.json',
  'tsconfig.json','vite.config.ts','playwright.config.mjs',
  'AI学习系统构想.md','架构设计.md','架构设计.html',
  'src-tauri/build.rs','src-tauri/Cargo.toml','src-tauri/tauri.conf.json',
  'src-tauri/permissions/studio.toml'
)
$directories = @(
  'courses','crates','design','docs','scripts','src','tests',
  'src-tauri/capabilities','src-tauri/icons','src-tauri/src'
)
$items = @(foreach ($file in $rootFiles) { Get-Item -LiteralPath (Join-Path $project $file) })
foreach ($folder in $directories) {
    $items += @(Get-ChildItem -LiteralPath (Join-Path $project $folder) -File -Recurse |
        Where-Object { $_.Extension -in @('.toml','.rs','.sql','.ts','.tsx','.js','.mjs','.css','.ps1','.md','.html','.txt','.json','.ico','.png','.svg') })
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipArchive]::new(
    [IO.File]::Open($path, [IO.FileMode]::Create, [IO.FileAccess]::Write),
    [IO.Compression.ZipArchiveMode]::Create, $false, [Text.Encoding]::UTF8)
try {
  foreach ($item in ($items | Sort-Object FullName -Unique)) {
    if (-not $item.FullName.StartsWith("$project\", [StringComparison]::OrdinalIgnoreCase) -or
        ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Unexpected source path: $item" }
    $name = 'LearningStudio-src/' + $item.FullName.Substring($project.Length+1).Replace('\','/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$item.FullName,$name,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $archive.Dispose() }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($path+'.sha256',$hash+'  '+[IO.Path]::GetFileName($path)+[Environment]::NewLine,[Text.Encoding]::ASCII)
Get-Item -LiteralPath $path | Format-List FullName,Length
