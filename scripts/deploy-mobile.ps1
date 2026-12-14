$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
Set-Location $rootDir

$repo = 'hsimilli/meeting-pulse'
$distDir = Join-Path $rootDir 'dist-mobile'

Write-Host "=== Building MeetingPulse Mobile PWA ===" -ForegroundColor Cyan
npm run build:mobile
if ($LASTEXITCODE -ne 0) { throw "Mobile PWA build failed." }

# Obtain scoped GitHub token for hsimilli
if (-not $env:GH_TOKEN) {
  $token = gh auth token --user hsimilli 2>$null
  if (-not $token) { throw "Could not get GH_TOKEN for hsimilli." }
  $env:GH_TOKEN = $token.Trim()
}

# Deploy dist-mobile/ to orphan gh-pages branch using a temporary git repo
$tmpGit = Join-Path $env:TEMP ("mp-ghpages-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpGit -Force | Out-Null
try {
  Copy-Item -Path (Join-Path $distDir '*') -Destination $tmpGit -Recurse -Force
  New-Item -ItemType File -Path (Join-Path $tmpGit '.nojekyll') -Force | Out-Null
  Push-Location $tmpGit
  git init -b gh-pages | Out-Null
  git config user.name "hsimilli"
  git config user.email "hsimilli@users.noreply.github.com"
  git config http.sslBackend openssl
  git add -A
  git commit -m "Deploy MeetingPulse Mobile PWA" | Out-Null
  git remote add origin "https://github.com/$repo.git"
  $prevPushErr = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  git push --force origin gh-pages 2>&1 | Out-Null
  $pushExit = $LASTEXITCODE
  $ErrorActionPreference = $prevPushErr
  if ($pushExit -ne 0) { throw "Failed to push gh-pages branch." }
} finally {
  Pop-Location
  Remove-Item -Path $tmpGit -Recurse -Force -ErrorAction SilentlyContinue
}

# Enable GitHub Pages on gh-pages branch if not already configured
$prevErrPref = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$null = gh api "repos/$repo/pages" 2>$null
$pagesExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrPref

if (-not $pagesExists) {
  Write-Host "Enabling GitHub Pages on gh-pages branch..." -ForegroundColor Cyan
  gh api --method POST "repos/$repo/pages" -f "source[branch]=gh-pages" -f "source[path]=/" | Out-Null
}

Write-Host "=== Deployed Mobile PWA to https://hsimilli.github.io/meeting-pulse/ ===" -ForegroundColor Green
