$ErrorActionPreference = 'Stop'
$metadata = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'connection.json') -Raw | ConvertFrom-Json
$certificate = Join-Path $PSScriptRoot 'STREAM-LAN-Root.crt'
if ((Get-FileHash -LiteralPath $certificate -Algorithm SHA256).Hash.ToLower() -ne $metadata.certificate_sha256) { throw 'Certificate fingerprint mismatch. Obtain a fresh bundle from the server administrator.' }
$cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($certificate)
if (!(Test-Path -LiteralPath (Join-Path 'Cert:\CurrentUser\Root' $cert.Thumbprint))) {
    Import-Certificate -FilePath $certificate -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
}
Write-Host "STREAM certificate installed for your Windows account. Open $($metadata.url)"
