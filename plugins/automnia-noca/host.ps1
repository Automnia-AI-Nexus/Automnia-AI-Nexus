# Run under Windows PowerShell with a private working directory and minimal environment.
$ErrorActionPreference = 'Stop'
$service = if ($env:AUTOMNIA_NOCA_SERVICE -eq 'computer') { 'Desktop' } else { $env:AUTOMNIA_NOCA_SERVICE }
$mutex = [Threading.Mutex]::new($false, ('Local\AutomniaNoca' + $service))
try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) { exit 22 }

# The one-file executable spawns a second process. Put this supervisor in
# a kill-on-close job before launching so both processes leave with it.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class DesktopJob {
    public static System.Threading.Tasks.Task WaitForEof() {
        return System.Threading.Tasks.Task.Run(() => Console.ReadLine());
    }
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr info, int size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    public static void Attach() {
        var job = CreateJobObject(IntPtr.Zero, null);
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, BasicLimitInformation.LimitFlags
        int size = IntPtr.Size == 8 ? 144 : 112;
        IntPtr info = Marshal.AllocHGlobal(size);
        try {
            Marshal.Copy(new byte[size], 0, info, size);
            Marshal.WriteInt32(info, 16, 0x2000);
            if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, info, size) ||
                !AssignProcessToJobObject(job, new IntPtr(-1))) throw new Win32Exception();
        } finally { Marshal.FreeHGlobal(info); }
        // The job handle is intentionally held until this supervisor exits.
    }
}
'@
[DesktopJob]::Attach()
$rsa = [Security.Cryptography.RSACng]::new(2048)
$req = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
    'CN=localhost', $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
    [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddIpAddress([Net.IPAddress]::Loopback)
$req.CertificateExtensions.Add($san.Build())
$now = [DateTimeOffset]::UtcNow
$cert = $req.CreateSelfSigned($now.AddMinutes(-1), $now.AddHours(8))
function Write-SessionPem($path, $label, $bytes) {
    $body = [Convert]::ToBase64String($bytes, [Base64FormattingOptions]::InsertLineBreaks)
    [IO.File]::WriteAllLines($path, @("-----BEGIN $label-----", $body, "-----END $label-----"), [Text.Encoding]::ASCII)
}
Write-SessionPem $env:NOCA_SERVICE_TLS_CERT_FILE 'CERTIFICATE' $cert.RawData
Write-SessionPem $env:NOCA_SERVICE_TLS_KEY_FILE 'PRIVATE KEY' ($rsa.Key.Export([Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob))
$rsa.Dispose()
$cert.Dispose()
if ($env:AUTOMNIA_CHROME) {
    $arguments = @('--remote-debugging-address=127.0.0.1', ('--remote-debugging-port=' + $env:AUTOMNIA_CDP_PORT),
        ('--user-data-dir="' + $env:BROWSER_USER_DATA_DIR + '"'), '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank')
    if ($env:BROWSER_HEADLESS -eq 'false') {
        $arguments = @('--new-window') + $arguments
        if ([IO.Path]::GetFileName($env:AUTOMNIA_CHROME) -eq 'msedge.exe') {
            $arguments = @('--edge-skip-compat-layer-relaunch') + $arguments
        }
        $browser = Start-Process -FilePath $env:AUTOMNIA_CHROME -ArgumentList $arguments -WindowStyle Normal -PassThru
    } else {
        $arguments = @('--headless=new') + $arguments
        $browser = Start-Process -FilePath $env:AUTOMNIA_CHROME -ArgumentList $arguments -WindowStyle Hidden -PassThru
    }
}
$child = Start-Process -FilePath $env:AUTOMNIA_NOCA_EXECUTABLE -WindowStyle Hidden -PassThru
try {
    # EOF also covers an unexpected Gateway exit.
    $inputTask = [DesktopJob]::WaitForEof()
    while (-not $child.HasExited -and -not $inputTask.Wait(250)) {}
} finally {
    if (-not $child.HasExited) { $child.Kill() }
    $mutex.ReleaseMutex()
}
