<#
.SYNOPSIS
  Genera material-base-data.js y material_base.json a partir de "MATERIAL BASE.xlsx".
.DESCRIPTION
  Extrae los 688 insumos y los 21 grupos del catálogo oficial de la empresa,
  para enlazar el Pedido de Material con la base de datos de almacenes.
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\importador_material_base.ps1
#>
param(
  [string]$ExcelPath = 'C:\misdocs\misdocs\Misdocs\ML 2025\organización de ml\ALMACENES\MATERIAL BASE.xlsx',
  [string]$OutDir = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not (Test-Path -LiteralPath $ExcelPath)) { throw "No se encontró el archivo: $ExcelPath" }
$workFile = Join-Path $env:TEMP ('matbase_' + [guid]::NewGuid().ToString('N') + '.xlsx')
Copy-Item -LiteralPath $ExcelPath -Destination $workFile -Force

$zip = [System.IO.Compression.ZipFile]::OpenRead($workFile)
try {
  $shared = @()
  $sr = New-Object System.IO.StreamReader($zip.GetEntry('xl/sharedStrings.xml').Open())
  try { $ssXml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
  $nsS = New-Object System.Xml.XmlNamespaceManager($ssXml.NameTable)
  $nsS.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')
  foreach ($n in $ssXml.SelectNodes('//m:si', $nsS)) { $shared += (($n.SelectNodes('.//m:t', $nsS) | ForEach-Object { $_.InnerText }) -join '') }

  $sr = New-Object System.IO.StreamReader($zip.GetEntry('xl/worksheets/sheet1.xml').Open())
  try { $xml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
  $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)
  $ns.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')

  function Get-Cell($row, [string]$col) {
    $rnum = [int]$row.r
    $c = $row.SelectSingleNode("m:c[@r=`"$col$rnum`"]", $ns)
    if (-not $c) { return '' }
    $v = $c.SelectSingleNode('m:v', $ns)
    $is = $c.SelectSingleNode('m:is/m:t', $ns)
    if ($is) { return $is.InnerText }
    if (-not $v) { return '' }
    if ($c.t -eq 's') { $i = [int]$v.InnerText; if ($i -lt $shared.Count) { return $shared[$i] }; return '' }
    return $v.InnerText
  }

  $groups = [ordered]@{}
  $catalog = @()
  foreach ($row in $xml.SelectNodes('//m:sheetData/m:row', $ns)) {
    $rn = [int]$row.r
    $gid = (Get-Cell $row 'Y').Trim()
    $gname = (Get-Cell $row 'Z').Trim()
    if ($gid -match '^\d+$' -and $gname -ne '') { $groups[$gid] = $gname }

    if ($rn -ge 8) {
      $code = (Get-Cell $row 'Q').Trim()
      $name = (Get-Cell $row 'R').Trim()
      if ($code -eq '' -or $name -eq '' -or $name -eq '---') { continue }
      $unit = (Get-Cell $row 'S').Trim()
      $group = (Get-Cell $row 'T').Trim()
      $groupId = (Get-Cell $row 'U').Trim()
      if ($unit -eq '') { $unit = 'PZA' }
      $catalog += [ordered]@{ code = $code; name = $name; unit = $unit; group = $group; groupId = $groupId }
    }
  }
} finally {
  $zip.Dispose()
  Remove-Item -LiteralPath $workFile -Force -ErrorAction SilentlyContinue
}

$json = [ordered]@{ groups = $groups; items = $catalog } | ConvertTo-Json -Depth 8 -Compress
[System.IO.File]::WriteAllText((Join-Path $OutDir 'material_base.json'), ($catalog | ConvertTo-Json -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText((Join-Path $OutDir 'material-base-data.js'), ('window.MATERIAL_BASE = ' + $json + ';' + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
Write-Output "OK: $($catalog.Count) insumos, $($groups.Count) grupos -> material-base-data.js"
