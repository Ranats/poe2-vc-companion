@echo off
setlocal
cd /d "%~dp0"
title Lutia - Discord Go Live
if exist ".obs-lutia\bin\64bit\obs64.exe" (
  node src/obs-setup.mjs
) else (
  node src/doctor.mjs --check-obs
)
pause
