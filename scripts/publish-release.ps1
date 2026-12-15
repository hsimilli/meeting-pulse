param(
  [switch]$SkipBuild,
  [string]$Notes,
  [string]$NotesFile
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

function Resolve-ReleaseNotes {
  param(
    [string]$Version,
    [string]$ExplicitNotes,
    [string]$ExplicitNotesFile,
    [string]$RootDir
  )

  if ($ExplicitNotesFile) {
    if (-not (Test-Path $ExplicitNotesFile)) {
      throw "NotesFile not found: $ExplicitNotesFile"
    }
    $content = (Get-Content $ExplicitNotesFile -Raw).Trim()
    if ($content) { return $content }
  }

  if ($ExplicitNotes -and $ExplicitNotes.Trim()) {
    return $ExplicitNotes.Trim()
  }

  $changelogPath = Join-Path $RootDir 'CHANGELOG.md'
  if (Test-Path $changelogPath) {
    $lines = Get-Content $changelogPath
    $escapedVer = [regex]::Escape($Version)
    $capturing = $false
    $captured = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
      if ($line -match "^##\s+\[?$escapedVer\]?\b") {
        $capturing = $true
        continue
      }
      if ($capturing) {
        if ($line -match '^##\s+') { break }
        $captured.Add($line)
      }
    }
    $section = ($captured -join "`n").Trim()
    if ($section) { return $section }
  }

  $prevErr = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $prevTag = (git describe --tags --abbrev=0 HEAD^ 2>$null)
  if ($LASTEXITCODE -eq 0 -and $prevTag) {
    $commits = git log "$prevTag..HEAD" --pretty=format:"- %s" 2>$null
  } else {
    $commits = git log -n 10 --pretty=format:"- %s" 2>$null
  }
  $ErrorActionPreference = $prevErr

  if ($commits) {
    return "### What's Changed`n`n" + ($commits -join "`n")
  }
  return "### What's New in MeetingPulse $tag`n`n- Improvements and reliability updates."
}

Write-Host "=== Publishing MeetingPulse $tag to GitHub Releases ($repo) ===" -ForegroundColor Cyan

# Fetch GitHub token scoped only to this script process (does not switch global gh active user)
if (-not $env:GH_TOKEN) {
  $token = gh auth token --user hsimilli 2>$null
  if (-not $token) {
    throw "Could not obtain GitHub token for hsimilli. Run 'gh auth login' or set GH_TOKEN."
  }
  $env:GH_TOKEN = $token.Trim()
}

$resolvedNotes = Resolve-ReleaseNotes -Version $version -ExplicitNotes $Notes -ExplicitNotesFile $NotesFile -RootDir $rootDir
$notesTmpFile = Join-Path $env:TEMP ("mp-release-notes-$version-" + [Guid]::NewGuid().ToString('N') + '.md')
Set-Content -Path $notesTmpFile -Value $resolvedNotes -Encoding UTF8

try {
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
    gh release create $tag --repo $repo --title "MeetingPulse $tag" --notes-file $notesTmpFile
    if ($LASTEXITCODE -ne 0) { throw "Failed to create GitHub release $tag." }
  } else {
    Write-Host "Updating release title & notes on existing $tag..." -ForegroundColor Cyan
    gh release edit $tag --repo $repo --title "MeetingPulse $tag" --notes-file $notesTmpFile
    if ($LASTEXITCODE -ne 0) { throw "Failed to update GitHub release $tag notes." }
  }

  Write-Host "Uploading release assets to $tag..." -ForegroundColor Cyan
  gh release upload $tag $latestYmlPath $setupPath $blockmapPath $portablePath --repo $repo --clobber
  if ($LASTEXITCODE -ne 0) { throw "Failed to upload release assets." }
} finally {
  Remove-Item -Path $notesTmpFile -Force -ErrorAction SilentlyContinue
}

Write-Host "=== Published MeetingPulse $tag ===" -ForegroundColor Green
