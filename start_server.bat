@echo off
title Air Key — Companion Server
cd /d "%~dp0"
.\server\.venv\Scripts\python.exe -m server.main %*
pause
