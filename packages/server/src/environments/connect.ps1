# Installs a program from your Loft on this computer.
#
# It downloads the program into this user's home folder. ABOUT
#
# Loft puts $Title, $Name, $Connects, $Loft, $At, $Pin, $Word, $File, $Hash and $Anyway before it, or $Refused: `linkScript.ts`.

& {
  $ErrorActionPreference = 'Stop'
  # With it Windows' own PowerShell takes many times as long to get a file.
  $ProgressPreference = 'SilentlyContinue'
  if ($Refused) {
    Write-Host $Refused
    return
  }
  $program = Join-Path ([IO.Path]::GetTempPath()) "$Name-$([Guid]::NewGuid()).exe"
  try {
    if ($Pin) {
      # Nobody vouches for the certificate of a Loft at home. That it is this Loft, its key says, which nothing of
      # PowerShell asks for in all its versions. This curl comes with Windows.
      $status = & curl.exe --silent --show-error --insecure --pinnedpubkey "sha256//$Pin" --output $program --write-out '%{http_code}' "$At/link/files/$File"
      if ($LASTEXITCODE -ne 0) {
        throw "The download didn't come from this Loft."
      }
      if ($status -eq '503') {
        # Loft couldn't get it itself, and says so.
        throw [IO.File]::ReadAllText($program)
      }
      if ($status -ne '200') {
        throw "$At answered $status when it was asked for $File."
      }
    } else {
      try {
        Invoke-WebRequest -UseBasicParsing -Uri "$At/link/files/$File" -OutFile $program
      } catch {
        # What Loft says is in another place in each PowerShell.
        $said = $_.ErrorDetails.Message
        if (-not $said -and $_.Exception.Response.GetResponseStream) {
          $said = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd()
        }
        if ($said) {
          throw $said
        }
        throw
      }
    }
    # The hash is of the same Loft as the file. It tells of a file that arrived broken, and of nothing else.
    # Not by `Get-FileHash`: Windows' own PowerShell does not find it where the newer one has started it.
    $found = [Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($program))
    if (([BitConverter]::ToString($found) -replace '-', '') -ne $Hash) {
      throw 'The download was incomplete. Try again.'
    }
    # It puts itself where it stays.
    $words = $Connects.Split(' ') + @($Loft)
    if ($Word) {
      $words += @('--invitation', $Word)
    }
    if ($Pin) {
      $words += "--pin=$Pin"
    }
    if ($Anyway) {
      $words += $Anyway
    }
    & $program @words
  } finally {
    if (Test-Path -Path $program) {
      [IO.File]::Delete($program)
    }
    # They would hold for the next command in this window too, also where that has none.
    Remove-Item -Path Env:LOFT_FOLDER, Env:LOFT_SANDBOXES, Env:LOFT_ASLEEP, Env:LOFT_IMAGES -ErrorAction Ignore
  }
}
