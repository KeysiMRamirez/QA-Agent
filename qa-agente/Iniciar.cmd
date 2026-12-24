@echo off
chcp 65001 >nul
title Agente de QA
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js. Instala la version LTS desde https://nodejs.org o pidela a TI, y vuelve a abrir este archivo.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split(String.fromCharCode(46)).map(Number);process.exit(a>20||(a===20&&b>=12)?0:1)"
if errorlevel 1 (
  echo Tu version de Node.js es antigua. Instala la version LTS desde https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules\.package-lock.json (
  echo Instalando lo necesario. Solo ocurre la primera vez y puede tardar unos minutos.
  call npm ci
  if errorlevel 1 (
    echo La instalacion fallo. Copia el mensaje de arriba para revisarlo.
    pause
    exit /b 1
  )
)
if not exist .env copy .env.example .env >nul
node scripts\entrar.mjs
if errorlevel 1 (
  echo No se pudo iniciar sesion en Claude.
  pause
  exit /b 1
)
node web\servidor.mjs
pause
