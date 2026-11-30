@echo off
title Overlay SoloBoom
cd /d "%~dp0"
where node >nul 2>nul || (echo Falta instalar Node.js: https://nodejs.org  & pause & exit /b)
echo.
echo   Buscando actualizaciones...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0actualizar.ps1"
node server.js
pause
