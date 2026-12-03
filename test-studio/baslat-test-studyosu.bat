@echo off
chcp 65001 >nul
echo ===================================================================
echo Paralel Test ve Tutarlilik Analiz Studyosu Baslatiliyor...
echo Adres: http://127.0.0.1:8050
echo ===================================================================
cd /d "%~dp0"
start "" "http://127.0.0.1:8050"
"..\backend\.venv\Scripts\uvicorn.exe" app:app --host 127.0.0.1 --port 8050 --reload
