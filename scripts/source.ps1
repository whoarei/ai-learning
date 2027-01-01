# Archive the editable project only. Do not copy local databases, browser
# profiles, build output, .env files or package caches.
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Unexpected package version' }
$release = New-Item -Path (Join-Path $project 'artifacts') -ItemType Directory -Force
$path = Join-Path $release.FullName "LearningStudio-$version-source.zip"
$rootFiles = @(
  '.editorconfig','.dockerignore','.gitignore','.gitattributes','.prettierrc.json','.prettierignore','README.md',
  '.github/workflows/ci.yml',
  'Cargo.toml','Cargo.lock','package.json','package-lock.json','playwright.config.mjs',
  'apps/admin/package.json','apps/admin/index.html','apps/admin/tsconfig.json','apps/admin/vite.config.ts',
  'apps/server/go.mod','apps/server/go.sum','schemas/go.mod','deploy/Dockerfile','deploy/compose.yaml','deploy/config.example.yaml',
  'packages/course/package.json','apps/desktop/package.json','apps/desktop/index.html','apps/desktop/tsconfig.json','apps/desktop/vite.config.ts',
  'AI学习系统构想.md','架构设计.md','架构设计.html',
  'apps/desktop/src-tauri/build.rs','apps/desktop/src-tauri/Cargo.toml','apps/desktop/src-tauri/tauri.conf.json',
  'apps/desktop/src-tauri/permissions/studio.toml','apps/desktop/src-tauri/installer-hooks.nsh'
)
$directories = @(
  'courses','crates','design','docs','scripts','tests',
  'apps/admin/src','apps/server/cmd','apps/server/internal','schemas',
  'packages/course/src','apps/desktop/src','apps/desktop/src-tauri/capabilities','apps/desktop/src-tauri/icons','apps/desktop/src-tauri/src'
)
$items = @(foreach ($file in $rootFiles) { Get-Item -LiteralPath (Join-Path $project $file) })
foreach ($folder in $directories) {
    $items += @(Get-ChildItem -LiteralPath (Join-Path $project $folder) -File -Recurse |
        Where-Object { $_.FullName.Substring($project.Length) -notmatch '[\\/](node_modules|dist|target|artifacts-test|data)[\\/]' -and $_.Extension -in @('.go','.toml','.rs','.sql','.ts','.tsx','.js','.mjs','.css','.ps1','.md','.html','.txt','.json','.ico','.png','.svg') })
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
