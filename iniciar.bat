@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Solicite a TI a instalacao do Node.js no servidor.
  pause
  exit /b 1
)
start "TA-25N LAB - servidor" /min node "ponte\servidor.cjs"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8765/"
echo.
echo Endereco dos outros computadores: http://IP-DO-SERVIDOR:8765/
echo Para descobrir o IP execute ipconfig e consulte o endereco IPv4.
echo O servidor deve permanecer ligado e a porta 8765 liberada pela TI.
echo Para encerrar, feche a janela minimizada TA-25N LAB - servidor.
echo.
pause
