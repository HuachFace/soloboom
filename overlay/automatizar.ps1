param([switch]$Instalar)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction Stop).Source
$taskName = 'SoloBoom Overlay - Arranque automatico'

if ($Instalar) {
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    $action = New-ScheduledTaskAction -Execute (Get-Command powershell.exe).Source -Argument $arguments -WorkingDirectory $root
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $user
    $recovery = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($logon, $recovery) -Settings $settings -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Host '  Arranque y actualizaciones automaticas activados para este usuario.'
    exit
}

. (Join-Path $root 'actualizar.ps1')
$data = Join-Path $root 'data'
New-Item -ItemType Directory -Path $data -Force | Out-Null
$log = Join-Path $data 'automatico.log'

function Write-SoloBoomLog([string]$message) {
    Add-Content -LiteralPath $log -Value ("{0:u} {1}" -f (Get-Date), $message)
}

function Start-SoloBoomServer {
    Start-Process -FilePath $node -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $data 'servidor.log') -RedirectStandardError (Join-Path $data 'servidor-error.log')
}

$server = $null
$pending = ''
$nextCheck = [DateTime]::MinValue
$port = Get-SoloBoomPort
while ($true) {
    if ($server -and $server.HasExited) {
        Write-SoloBoomLog ("El servidor se cerro con codigo {0}." -f $server.ExitCode)
        $server.Dispose()
        $server = $null
    }
    # Si otra instancia ya sirve este puerto, espera a que se cierre.
    if (-not $server -and -not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
        $server = Start-SoloBoomServer
        Write-SoloBoomLog 'Servidor iniciado.'
    }
    if ([DateTime]::UtcNow -ge $nextCheck) {
        $nextCheck = [DateTime]::UtcNow.AddHours(1)
        try {
            $latest = Get-SoloBoomVersion
            $pending = if ($latest -ne (Get-SoloBoomInstalledVersion)) { $latest } else { '' }
            if ($pending) { Write-SoloBoomLog "Version pendiente: $pending." }
        } catch {
            Write-SoloBoomLog "No se pudo consultar GitHub: $($_.Exception.Message)"
        }
    }
    if ($pending -and $server -and -not (Test-SoloBoomStreamingApp)) {
        $update = $null
        try {
            $update = Get-SoloBoomUpdate $pending
            if (-not (Test-SoloBoomStreamingApp)) {
                if (-not $server.HasExited) {
                    Stop-Process -InputObject $server -ErrorAction Stop
                    if (-not $server.WaitForExit(5000)) { throw 'El servidor no se cerro a tiempo.' }
                }
                $server.Dispose()
                $server = $null
                if (-not (Test-SoloBoomStreamingApp)) {
                    Install-SoloBoomUpdate $update
                    Write-SoloBoomLog "Version instalada: $pending."
                    $pending = ''
                }
                $server = Start-SoloBoomServer
            }
        } catch {
            Write-SoloBoomLog "No se pudo actualizar: $($_.Exception.Message)"
            $pending = ''
        } finally {
            if ($update) { Remove-SoloBoomStage $update.Stage }
        }
    }
    Start-Sleep -Seconds 5
}
