# Las actualizaciones siempre se descargan de la rama estable.
function Get-SoloBoomPort {
    if ($env:PORT -as [int]) { return [int]$env:PORT }
    try {
        $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'data\config.json') -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($config.port -as [int]) { return [int]$config.port }
    } catch {}
    return 3000
}

function Test-SoloBoomStreamingApp {
    return [bool](Get-Process -Name 'obs64', 'obs32', 'obs', 'Streamlabs Desktop', 'Streamlabs OBS' -ErrorAction SilentlyContinue)
}

# "League of Legends.exe" solo existe mientras hay una partida (desde la pantalla de carga hasta salir de ella).
# El cliente (lobby, selección de campeón) es otro programa y no cuenta.
function Test-SoloBoomEnPartida {
    return [bool](Get-Process -Name 'League of Legends' -ErrorAction SilentlyContinue)
}

# El servidor del overlay que ya escucha en el puerto (por ejemplo, después de que esta tarea se reinició sola).
function Get-SoloBoomServidorActivo([int]$port) {
    $con = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $con) { return $null }
    $info = Get-CimInstance Win32_Process -Filter "ProcessId = $($con.OwningProcess)" -ErrorAction SilentlyContinue
    if (-not $info -or $info.Name -ne 'node.exe' -or $info.CommandLine -notmatch 'server\.js') { return $null }
    return Get-Process -Id $con.OwningProcess -ErrorAction SilentlyContinue
}

function Get-SoloBoomVersion {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $info = Invoke-RestMethod -Uri 'https://api.github.com/repos/HuachFace/soloboom/commits/estable' -Headers @{ 'User-Agent' = 'soloboom-overlay'; 'Cache-Control' = 'no-cache' } -TimeoutSec 8 -ErrorAction Stop
    if ($info.sha -notmatch '^[a-f0-9]{40}$') { throw 'GitHub no devolvio una version valida.' }
    return $info.sha
}

function Get-SoloBoomInstalledVersion {
    $file = Join-Path $PSScriptRoot 'version.txt'
    if (Test-Path -LiteralPath $file) { return (Get-Content -LiteralPath $file -Raw).Trim() }
    return ''
}

function Remove-SoloBoomStage($stage) {
    $parent = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')
    if ($stage -and ([IO.Path]::GetDirectoryName($stage) -eq $parent) -and ([IO.Path]::GetFileName($stage) -match '^soloboom-update-[a-f0-9]{32}$')) {
        Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Get-SoloBoomUpdate([string]$version) {
    if ($version -notmatch '^[a-f0-9]{40}$') { throw 'Version invalida.' }
    $ProgressPreference = 'SilentlyContinue'
    $stage = Join-Path ([IO.Path]::GetFullPath($env:TEMP)) ('soloboom-update-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $stage -ErrorAction Stop | Out-Null
    try {
        $zip = Join-Path $stage 'overlay.zip'
        Invoke-WebRequest -Uri "https://codeload.github.com/HuachFace/soloboom/zip/$version" -OutFile $zip -UseBasicParsing -TimeoutSec 60 -ErrorAction Stop
        Expand-Archive -LiteralPath $zip -DestinationPath $stage -ErrorAction Stop
        $source = Join-Path $stage "soloboom-$version\overlay"
        foreach ($file in 'server.js','public\lp.html','public\panel.html','public\torneo.html','actualizar.ps1') {
            if (-not (Test-Path -LiteralPath (Join-Path $source $file) -PathType Leaf)) { throw "Falta $file en la descarga." }
        }
        & node --check (Join-Path $source 'server.js')
        if ($LASTEXITCODE -ne 0) { throw 'El servidor descargado no pasa la revision de sintaxis.' }
        return [pscustomobject]@{ Stage = $stage; Source = $source; Version = $version }
    } catch {
        Remove-SoloBoomStage $stage
        throw
    }
}

function Install-SoloBoomUpdate($update) {
    $root = $PSScriptRoot
    $backup = Join-Path $update.Stage 'respaldo'
    $files = Get-ChildItem -LiteralPath $update.Source -File -Recurse -Force | ForEach-Object {
        $rel = $_.FullName.Substring($update.Source.Length + 1)
        if ($rel -notmatch '^(data([\\/]|$)|iniciar\.bat$|version\.txt$)') {
            [pscustomobject]@{ Relative = $rel; Source = $_.FullName; Target = Join-Path $root $rel }
        }
    }
    $versionFile = Join-Path $root 'version.txt'
    $copied = [System.Collections.Generic.List[object]]::new()
    $oldVersion = Get-SoloBoomInstalledVersion
    try {
        foreach ($file in $files) {
            $saved = Join-Path $backup $file.Relative
            if (Test-Path -LiteralPath $file.Target -PathType Container) { throw "Se esperaba un archivo: $($file.Relative)." }
            if (Test-Path -LiteralPath $file.Target -PathType Leaf) {
                New-Item -ItemType Directory -Path (Split-Path $saved) -Force -ErrorAction Stop | Out-Null
                Copy-Item -LiteralPath $file.Target -Destination $saved -ErrorAction Stop
            }
            $copied.Add($file)
            New-Item -ItemType Directory -Path (Split-Path $file.Target) -Force -ErrorAction Stop | Out-Null
            Copy-Item -LiteralPath $file.Source -Destination $file.Target -Force -ErrorAction Stop
        }
        Set-Content -LiteralPath $versionFile -Value $update.Version -Encoding ASCII -ErrorAction Stop
    } catch {
        foreach ($file in $copied) {
            $saved = Join-Path $backup $file.Relative
            if (Test-Path -LiteralPath $saved -PathType Leaf) {
                Copy-Item -LiteralPath $saved -Destination $file.Target -Force -ErrorAction Continue
            } elseif (Test-Path -LiteralPath $file.Target -PathType Leaf) {
                Remove-Item -LiteralPath $file.Target -Force -ErrorAction Continue
            }
        }
        if ($oldVersion) { Set-Content -LiteralPath $versionFile -Value $oldVersion -Encoding ASCII -ErrorAction Continue }
        elseif (Test-Path -LiteralPath $versionFile -PathType Leaf) { Remove-Item -LiteralPath $versionFile -ErrorAction Continue }
        throw
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $update = $null
    try {
        if ((Test-SoloBoomStreamingApp) -or (Get-NetTCPConnection -LocalPort (Get-SoloBoomPort) -State Listen -ErrorAction SilentlyContinue)) {
            Write-Host '  La actualizacion espera a que cierres OBS Studio o Streamlabs Desktop y el overlay.'
        } else {
            $version = Get-SoloBoomVersion
            if ($version -eq (Get-SoloBoomInstalledVersion)) { Write-Host '  Overlay al dia.' }
            else {
                $update = Get-SoloBoomUpdate $version
                if (-not (Test-SoloBoomStreamingApp) -and -not (Get-NetTCPConnection -LocalPort (Get-SoloBoomPort) -State Listen -ErrorAction SilentlyContinue)) {
                    Install-SoloBoomUpdate $update
                    Write-Host '  Overlay actualizado a la ultima version.'
                }
            }
        }
    } catch {
        Write-Host "  No se pudo actualizar el overlay: $($_.Exception.Message)"
    } finally {
        if ($update) { Remove-SoloBoomStage $update.Stage }
    }
}
