<#
.SYNOPSIS
  Importa catálogos y saldos iniciales de "14° INVENTARIO CICEC 2026.xlsx" a un JSON
  compatible con el importador del Sistema de Control de Almacenes (app.js).
.DESCRIPTION
  Genera importacion_cicec.json en esta carpeta con:
  - 1 almacén general (CICEC)
  - Catálogo maestro con códigos únicos (prefijo por área) y categorías normalizadas
  - Saldos iniciales (> 0) como comprobante de apertura (INGRESO)
  Requiere PowerShell 5.1+ (.NET Framework, sin módulos externos).
.EXAMPLE
  .\importador_excel.ps1 -ExcelPath "C:\misdocs\misdocs\Misdocs\ML 2025\organización de ml\ALMACENES\14° INVENTARIO  CICEC 2026.xlsx"
#>
param(
  [string]$ExcelPath = 'C:\misdocs\misdocs\Misdocs\ML 2025\organización de ml\ALMACENES\14° INVENTARIO  CICEC 2026.xlsx',
  [string]$OutFile = (Join-Path $PSScriptRoot 'importacion_cicec.json')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not (Test-Path -LiteralPath $ExcelPath)) { throw "No se encontró el archivo: $ExcelPath" }

# Si Excel tiene el archivo abierto, trabajamos sobre una copia temporal
$workFile = Join-Path $env:TEMP ('cicec_import_' + [guid]::NewGuid().ToString('N') + '.xlsx')
Copy-Item -LiteralPath $ExcelPath -Destination $workFile -Force

function New-Id { return 'id_' + ([guid]::NewGuid().ToString('N')).Substring(0, 12) }
function Num([string]$s) {
  $v = 0.0
  if ([double]::TryParse(($s -replace ',', '.'), [System.Globalization.NumberStyles]::Any,
      [System.Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { return [math]::Round($v, 2) }
  return 0.0
}

$zip = [System.IO.Compression.ZipFile]::OpenRead($workFile)
try {
  # Shared strings
  $shared = @()
  $ss = $zip.GetEntry('xl/sharedStrings.xml')
  if ($ss) {
    $sr = New-Object System.IO.StreamReader($ss.Open())
    try { $ssXml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
    $nsS = New-Object System.Xml.XmlNamespaceManager($ssXml.NameTable)
    $nsS.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')
    foreach ($n in $ssXml.SelectNodes('//m:si', $nsS)) {
      $shared += (($n.SelectNodes('.//m:t', $nsS) | ForEach-Object { $_.InnerText }) -join '')
    }
  }

  # Relaciones y hojas
  $sr = New-Object System.IO.StreamReader($zip.GetEntry('xl/_rels/workbook.xml.rels').Open())
  try { $relsXml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
  $nsR = New-Object System.Xml.XmlNamespaceManager($relsXml.NameTable)
  $nsR.AddNamespace('r', 'http://schemas.openxmlformats.org/package/2006/relationships')
  $map = @{}
  foreach ($rel in $relsXml.SelectNodes('//r:Relationship', $nsR)) { $map[$rel.Id] = $rel.Target }

  $sr = New-Object System.IO.StreamReader($zip.GetEntry('xl/workbook.xml').Open())
  try { $wbXml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
  $nsW = New-Object System.Xml.XmlNamespaceManager($wbXml.NameTable)
  $nsW.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')
  $sheetMap = @{}
  foreach ($s in $wbXml.SelectNodes('//m:sheet', $nsW)) {
    $sheetMap[$s.name] = $s.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
  }

  function Get-Cell($row, [string]$col, $ns, $shared) {
    $rnum = [int]$row.r
    $c = $row.SelectSingleNode("m:c[@r=`"$col$rnum`"]", $ns)
    if (-not $c) { return '' }
    $v = $c.SelectSingleNode('m:v', $ns)
    $is = $c.SelectSingleNode('m:is/m:t', $ns)
    if ($is) { return $is.InnerText }
    if (-not $v) { return '' }
    if ($c.t -eq 's') {
      $idx = [int]$v.InnerText
      if ($idx -lt $shared.Count) { return $shared[$idx] }
      return ''
    }
    return $v.InnerText
  }

  function Map-Category([string]$sheet, [string]$catRaw, [string]$nameRaw) {
    $n = "$catRaw $nameRaw"
    if ($sheet -eq 'BD MATERIAL CONST') { return 'Materiales de construcción' }
    if ($sheet -eq 'BD EPPS') { return 'EPPs' }
    if ($sheet -eq 'BD MATERIAL DE ESCRITORIO') { return 'Material de escritorio' }
    # BD ACTIVOS FIJOS: clasificación heurística (revisable en el sistema)
    if ($n -match 'retro|excavador|volqueta|grua|rodillo|compactador|cargador|maquinaria') { return 'Maquinaria pesada' }
    if ($n -match 'camioneta|vehiculo|auto|moto|pickup|furgon') { return 'Vehículos livianos' }
    return 'Herramientas y equipos'
  }

  $defs = @(
    @{ sheet='BD MATERIAL CONST'; prefix='MC'; category='Materiales de construcción' },
    @{ sheet='BD EPPS'; prefix='EPP'; category='EPPs' },
    @{ sheet='BD ACTIVOS FIJOS'; prefix='AF'; category='' },
    @{ sheet='BD MATERIAL DE ESCRITORIO'; prefix='ESC'; category='Material de escritorio' }
  )

  $items = @()
  $stock = @{}
  $whId = New-Id
  $seen = @{}

  foreach ($d in $defs) {
    $rid = $sheetMap[$d.sheet]
    if (-not $rid -or -not $map.ContainsKey($rid)) { Write-Warning "Hoja no encontrada: $($d.sheet)"; continue }
    $target = $map[$rid]
    if ($target -notlike 'xl/*') { $target = 'xl/' + $target.TrimStart('/') }
    $entry = $zip.GetEntry($target)
    if (-not $entry) { continue }
    $sr = New-Object System.IO.StreamReader($entry.Open())
    try { $xml = [xml]$sr.ReadToEnd() } finally { $sr.Close() }
    $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)
    $ns.AddNamespace('m', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')

    foreach ($row in $xml.SelectNodes('//m:sheetData/m:row', $ns)) {
      $rnum = [int]$row.r
      if ($rnum -lt 8) { continue }
      $code = (Get-Cell $row 'B' $ns $shared).Trim()
      if ($code -eq '' -or $code -eq '---' -or $code -like '*#*') { continue }
      if ($code -notmatch '^[A-Za-z0-9][A-Za-z0-9\-_./]{1,20}$') { continue }

      $name = (Get-Cell $row 'C' $ns $shared).Trim()
      if ($name -eq '' -or $name -eq '---' -or $name -like '*#*') { continue }
      $catRaw = (Get-Cell $row 'D' $ns $shared).Trim()
      $unit = (Get-Cell $row 'F' $ns $shared).Trim()
      if ($unit -eq '---') { $unit = 'PZA' }
      if ($unit -eq '') { $unit = 'PZA' }
      $min = Num (Get-Cell $row 'I' $ns $shared)
      $qty = Num (Get-Cell $row 'J' $ns $shared)
      $loc = (Get-Cell $row 'E' $ns $shared).Trim()

      $newCode = $d.prefix + '-' + $code.ToUpper()
      if ($seen.ContainsKey($newCode)) { continue }
      $seen[$newCode] = $true

      $cat = if ($d.category) { $d.category } else { Map-Category $d.sheet $catRaw $name }
      $id = New-Id
      $items += [ordered]@{
        id = $id
        code = $newCode
        name = $name
        category = $cat
        unit = $unit.ToUpper()
        minStock = $min
        location = $loc
        notes = "Migrado de $($d.sheet) | código original: $code" + $(if ($catRaw) { " | categoría original: $catRaw" } else { '' })
        active = $true
      }
      if ($qty -gt 0) { $stock["${whId}__${id}"] = $qty }
    }
  }
} finally {
  $zip.Dispose()
  Remove-Item -LiteralPath $workFile -Force -ErrorAction SilentlyContinue
}

$openingLines = @()
foreach ($it in $items) {
  $k = "${whId}__$($it.id)"
  if ($stock.ContainsKey($k)) {
    $openingLines += [ordered]@{
      itemId = $it.id; code = $it.code; name = $it.name; unit = $it.unit
      qty = $stock[$k]; note = 'Saldo inicial migrado del Excel'
    }
  }
}

$companyName = 'MORALES LARRAZABAL M.L. CONSULTORÍA Y CONSTRUCCIONES S.R.L.'
$movement = [ordered]@{
  id = New-Id
  type = 'INGRESO'
  number = 'ING-000001'
  format = 'FOR-ALM-01'
  date = (Get-Date).ToString('o')
  originWarehouseId = ''
  destWarehouseId = $whId
  docRef = 'Inventario 14° CICEC 2026'
  supplier = 'Migración desde Excel'
  deliverer = 'Inventario físico'
  receiver = 'Encargado Almacén General'
  reason = 'Inventario inicial migrado'
  notes = "Catálogo migrado desde 14° INVENTARIO CICEC 2026.xlsx. $($items.Count) ítems, $($openingLines.Count) con saldo inicial. Agregar obras en Configuración."
  delivererSig = ''
  receiverSig = ''
  status = 'Emitido'
  createdBy = 'Importador Excel'
  createdAt = (Get-Date).ToString('o')
  lines = $openingLines
}
$movement.period = $movement.date.Substring(0, 7)
$movement.workId = $whId
$movement.workName = 'Almacén General ML'

$db = [ordered]@{
  version = 2
  company = [ordered]@{ name = $companyName; id = ''; address = 'Bolivia'; prefix = 'ML' }
  session = [ordered]@{ user = 'Administrador'; role = 'Administrador'; warehouseId = $whId; lastView = 'dashboard' }
  counters = [ordered]@{ INGRESO = 1; SALIDA = 0; TRANSFERENCIA = 0; DEVOLUCION = 0; AJUSTE = 0; PEDIDO = 0 }
  warehouses = @([ordered]@{ id = $whId; name = 'Almacén General ML'; type = 'GENERAL'; project = 'Oficina Central' })
  items = $items
  stock = $stock
  movements = @($movement)
  assets = @()
  orders = @()
  revision = 0
}

$json = $db | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText($OutFile, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "OK: $($items.Count) ítems, $($openingLines.Count) con saldo inicial -> $OutFile"
