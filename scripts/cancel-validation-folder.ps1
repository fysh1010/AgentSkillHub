param([Parameter(Mandatory=$true)][int]$ValidationPid)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# Only the isolated skill validation executable can own the dialog cancelled by this check.
$expectedExe = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../src-tauri/target/debug/agentskillhub.exe'))
$validationProcess = Get-Process -Id $ValidationPid
if ($validationProcess.Path -ine $expectedExe) { throw 'Refusing to control a process outside the skill validation target' }
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ValidationFolderDialog {
  public delegate bool EnumWindowProc(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowProc callback, IntPtr param);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder value, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder value, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@
for ($attempt = 0; $attempt -lt 50; $attempt++) {
  $pickerProcesses = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$ValidationPid" | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*FolderBrowserDialog*' })
  if ($pickerProcesses.Count) {
    $pickerIds = @($pickerProcesses | ForEach-Object { [uint32]$_.ProcessId })
    $matches = [System.Collections.Generic.List[object]]::new()
    $callback = [ValidationFolderDialog+EnumWindowProc]{ param($hwnd, $unused)
      [uint32]$windowPid = 0
      [void][ValidationFolderDialog]::GetWindowThreadProcessId($hwnd, [ref]$windowPid)
      if ($pickerIds -contains $windowPid -and [ValidationFolderDialog]::IsWindowVisible($hwnd)) {
        $caption = [System.Text.StringBuilder]::new(512)
        $class = [System.Text.StringBuilder]::new(128)
        [void][ValidationFolderDialog]::GetWindowText($hwnd, $caption, 512)
        [void][ValidationFolderDialog]::GetClassName($hwnd, $class, 128)
        $matches.Add([pscustomobject]@{ handle=$hwnd.ToInt64(); pid=$windowPid; caption=$caption.ToString(); class=$class.ToString() })
      }
      return $true
    }
    [void][ValidationFolderDialog]::EnumWindows($callback, [IntPtr]::Zero)
    $dialog = $matches | Where-Object { $_.class -eq '#32770' } | Select-Object -First 1
    if ($dialog) {
      if (-not [ValidationFolderDialog]::PostMessage([IntPtr]$dialog.handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Cannot cancel validation folder dialog' }
      $dialog | ConvertTo-Json -Compress
      exit 0
    }
  }
  Start-Sleep -Milliseconds 150
}
throw 'Native folder dialog for the validation process did not appear'
