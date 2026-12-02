param(
  [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pkg = Get-Content -Raw -Path (Join-Path $repoRoot 'package.json') -Encoding UTF8 | ConvertFrom-Json
$version = [string]$pkg.version

if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $repoRoot 'dist'
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$zipName = "Solo-Sprints-Unraid-Install-$version.zip"
$zipPath = Join-Path $OutDir $zipName
if (Test-Path $zipPath) {
  Remove-Item -Force $zipPath
}

$rootFiles = @(
  'Dockerfile',
  '.dockerignore',
  '.env.example',
  'docker-compose.yml',
  'package.json',
  'tsconfig.base.json',
  'README.md'
)

$includeDirs = @('unraid', 'shared', 'server', 'client')
$excludedDirNames = @('node_modules', 'dist', '.git', 'data', 'coverage')
$excludedExtensions = @('.db', '.db-wal', '.db-shm', '.zip', '.tar')
$excludedFileNames = @('.env', '.DS_Store', 'Thumbs.db')

function Test-ShouldInclude([string]$relPath, [string]$fileName) {
  $segments = $relPath.Split(@('/', '\'), [StringSplitOptions]::RemoveEmptyEntries)
  foreach ($seg in $segments[0..($segments.Length - 2)]) {
    if ($excludedDirNames -contains $seg) { return $false }
  }
  if ($excludedFileNames -contains $fileName) { return $false }
  foreach ($ext in $excludedExtensions) {
    if ($fileName.EndsWith($ext, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  }
  return $true
}

$filesToPack = New-Object 'System.Collections.Generic.List[object]'

foreach ($rf in $rootFiles) {
  $full = Join-Path $repoRoot $rf
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
    throw "Required root file missing: $rf"
  }
  $filesToPack.Add([pscustomobject]@{ FullPath = $full; EntryName = $rf })
}

foreach ($dir in $includeDirs) {
  $dirFull = Join-Path $repoRoot $dir
  if (-not (Test-Path -LiteralPath $dirFull -PathType Container)) {
    throw "Required directory missing: $dir"
  }
  $all = Get-ChildItem -LiteralPath $dirFull -Recurse -File -Force
  foreach ($f in $all) {
    $rel = $f.FullName.Substring($repoRoot.Length).TrimStart('\', '/')
    if (Test-ShouldInclude $rel $f.Name) {
      $posix = $rel.Replace('\', '/')
      $filesToPack.Add([pscustomobject]@{ FullPath = $f.FullName; EntryName = $posix })
    }
  }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
# POSIX regular file (0100000) + rwxr-xr-x (0755) in upper 16 bits -> -2115174400
$execAttrs = [int32]-2115174400

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($item in $filesToPack) {
    $entry = $zip.CreateEntry($item.EntryName, [System.IO.Compression.CompressionLevel]::Optimal)
    if ($item.EntryName -eq 'unraid/install-template.sh') {
      try { $entry.ExternalAttributes = $execAttrs } catch {}
    }

    $stream = $entry.Open()
    try {
      if ($item.EntryName.StartsWith('unraid/') -and (
        $item.EntryName.EndsWith('.sh') -or $item.EntryName.EndsWith('.xml')
      )) {
        $text = [System.IO.File]::ReadAllText($item.FullPath, $utf8NoBom).Replace("`r`n", "`n")
        $bytes = $utf8NoBom.GetBytes($text)
        $stream.Write($bytes, 0, $bytes.Length)
      } else {
        $bytes = [System.IO.File]::ReadAllBytes($item.FullPath)
        $stream.Write($bytes, 0, $bytes.Length)
      }
    } finally {
      $stream.Dispose()
    }
  }
} finally {
  $zip.Dispose()
}

$hash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$sizeKb = [Math]::Round((Get-Item $zipPath).Length / 1KB, 1)

Write-Output "Built: $zipPath"
Write-Output "Files: $($filesToPack.Count)"
Write-Output "Size:  $sizeKb KB"
Write-Output "SHA256: $hash"
