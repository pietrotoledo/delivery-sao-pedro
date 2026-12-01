# Mantém o site falando com a Evolution deste PC.
# Roda ao entrar no Windows e a cada 15 minutos (tarefa agendada "Evolution - atualizar tunel").
# Se o endereço do túnel salvo no site ainda responde, não faz nada. Se não responde, reinicia o túnel,
# pega o endereço novo e grava no segredo EVOLUTION_API_URL do Worker.

$ErrorActionPreference = "Continue"
$pasta = $PSScriptRoot
$projeto = Resolve-Path (Join-Path $pasta "..\..")
$estado = Join-Path $env:LOCALAPPDATA "evolution-tunel"
$arquivoUrl = Join-Path $estado "url-atual.txt"
$log = Join-Path $estado "log.txt"
New-Item -ItemType Directory -Force $estado | Out-Null

function Write-Log($texto) {
  $linha = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $texto"
  Add-Content -Path $log -Value $linha -Encoding utf8
  # Mantém só as últimas 500 linhas.
  $linhas = Get-Content $log -Encoding utf8
  if ($linhas.Count -gt 500) { $linhas | Select-Object -Last 500 | Set-Content $log -Encoding utf8 }
}

function Test-Evolution($url) {
  try {
    $resposta = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15
    return $resposta.Content -match "Evolution API"
  } catch { return $false }
}

# Só uma execução por vez: duas ao mesmo tempo recriariam o túnel uma por cima da outra.
$trava = New-Object System.Threading.Mutex($false, "Global\evolution-atualizar-tunel")
if (-not $trava.WaitOne(0)) { exit 0 }

try {
  # 1. Espera o Docker Desktop ficar pronto (ele abre junto com o Windows).
  $pronto = $false
  for ($i = 0; $i -lt 60; $i++) {
    docker info *> $null
    if ($LASTEXITCODE -eq 0) { $pronto = $true; break }
    Start-Sleep -Seconds 5
  }
  if (-not $pronto) { Write-Log "Docker não respondeu em 5 minutos."; exit 1 }

  Set-Location $pasta

  # 2. Se o endereço gravado no site ainda funciona, está tudo certo.
  $urlSalva = if (Test-Path $arquivoUrl) { (Get-Content $arquivoUrl -Raw).Trim() } else { "" }
  if ($urlSalva -and (Test-Evolution $urlSalva)) { exit 0 }

  # 3. Sobe a Evolution (se precisar) e reinicia o túnel para ter um endereço novo e conhecido.
  docker compose up -d *> $null
  $inicio = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  docker compose --profile tunnel up -d --force-recreate tunnel *> $null

  $url = $null
  for ($i = 0; $i -lt 30 -and -not $url; $i++) {
    Start-Sleep -Seconds 3
    $saida = (docker compose --profile tunnel logs --since $inicio tunnel 2>&1) -join "`n"
    $achados = [regex]::Matches($saida, "https://[a-z0-9-]+\.trycloudflare\.com")
    if ($achados.Count) { $url = $achados[$achados.Count - 1].Value }
  }
  if (-not $url) { Write-Log "O túnel não mostrou endereço."; exit 1 }

  # 4. Espera o endereço novo responder de fora.
  $ok = $false
  for ($i = 0; $i -lt 20; $i++) {
    if (Test-Evolution $url) { $ok = $true; break }
    Start-Sleep -Seconds 6
  }
  if (-not $ok) { Write-Log "Endereço novo não respondeu: $url"; exit 1 }

  # 5. Grava no site. O valor vai por arquivo, sem quebra de linha.
  $temp = Join-Path $estado "valor.tmp"
  [IO.File]::WriteAllText($temp, $url)
  Set-Location $projeto
  $resultado = cmd /c "npx wrangler secret put EVOLUTION_API_URL --name delivery-sao-pedro < `"$temp`" 2>&1"
  Remove-Item $temp -Force
  if (($resultado -join "`n") -notmatch "Success") {
    Write-Log "Falhou ao atualizar o site (login da Cloudflare pode ter expirado: rode 'npx wrangler login'). Saída: $(($resultado | Select-Object -Last 3) -join ' | ')"
    exit 1
  }

  Set-Content -Path $arquivoUrl -Value $url -Encoding utf8
  Write-Log "Site atualizado para $url"
} catch {
  Write-Log "Erro: $($_.Exception.Message)"
  exit 1
}
