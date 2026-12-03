# Runs a command while telling Windows not to go to sleep, so the stock check on
# the home computer isn't cut off halfway. Windows can sleep again as soon as the
# command ends. This doesn't wake a sleeping computer and changes no settings.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/keep-awake.ps1 node scripts/check-availability.mjs
# Everything after the script name is the command to run.

Add-Type -Namespace StockCheck -Name Power -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern uint SetThreadExecutionState(uint flags);
'@

$ES_CONTINUOUS = [uint32]'0x80000000'
$ES_SYSTEM_REQUIRED = [uint32]'0x00000001'

[StockCheck.Power]::SetThreadExecutionState($ES_CONTINUOUS -bor $ES_SYSTEM_REQUIRED) | Out-Null
try {
  $exe = $args[0]
  $rest = @($args | Select-Object -Skip 1)
  & $exe @rest
  $code = $LASTEXITCODE
} finally {
  [StockCheck.Power]::SetThreadExecutionState($ES_CONTINUOUS) | Out-Null
}
exit $code
