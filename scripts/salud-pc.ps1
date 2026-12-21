# Salud del PC para el modo nocturno. Solo lee: no cierra procesos ni borra archivos.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$so = Get-CimInstance Win32_OperatingSystem
$libreGB = [math]::Round($so.FreePhysicalMemory / 1MB, 1)
$totalGB = [math]::Round($so.TotalVisibleMemorySize / 1MB, 1)

# Tres muestras: un pico suelto no debe cambiar el diagnóstico.
$muestras = 1..3 | ForEach-Object {
    (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average
    if ($_ -lt 3) { Start-Sleep -Seconds 1 }
}
$cpu = [math]::Round(($muestras | Measure-Object -Average).Average)

$discos = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    [pscustomobject]@{
        Disco   = $_.DeviceID
        LibreGB = [math]::Round($_.FreeSpace / 1GB, 1)
        TotalGB = [math]::Round($_.Size / 1GB, 1)
    }
}
$discoMinimo = ($discos | Measure-Object LibreGB -Minimum).Minimum

$estado = 'BIEN'
if ($libreGB -le 2 -or $cpu -ge 80) { $estado = 'CARGADO' }
if ($libreGB -lt 1 -or $discoMinimo -lt 5) { $estado = 'CRÍTICO' }

"Estado: $estado"
"Fecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
"Procesador: $cpu %"
"Memoria libre: $libreGB de $totalGB GB"
$discos | ForEach-Object { "Disco $($_.Disco) $($_.LibreGB) GB libres de $($_.TotalGB)" }
''
'Procesos con más memoria:'
Get-Process | Group-Object ProcessName | ForEach-Object {
    [pscustomobject]@{
        Proceso  = $_.Name
        Cantidad = $_.Count
        MB       = [math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
    }
} | Sort-Object MB -Descending | Select-Object -First 8 | Format-Table -AutoSize | Out-String
