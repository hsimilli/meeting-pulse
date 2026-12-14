$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
Set-Location $rootDir

$projectId = if ($env:FIREBASE_PROJECT_ID) { $env:FIREBASE_PROJECT_ID } else { 'meeting-pulse-app' }
$account = if ($env:FIREBASE_ACCOUNT) { $env:FIREBASE_ACCOUNT } else { 'hanssimi@gmail.com' }

Write-Host "=== Building MeetingPulse Mobile PWA ===" -ForegroundColor Cyan
npm run build:mobile
if ($LASTEXITCODE -ne 0) { throw "Mobile PWA build failed." }

Write-Host "=== Deploying Mobile PWA to Firebase Hosting ($projectId) ===" -ForegroundColor Cyan
npx -y firebase-tools@latest deploy --only hosting --project $projectId --account $account --non-interactive
if ($LASTEXITCODE -ne 0) { throw "Firebase Hosting deploy failed." }

Write-Host "=== Deployed Mobile PWA to https://$projectId.web.app/ ===" -ForegroundColor Green
