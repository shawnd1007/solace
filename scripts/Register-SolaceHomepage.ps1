[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$SolaceUrl,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$ServicesPath,
    [ValidateNotNullOrEmpty()][string]$LocalUrl
)

$ErrorActionPreference = 'Stop'

function Get-LineBody([string]$Line) {
    $Line -replace '(\r\n|\r|\n)$', ''
}

function Get-LineEnding([string]$Line) {
    [regex]::Match($Line, '(\r\n|\r|\n)$').Value
}

function Get-PrivateRoot([string]$Value) {
    $uri = $null
    if ([uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -and
        $uri.Scheme -eq 'https' -and $uri.Host.EndsWith('.ts.net', [StringComparison]::OrdinalIgnoreCase) -and
        -not $uri.UserInfo -and $uri.AbsolutePath -eq '/' -and -not $uri.Query -and -not $uri.Fragment) {
        return $uri.GetLeftPart([UriPartial]::Authority) + '/'
    }
}

function Get-LocalRoot([string]$Value) {
    $uri = $null
    if ([uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -and
        $uri.Scheme -eq 'http' -and $uri.HostNameType -eq [UriHostNameType]::IPv4 -and
        $uri.Host -match '^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)' -and
        -not $uri.UserInfo -and $uri.AbsolutePath -eq '/' -and -not $uri.Query -and -not $uri.Fragment) {
        return $uri.GetLeftPart([UriPartial]::Authority) + '/'
    }
}

function Get-YamlEncoding([byte[]]$Bytes) {
    if ($Bytes.Length -ge 4) {
        if ($Bytes[0] -eq 0 -and $Bytes[1] -eq 0 -and $Bytes[2] -eq 254 -and $Bytes[3] -eq 255) {
            return [Text.UTF32Encoding]::new($true, $true, $true)
        }
        if ($Bytes[0] -eq 255 -and $Bytes[1] -eq 254 -and $Bytes[2] -eq 0 -and $Bytes[3] -eq 0) {
            return [Text.UTF32Encoding]::new($false, $true, $true)
        }
    }
    if ($Bytes.Length -ge 3 -and $Bytes[0] -eq 239 -and $Bytes[1] -eq 187 -and $Bytes[2] -eq 191) {
        return [Text.UTF8Encoding]::new($true, $true)
    }
    if ($Bytes.Length -ge 2) {
        if ($Bytes[0] -eq 255 -and $Bytes[1] -eq 254) { return [Text.UnicodeEncoding]::new($false, $true, $true) }
        if ($Bytes[0] -eq 254 -and $Bytes[1] -eq 255) { return [Text.UnicodeEncoding]::new($true, $true, $true) }
    }
    return [Text.UTF8Encoding]::new($false, $true)
}

function Insert-ConfigLines([int]$Index, [string[]]$NewLines) {
    $keepNoTrailingNewline = $Index -eq $lines.Count -and -not (Get-LineEnding $lines[$Index - 1])
    if ($keepNoTrailingNewline) { $lines[$Index - 1] += $newline }
    for ($offset = 0; $offset -lt $NewLines.Length; $offset++) {
        $atUnterminatedEnd = $keepNoTrailingNewline -and $offset -eq $NewLines.Length - 1
        $line = if ($atUnterminatedEnd) { $NewLines[$offset] } else { $NewLines[$offset] + $newline }
        $lines.Insert($Index + $offset, $line)
    }
}

function Read-Scalar([string]$Line, [string]$Key) {
    $body = Get-LineBody $Line
    $match = [regex]::Match($body, '^(?<prefix> +(?<keyQuote>[\x22\x27]?)' + $Key + '\k<keyQuote>:[ ]*)(?<value>.*?)(?<suffix>[ ]+#.*|[ ]*)$')
    $scalar = $match.Groups['value'].Value
    $quote = ''
    if ($scalar -match "^(?<quote>['`"])(?<value>.*)\k<quote>$") {
        $quote = $Matches['quote']
        $scalar = $Matches['value']
    } elseif ($scalar -match '^[>|{\[\x22\x27&*!]') {
        throw "The Solace $Key uses YAML that needs to be edited by hand."
    }
    [pscustomobject]@{
        Value = $scalar
        Prefix = $match.Groups['prefix'].Value
        Suffix = $match.Groups['suffix'].Value
        Quote = $quote
        Ending = Get-LineEnding $Line
    }
}

$url = Get-PrivateRoot $SolaceUrl
if (-not $url) { throw 'Use the root HTTPS URL of a private Tailscale Serve route (*.ts.net).' }
if ($LocalUrl) {
    $homeUrl = Get-LocalRoot $LocalUrl
    if (-not $homeUrl) { throw 'Use the root HTTP URL of Solace on a private home Wi-Fi address.' }
}

$file = Get-Item -LiteralPath $ServicesPath
if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Choose the Homepage services YAML file directly.'
}
$path = $file.FullName
$originalBytes = [IO.File]::ReadAllBytes($path)
$encoding = Get-YamlEncoding $originalBytes
$preamble = $encoding.GetPreamble()
$original = $encoding.GetString($originalBytes, $preamble.Length, $originalBytes.Length - $preamble.Length)
$newline = [regex]::Match($original, '\r\n|\r|\n').Value
if (-not $newline) { $newline = [Environment]::NewLine }

$lines = [System.Collections.Generic.List[string]]::new()
foreach ($line in [regex]::Matches($original, '[^\r\n]*(?:\r\n|\r|\n|$)')) {
    if ($line.Length -gt 0) { $lines.Add($line.Value) }
}
function Set-HomepageCard([string]$Group, [string]$Name, [string]$Url, [string]$Description) {
    $groupPattern = "^-\s+(?:$Group|'$Group'|`"$Group`")\s*:\s*(?:#.*)?$"
    $cardPattern = "^\s*-\s+(?:$Name|'$Name'|`"$Name`")\s*:"
    $groups = @(for ($index = 0; $index -lt $lines.Count; $index++) {
        if ((Get-LineBody $lines[$index]) -cmatch $groupPattern) { $index }
    })
    if ($groups.Count -ne 1) { throw "The Homepage services YAML must contain one top-level $Group group." }
    $groupStart = $groups[0]
    $groupEnd = $lines.Count
    for ($index = $groupStart + 1; $index -lt $lines.Count; $index++) {
        if ((Get-LineBody $lines[$index]) -match '^-\s+') { $groupEnd = $index; break }
    }
    $items = @(for ($index = $groupStart + 1; $index -lt $groupEnd; $index++) {
        if ((Get-LineBody $lines[$index]) -match '^(?<spaces> +)-\s+\S') {
            [pscustomobject]@{ Index = $index; Indent = $Matches['spaces'].Length }
        }
    })
    $itemIndent = if ($items.Count) { ($items.Indent | Measure-Object -Minimum).Minimum } else { 4 }
    $directItems = @($items | Where-Object Indent -eq $itemIndent)
    $cards = @($directItems | Where-Object { (Get-LineBody $lines[$_.Index]) -match $cardPattern })
    $outsideCards = @(for ($index = 0; $index -lt $lines.Count; $index++) {
        if (($index -lt $groupStart -or $index -ge $groupEnd) -and (Get-LineBody $lines[$index]) -match $cardPattern) { $index }
    })
    if ($cards.Count -gt 1 -or $outsideCards.Count) {
        throw "Homepage has duplicate $Name cards or a $Name card outside $Group."
    }

    $cardEnd = $groupEnd
    if ($cards.Count -eq 1) {
        $cardStart = $cards[0].Index
        if ((Get-LineBody $lines[$cardStart]) -notmatch ($cardPattern + '\s*(?:#.*)?$')) {
            throw "The $Name card uses inline YAML. Review it before updating it."
        }
        $next = $directItems | Where-Object Index -gt $cardStart | Select-Object -First 1
        if ($next) { $cardEnd = $next.Index }
    }
    while ($cardEnd -gt $groupStart + 1 -and (Get-LineBody $lines[$cardEnd - 1]) -match '^\s*$') { $cardEnd-- }

    $targetIcon = 'mdi-notebook-outline'
    if ($cards.Count -eq 0) {
        $itemSpace = ' ' * $itemIndent
        $fieldSpace = ' ' * ($itemIndent + 4)
        Insert-ConfigLines $cardEnd @(
            ($itemSpace + "- $($Name):"),
            ($fieldSpace + 'icon: ' + $targetIcon),
            ($fieldSpace + 'href: ' + $Url),
            ($fieldSpace + 'description: ' + $Description)
        )
    } else {
        $properties = @(for ($index = $cardStart + 1; $index -lt $cardEnd; $index++) {
            if ((Get-LineBody $lines[$index]) -cmatch '^(?<spaces> +)(?<quote>[\x22\x27]?)(?<key>[A-Za-z][A-Za-z0-9_-]*)\k<quote>:') {
                [pscustomobject]@{ Index = $index; Indent = $Matches['spaces'].Length; Name = $Matches['key'] }
            }
        })
        $fieldIndent = if ($properties.Count) { ($properties.Indent | Measure-Object -Minimum).Minimum } else { $itemIndent + 4 }
        $missing = @()
        foreach ($field in @(@{ Name = 'icon'; Value = $targetIcon }, @{ Name = 'href'; Value = $Url })) {
            $matchesForField = @($properties | Where-Object { $_.Indent -eq $fieldIndent -and $_.Name -ceq $field.Name })
            if ($matchesForField.Count -gt 1) { throw "The $Name card has duplicate $($field.Name) fields." }
            if ($matchesForField.Count -eq 0) {
                $missing += (' ' * $fieldIndent) + $field.Name + ': ' + $field.Value
                continue
            }
            $fieldIndex = $matchesForField[0].Index
            $scalar = Read-Scalar $lines[$fieldIndex] $field.Name
            if ($field.Name -eq 'href' -and $scalar.Value) {
                $previousUrl = if ($Group -eq 'Home Wi-Fi') { Get-LocalRoot $scalar.Value } else { Get-PrivateRoot $scalar.Value }
                if ($previousUrl -eq $Url) { continue }
                if (-not $previousUrl -and $scalar.Value -notmatch '^http://(?:localhost|127\.0\.0\.1):8787/?$') {
                    throw "The $Name card has an unrelated URL. Review it before updating it."
                }
            }
            if ($scalar.Value -cne $field.Value) {
                $lines[$fieldIndex] = $scalar.Prefix + $scalar.Quote + $field.Value + $scalar.Quote + $scalar.Suffix + $scalar.Ending
            }
        }
        if ($missing.Count) { Insert-ConfigLines $cardEnd $missing }
    }
}

Set-HomepageCard 'My Apps' 'Solace' $url 'Private notes, lists, and journals'
if ($homeUrl) {
    Set-HomepageCard 'Home Wi-Fi' 'Solace Local' $homeUrl 'Open Solace on home Wi-Fi'
}

$updated = $lines -join ''
$backup = $null
if ($updated -cne $original) {
    $suffix = [guid]::NewGuid().ToString('N')
    $temp = Join-Path $file.DirectoryName ('.solace-homepage-' + $suffix + '.tmp')
    $backup = Join-Path $file.DirectoryName ($file.Name + '.before-solace-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $suffix.Substring(0, 8) + '.bak')
    try {
        [IO.File]::WriteAllBytes($temp, [byte[]]($preamble + $encoding.GetBytes($updated)))
        $current = [IO.File]::ReadAllBytes($path)
        if ([Convert]::ToBase64String($originalBytes) -cne [Convert]::ToBase64String($current)) {
            throw 'The Homepage services file changed during this update. Run the launcher again.'
        }
        [IO.File]::Replace($temp, $path, $backup)
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

[pscustomobject]@{ Changed = $null -ne $backup; ServicesPath = $path; Url = $url; LocalUrl = $homeUrl; BackupPath = $backup }
