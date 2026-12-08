[CmdletBinding()]
param(
    [switch]$Tailscale,
    [switch]$SkipBuild,
    [switch]$UpdateHomepage,
    [ValidateRange(1, 65535)][int]$HttpsPort = 8443,
    [ValidatePattern('^(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$')]
    [string]$LocalAddress,
    [string]$HomepageServicesPath
)

$ErrorActionPreference = 'Stop'

function Assert-SolaceHealth([string]$Url) {
    $health = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 15 -UseBasicParsing
    if (-not $health.ok) { throw "Solace did not pass its health check at $Url." }
}

function Get-ServeStatus {
    $lines = @(tailscale serve status --json)
    if ($LASTEXITCODE -ne 0) {
        throw 'Tailscale Serve status could not be read. On Windows, run this script in an Administrator PowerShell.'
    }
    if ($lines.Count) { ConvertFrom-Json -InputObject ($lines -join [Environment]::NewLine) }
}

function Get-SolaceServeUrl($Status, [string]$Target, [int]$Port) {
    $existing = @($Status.Web.PSObject.Properties | Where-Object Name -Like "*:$Port")
    $tcpRule = if ($Status.TCP) { $Status.TCP.PSObject.Properties["$Port"] }
    $funnel = @($Status.AllowFunnel.PSObject.Properties | Where-Object { $_.Name -like "*:$Port" -and $_.Value })
    if ($existing.Count -eq 0 -and $null -eq $tcpRule -and $funnel.Count -eq 0) { return }

    $handler = if ($existing.Count -eq 1) { $existing[0].Value.Handlers.'/' }
    if ($null -ne $handler -and $handler.Proxy -in @($Target, "$Target/") -and $funnel.Count -eq 0) {
        return "https://$($existing[0].Name)"
    }
    throw "Tailscale port $Port already has another rule. Rerun with -HttpsPort and an unused port."
}

Push-Location -LiteralPath $PSScriptRoot
$previousLocalAddress = $env:SOLACE_LOCAL_ADDRESS
try {
    $composeFiles = @('-f', 'compose.yaml')
    if ($UpdateHomepage) {
        if (-not $LocalAddress -or -not $HomepageServicesPath) {
            throw 'Pass -LocalAddress and -HomepageServicesPath when using -UpdateHomepage.'
        }
        $homepageConfig = Get-Item -LiteralPath $HomepageServicesPath
        if ($homepageConfig.PSIsContainer) { throw 'Pass the path to Homepage services.yaml.' }
        if (-not (Get-NetIPAddress -AddressFamily IPv4 -IPAddress $LocalAddress -ErrorAction SilentlyContinue)) {
            throw "This PC does not have the home Wi-Fi address $LocalAddress. Pass its current address with -LocalAddress."
        }
        $env:SOLACE_LOCAL_ADDRESS = $LocalAddress
        $composeFiles += '-f', 'compose.home-wifi.yaml'
    }

    $config = @(docker compose @composeFiles config --format json)
    if ($LASTEXITCODE -ne 0) { throw 'Docker could not read the Solace Compose configuration.' }
    $ports = (ConvertFrom-Json -InputObject ($config -join "`n")).services.notes.ports
    $loopback = @($ports | Where-Object { $_.host_ip -eq '127.0.0.1' -and $_.target -eq 8787 })
    if ($loopback.Count -ne 1) { throw 'Solace needs one loopback port for local and Tailscale access.' }
    $target = "http://127.0.0.1:$($loopback[0].published)"
    if ($UpdateHomepage) {
        $homePort = @($ports | Where-Object { $_.host_ip -eq $LocalAddress -and $_.target -eq 8787 })
        if ($homePort.Count -ne 1) { throw 'Solace needs one port on the home Wi-Fi address.' }
        $localUrl = "http://${LocalAddress}:$($homePort[0].published)"
    }
    if ($Tailscale -or $UpdateHomepage) {
        $serveUrl = Get-SolaceServeUrl (Get-ServeStatus) $target $HttpsPort
    }

    if (-not $SkipBuild) {
        docker compose @composeFiles --progress plain build
        if ($LASTEXITCODE -ne 0) {
            throw 'The Solace image build failed. See the first Docker or build error above.'
        }
    }

    docker compose @composeFiles up --no-build --wait
    if ($LASTEXITCODE -ne 0) {
        throw 'The Solace container could not start or pass its Docker health check. See the service output above.'
    }

    Assert-SolaceHealth $target
    Write-Host "Solace is running at $target"
    if (-not ($Tailscale -or $UpdateHomepage)) { return }

    if (-not $serveUrl) {
        tailscale serve --bg "--https=$HttpsPort" $target
        if ($LASTEXITCODE -ne 0) { throw 'Tailscale Serve did not start. Review the Tailscale message above.' }
        $serveUrl = Get-SolaceServeUrl (Get-ServeStatus) $target $HttpsPort
        if (-not $serveUrl) { throw 'Tailscale did not report the private HTTPS route for Solace.' }
    }
    Write-Host "Solace is available at $serveUrl/"

    if ($UpdateHomepage) {
        Assert-SolaceHealth $localUrl
        Assert-SolaceHealth $serveUrl
        $registration = & (Join-Path $PSScriptRoot 'scripts\Register-SolaceHomepage.ps1') -SolaceUrl "$serveUrl/" -LocalUrl "$localUrl/" -ServicesPath $homepageConfig.FullName
        if ($registration.Changed) {
            Write-Host "Updated the Solace and Solace Local cards. Backup: $($registration.BackupPath)"
        } else {
            Write-Host 'Both Solace cards are already current on Homepage.'
        }
        Write-Host "Home Wi-Fi: $localUrl/"
    }
} finally {
    $env:SOLACE_LOCAL_ADDRESS = $previousLocalAddress
    Pop-Location
}
