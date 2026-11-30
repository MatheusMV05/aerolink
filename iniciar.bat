@echo off
cd /d "%~dp0"
if not exist node_modules\@frutiger.js call npm ci
call npm start -- --open
pause
