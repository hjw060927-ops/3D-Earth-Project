
@echo off
cd /d "%~dp0"

start "Earth3D Server" py -m http.server 5501

timeout /t 2 /nobreak >nul

start "" "http://localhost:5501/index.html"
