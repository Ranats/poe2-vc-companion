@echo off
setlocal
cd /d "%~dp0"
title Lutia - Ctrl+C to stop
node src/main.mjs
if errorlevel 1 pause
