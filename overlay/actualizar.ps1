# Actualizacion automatica del overlay SoloBoom.
# Revisa si hay una version nueva en GitHub y, si la hay, reemplaza los archivos.
# NUNCA toca la carpeta "data" (clave de Riot, rango, historial) ni iniciar.bat.
# Si no hay internet o algo falla, no hace nada y el overlay arranca con la version actual.

$ErrorActionPreference = 'Stop'
$repo = 'HuachFace/soloboom'
$rama = 'estable'  # tu amigo solo recibe lo que se aprueba y se pasa a esta rama
$aqui = $PSScriptRoot
$archivoVersion = Join-Path $aqui 'version.txt'

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $info = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/commits/$rama" -Headers @{ 'User-Agent' = 'soloboom-overlay' } -TimeoutSec 8
    $nueva = $info.sha
    $actual = if (Test-Path $archivoVersion) { (Get-Content $archivoVersion -Raw).Trim() } else { '' }

    if ($nueva -eq $actual) {
        Write-Host '  Overlay al dia.'
        exit 0
    }

    Write-Host '  Hay una version nueva del overlay. Descargando...'
    $tmp = Join-Path $env:TEMP ('soloboom-update-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $zip = Join-Path $tmp 'overlay.zip'
    Invoke-WebRequest -Uri "https://codeload.github.com/$repo/zip/refs/heads/$rama" -OutFile $zip -UseBasicParsing -TimeoutSec 60
    Expand-Archive -Path $zip -DestinationPath $tmp -Force

    $origen = Get-ChildItem -Path $tmp -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'overlay\server.js') } | Select-Object -First 1
    if (-not $origen) { throw 'El archivo descargado no tiene la carpeta overlay.' }
    $origenOverlay = Join-Path $origen.FullName 'overlay'

    # copia todo menos data\ e iniciar.bat (iniciar.bat se esta ejecutando en este momento)
    robocopy $origenOverlay $aqui /E /XD data /XF iniciar.bat /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "No se pudieron copiar los archivos (codigo $LASTEXITCODE)." }

    Set-Content -Path $archivoVersion -Value $nueva -Encoding ASCII
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    Write-Host '  Overlay actualizado a la ultima version.'
}
catch {
    Write-Host "  No se pudo buscar actualizaciones (se usa la version actual): $($_.Exception.Message)"
}
exit 0
