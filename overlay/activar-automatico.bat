@echo off
title Arranque automatico de SoloBoom
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0automatizar.ps1" -Instalar
if errorlevel 1 echo No se pudo activar el arranque automatico.
pause
