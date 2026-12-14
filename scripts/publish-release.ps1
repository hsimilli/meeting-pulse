param(
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
Set-Location $rootDir

$pkg = Get-Content (Join-Path $rootDir 'package.json') -Raw | ConvertFrom-Json
$version = $pkg.version
$repo = 'hsimilli/meeting-pulse'
$tag = "v$version"

$setupName = "MeetingPulse-Setup-$version.exe"
$setupPath = Join-Path $rootDir "release\$setupName"
$blockmapPath = "$setupPath.blockmap"
$portablePath = Join-Path $rootDir "release\MeetingPulse-$version-Portable.exe"
$latestYmlPath = Join-Path $rootDir 'release\latest.yml'

Write-Host "=== Publishing MeetingPulse $tag to GitHub Releases ($repo) ===" -ForegroundColor Cyan

# Fetch GitHub token scoped only to this script process (does not switch global gh active user)
if (-not $env:GH_TOKEN) {
  $token = gh auth token --user hsimilli 2>$null
  if (-not $token) {
    throw "Could not obtain GitHub token for hsimilli. Run 'gh auth login' or set GH_TOKEN."
  }
  $env:GH_TOKEN = $token.Trim()
}

if (-not $SkipBuild) {
  npm test
  if ($LASTEXITCODE -ne 0) { throw "Tests failed. Aborting release." }

  node scripts/prepare-release.js
  if ($LASTEXITCODE -ne 0) { throw "prepare-release failed." }

  npm run build
  if ($LASTEXITCODE -ne 0) { throw "build failed." }

  npx electron-builder --win --publish never
  if ($LASTEXITCODE -ne 0) { throw "electron-builder build failed." }
}

foreach ($reqPath in @($setupPath, $blockmapPath, $portablePath)) {
  if (-not (Test-Path $reqPath)) {
    throw "Required release artifact missing: $reqPath"
  }
}

# Generate release/latest.yml deterministically for electron-updater
$latestScript = @'
const fs = require('fs');
const crypto = require('crypto');
const [setupPath, setupName, version, outPath] = process.argv.slice(1);
const buf = fs.readFileSync(setupPath);
const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
const size = buf.length;
const releaseDate = new Date().toISOString();
const yml = [
  `version: ${version}`,
  'files:',
  `  - url: ${setupName}`,
  `    sha512: ${sha512}`,
  `    size: ${size}`,
  `path: ${setupName}`,
  `sha512: ${sha512}`,
  `releaseDate: '${releaseDate}'`,
  ''
].join('\n');
fs.writeFileSync(outPath, yml, 'utf8');
'@

node -e $latestScript $setupPath $setupName $version $latestYmlPath
if ($LASTEXITCODE -ne 0) { throw "Failed to generate latest.yml." }

# Ensure GitHub release exists (single atomic check/create avoids 422 race)
$prevErrPref = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$null = gh release view $tag --repo $repo --json id 2>$null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrPref

if (-not $releaseExists) {
  Write-Host "Creating GitHub release $tag..." -ForegroundColor Cyan
  gh release create $tag --repo $repo --title "MeetingPulse $tag" --notes "MeetingPulse $tag"
  if ($LASTEXITCODE -ne 0) { throw "Failed to create GitHub release $tag." }
}

Write-Host "Uploading release assets to $tag..." -ForegroundColor Cyan
gh release upload $tag $latestYmlPath $setupPath $blockmapPath $portablePath --repo $repo --clobber
if ($LASTEXITCODE -ne 0) { throw "Failed to upload release assets." }

Write-Host "=== Published MeetingPulse $tag ===" -ForegroundColor Green
