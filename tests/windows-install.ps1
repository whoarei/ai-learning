# This driver changes HKCU and shell shortcuts only on a fresh hosted runner.
param(
  [Parameter(Mandatory)][ValidateSet('empty','install','upgrade','reject','verify','wait-restart','uninstall')][string]$Action,
  [string]$Program,
  [string]$Version
)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'The installer lifecycle requires a disposable GitHub-hosted Windows runner.'
}
$dir = Join-Path $env:LOCALAPPDATA 'Learning Studio'
$data = Join-Path $env:LOCALAPPDATA 'LearningStudio'
$app = Join-Path $dir 'learning-studio.exe'
$uninstall = Join-Path $dir 'uninstall.exe'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Learning Studio'
$links = @('DesktopDirectory','Programs') | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) 'Learning Studio.lnk' }
function Test-StudioInstallation {
  if (!(Test-Path -LiteralPath $key)) {return $false}
  return (Get-ItemProperty -LiteralPath $key).DisplayVersion -eq $Version
}
function Confirm-StudioInstallation {
  if (!(Test-StudioInstallation)) {throw "Unexpected registered app version, expected $Version"}
  $installed = (Get-ItemProperty -LiteralPath $key).InstallLocation.Trim('"')
  if ($installed -ne $dir) {throw 'Unexpected installation directory'}
  foreach($name in @('learning-studio.exe','learning-runner.exe','learning-mcp.exe','START-HERE.txt','THIRD-PARTY-NOTICES.txt','javascript-seven.course.json','uninstall.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $dir $name) -PathType Leaf)) {throw "Missing $name"}
  }
  $shell=New-Object -ComObject WScript.Shell
  foreach ($file in $links) {
    if (!(Test-Path -LiteralPath $file) -or $shell.CreateShortcut($file).TargetPath -ne $app) {throw "Unexpected shortcut $file"}
  }
  Write-Output "PASS installed $Version with matching user registration, 2 shortcuts and 3 programs"
}
function Start-StudioSetup([string[]]$Options) {
  $file = (Resolve-Path -LiteralPath $Program).Path
  if (!$file.StartsWith("$env:GITHUB_WORKSPACE\",[StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($file) -notmatch '^LearningStudio-\d+\.\d+\.\d+-windows-x64-setup\.exe$') {throw 'Unexpected setup executable'}
  $result=Start-Process -FilePath $file -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
  if (($Action -eq 'reject') -eq ($result.ExitCode -eq 0)) {throw "Unexpected NSIS exit code $($result.ExitCode) for $Action"}
}
switch ($Action) {
  'empty' {
    foreach ($path in @($dir,$data,$key,'HKCU:\Software\Learning Studio\Learning Studio') + $links) {
      if (Test-Path -LiteralPath $path) {throw "Refusing to change an existing profile or app: $path"}
    }
  }
  'install' { Start-StudioSetup -Options @('/S'); Confirm-StudioInstallation }
  'upgrade' { Start-StudioSetup -Options @('/S','/UPDATE'); Confirm-StudioInstallation }
  'reject' { Start-StudioSetup -Options @('/S','/UPDATE'); Confirm-StudioInstallation }
  'verify' { Confirm-StudioInstallation }
  'wait-restart' {
    $limit = (Get-Date).AddSeconds(90)
    do {
      Start-Sleep -Milliseconds 500
      $new = @(Get-Process -Name 'learning-studio' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app })
      if ((Get-Date) -gt $limit) {throw 'Timed out waiting for automatic restart'}
    } until ($new.Count -eq 1 -and (Test-StudioInstallation) -and $new[0].MainWindowHandle -ne 0)
    Confirm-StudioInstallation
    Write-Output 'PASS updated client started automatically'
    if (!$new[0].CloseMainWindow() -or !$new[0].WaitForExit(20000)) {throw 'Updated test app did not close normally'}
  }
  'uninstall' {
    Confirm-StudioInstallation
    $proc=Start-Process -FilePath $uninstall -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if ($proc.ExitCode) {throw "Uninstaller exited with code $($proc.ExitCode)"}
    foreach ($path in @($app,$uninstall,$key,(Join-Path $dir 'learning-runner.exe'),(Join-Path $dir 'learning-mcp.exe')) + $links) {
      if (Test-Path -LiteralPath $path) {throw "Not removed by uninstaller: $path"}
    }
    if (!(Test-Path -LiteralPath (Join-Path $data 'study.sqlite3'))) {throw 'Uninstaller lost the learning database'}
    Write-Output 'PASS silent uninstall removed registered applications, shortcuts and binaries, retained learning database'
  }
}
