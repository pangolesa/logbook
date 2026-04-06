@echo off
title Evidencija raspodele poslova - Server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo.
    echo  GRESKA: Node.js nije instaliran!
    echo  Preuzmite sa: https://nodejs.org
    echo.
    pause
    exit /b
)

if not exist node_modules (
    echo.
    echo  Instalacija paketa...
    echo.
    call npm install
    echo.
)

echo.
echo  Pokretanje servera...
echo.
node server.js
pause
