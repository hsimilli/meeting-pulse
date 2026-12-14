$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
Set-Location $rootDir

$pkg = Get-Content (Join-Path $rootDir 'package.json') -Raw | ConvertFrom-Json
$version = $pkg.version

Write-Host "=== Publishing MeetingPulse v$version to GitHub Releases (hsimilli/meeting-pulse) ===" -ForegroundColor Cyan

# Run unit tests first
npm test
if ($LASTEXITCODE -ne 0) {
  throw "Tests failed. Aborting release."
}

# Fetch GitHub token scoped only to this script process (does not switch global gh active user)
if (-not $env:GH_TOKEN) {
  $token = gh auth token --user hsimilli 2>$null
  if (-not $token) {
    throw "Could not obtain GitHub token for hsimilli. Run 'gh auth login' or set GH_TOKEN."
  }
  $env:GH_TOKEN = $token.Trim()
}

node scripts/prepare-release.js
if ($LASTEXITCODE -ne 0) { throw "prepare-release failed." }

npm run build
if ($LASTEXITCODE -ne 0) { throw "build failed." }

npx electron-builder --win --publish always
if ($LASTEXITCODE -ne 0) { throw "electron-builder publish failed." }

# Ensure release is published (not left as draft) so electron-updater can see latest.yml
$relJson = gh release view "v$version" --repo hsimilli/meeting-pulse --json isDraft 2>$null
if ($LASTEXITCODE -eq 0 -and $relJson) {
  $rel = $relJson | ConvertFrom-Json
  if ($rel.isDraft) {
    Write-Host "Publishing draft release v$version..." -ForegroundColor Yellow
    gh release edit "v$version" --repo hsimilli/meeting-pulse --draft=false
  }
}

Write-Host "=== Published MeetingPulse v$version ===" -ForegroundColor Green
