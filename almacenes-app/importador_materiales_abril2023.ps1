<#
.SYNOPSIS
  Genera materiales-abril-2023-data.js y materiales_abril_2023.json a partir de "MATERIALES-ABRIL-2023.xlsx".
.DESCRIPTION
  Extrae ID, Descripción, U.M. y Precio Unitario (6.709 registros) como CATÁLOGO DE PRECIOS
  REFERENCIALES HISTÓRICOS (abril 2023). Las columnas Estado (E) y Clasificación (F) se IGNORAN
  por instrucción del usuario. No reemplaza el catálogo maestro de ítems.
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\importador_materiales_abril2023.ps1
#>
param(
  [string]$ExcelPath = 'C:\misdocs\misdocs\Misdocs\ML 2025\organización de ml\ALMACENES\MATERIALES-ABRIL-2023.xlsx',
  [string]$OutDir = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not (Test-Path -LiteralPath $ExcelPath)) { throw "No se encontró el archivo: $ExcelPath" }
$workFile = Join-Path $env:TEMP ('mat2023_' + [guid]::NewGuid().ToString('N') + '.xlsx')
Copy-Item -LiteralPath $ExcelPath -Destination $workFile -Force

$rows = @()
$zip = [System.IO.Compression.ZipFile]::OpenRead($workFile)
try {
  $shared = @()
  $ss = $zip.GetEntry('xl/sharedStrings.xml')
  if ($ss) {
    $ssXml = [xml](New-Object System.IO.StreamReader($ss.Open())).ReadToEnd()
    $nsS = New-Object System.Xml.XmlNamespaceManager($ssXml.NameTable)
    $nsS.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')
    foreach ($n in $ssXml.SelectNodes('//m:si', $nsS)) { $shared += (($n.SelectNodes('.//m:t', $nsS) | ForEach-Object { $_.InnerText }) -join '') }
  }

  $xml = [xml](New-Object System.IO.StreamReader($zip.GetEntry('xl/worksheets/sheet1.xml').Open())).ReadToEnd()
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

  foreach ($row in $xml.SelectNodes('//m:sheetData/m:row', $ns)) {
    if ([int]$row.r -lt 3) { continue }  # fila 1 título, fila 2 encabezado
    $id = (Get-Cell $row 'A').Trim()
    $name = (Get-Cell $row 'B').Trim()
    $unit = (Get-Cell $row 'C').Trim()
    $priceRaw = (Get-Cell $row 'D').Trim()
    # Columnas E (Estado) y F (Clasificación) se ignoran deliberadamente
    if ($name -eq '') { continue }
    $price = 0.0
    if ($priceRaw -match '^\d+([.,]\d+)?$') { $price = [Math]::Round([double]($priceRaw -replace ',', '.'), 4) }
    $rows += [ordered]@{ id = $id; name = $name; unit = $unit; price = $price }
  }
} finally {
  $zip.Dispose()
  Remove-Item -LiteralPath $workFile -Force -ErrorAction SilentlyContinue
}

$payload = [ordered]@{
  title = 'MATERIALES ABRIL 2023'
  period = '2023-04'
  note = 'Precios referenciales históricos de abril 2023. Columnas Estado y Clasificación ignoradas.'
  items = $rows
}
$json = $payload | ConvertTo-Json -Depth 6 -Compress
[System.IO.File]::WriteAllText((Join-Path $OutDir 'materiales_abril_2023.json'), ($payload | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText((Join-Path $OutDir 'materiales-abril-2023-data.js'), ('window.MATERIALES_ABRIL_2023 = ' + $json + ';' + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
Write-Output "OK: $($rows.Count) registros de precios referenciales (abril 2023) -> materiales-abril-2023-data.js"
