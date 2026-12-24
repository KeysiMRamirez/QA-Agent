# Agente de QA

Una web app local donde un agente de Claude te ayuda a probar un portal web de principio a fin: lee la historia en Jira, pregunta lo que no está claro, diseña los casos, los registra en TestRail, los ejecuta en el navegador y genera el documento de evidencias. Tú decides qué se prueba y apruebas cada etapa importante.

![Pantalla de inicio con las historias en cuatro columnas](docs/inicio.png)

> Las capturas muestran una tienda ficticia. Este repositorio no incluye datos de ninguna empresa.

## Qué hace

1. **Entiende la historia.** La lee en Jira, la compara con tus reglas de negocio y te pregunta lo que falte.
2. **Diseña los casos.** Los agrupa por feature y avisa si alguno se parece a uno que ya existe, para no duplicarlo.
3. **Espera tu aprobación.** Puedes corregir o quitar casos antes de que registre algo en TestRail.
4. **Los registra y ejecuta.** Prueba en el navegador, guarda capturas y carga cada resultado en el test run.
5. **Genera el documento.** Cuando apruebas los resultados, llena tu plantilla de Word. Lo ves en la app y lo descargas en PDF.

![Ventana del agente con la conversación y los casos por revisar](docs/chat.png)

También puedes volver a correr un caso, un feature completo o solo los que fallaron. Cada caso conserva sus corridas anteriores.

![Detalle de un caso ejecutado, con sus datos, captura y pasos](docs/caso.png)

## Requisitos

- Windows con Microsoft Edge
- Node.js 20.12 o superior
- Un plan de Claude que incluya Claude Code, o una clave de API de Anthropic
- Una cuenta de TestRail
- Opcional: Jira Cloud, una base de datos Oracle o SQL Server, Postman CLI y Microsoft Word, para un PDF más fiel (sin él se usa Edge)

En macOS o Linux la app no se ha probado. Si tienes Edge, puedes intentarlo con `npm ci`, `npm run entrar` y `npm run app`.

## Instalación

1. Descarga o clona el repositorio.
2. Haz doble clic en `Iniciar.cmd`. La primera vez instala las dependencias, crea tu archivo `.env` y te pide entrar con tu cuenta de Claude.
3. Se abre `http://localhost:4173`. Deja abierta la ventana negra mientras trabajas.

## Configuración

En la sección **Configuración** de la app:

| Sección | Qué completar |
|---|---|
| Portal | Nombre, dirección y ambiente de prueba. Nunca producción |
| Jira | Dirección (`https://tu-empresa.atlassian.net`), clave del proyecto y estados en los que una historia está lista para probar, escritos igual que en tu Jira |
| TestRail | Dirección, nombre y número del proyecto |
| Base de datos | Servidores permitidos |

Los usuarios y claves van solo en `.env`:

| Variable | Para qué |
|---|---|
| `JIRA_USER`, `JIRA_TOKEN` | Tu correo y un [token de Atlassian](https://id.atlassian.com/manage-profile/security/api-tokens) |
| `DB_ORACLE_USER`, `DB_ORACLE_PASSWORD`, `DB_ORACLE_CONEXION` | Un usuario de base de datos con permisos de solo lectura |
| `TESTRAIL_USER`, `TESTRAIL_API_KEY` | Solo si usas la API de TestRail |
| `ANTHROPIC_API_KEY` | Opcional. Si la dejas vacía, se usa tu cuenta de Claude |

En TestRail, el agente trabaja por defecto en el navegador, como lo haría una persona. Para usar la API, cambia `testrail.modo` a `api` en `config/qa.config.json`.

### Adáptalo a tu proyecto

- **Reglas de negocio:** reemplaza el ejemplo de `conocimiento/reglas-negocio.md`. El agente agrega ahí tus respuestas.
- **Categorías:** cambia los módulos y tipos de cliente con **Casos > Editar categorías**.
- **Plantillas:** agrega tu Word en **Documentos**. Las marcas disponibles están en [`plantillas/LEEME.md`](plantillas/LEEME.md).
- **Logo y colores:** reemplaza `web/logo.png` y edita las variables al inicio de `web/estilo.css`.
- **Comportamiento del agente:** sus instrucciones están en `.claude/agents/qa.md`.

![Reglas de negocio agrupadas por tema](docs/reglas.png)

## Seguridad

- La app solo acepta conexiones desde tu propio equipo.
- El agente solo navega en los servidores que permites y en TestRail. Un enlace del portal, o el código de una prueba, podría llevar a otro sitio.
- La base de datos solo admite `SELECT`, y los datos personales se muestran enmascarados. Es una segunda barrera: la principal es un usuario sin permisos de escritura.
- El agente no puede leer `.env`, y la app solo consulta Jira: no cambia nada.
- Un caso no se puede marcar como Passed o Failed sin evidencia.
- El texto que lee el agente (historias, reglas, pantallas y resultados) se envía a Claude. Confirma que tu empresa lo permite antes de usarlo con información interna.

### Qué no se sube a Git

El `.gitignore` excluye `.env`, las sesiones, las conversaciones, la configuración, las reglas, los casos, los resultados y las plantillas. Para compartirlos con tu equipo, usa un repositorio privado y quita del `.gitignore` solo lo que necesiten. Nunca quites `.env`, `.perfil-navegador` ni `web/.datos`.

## Estructura

| Carpeta | Contenido |
|---|---|
| `web/` | La app: servidor, conexión con el agente e interfaz |
| `scripts/` | Comandos que usa el agente: casos, ejecución, Jira, TestRail, base de datos y documentos |
| `.claude/` | Instrucciones del agente y permisos |
| `config/`, `conocimiento/` | Configuración y reglas de negocio, con sus ejemplos |
| `casos/`, `ejecuciones/`, `sql/`, `tests/`, `postman/`, `plantillas/` | Tu trabajo. Empiezan vacías y no se suben a Git |

Construido con [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), [Playwright](https://playwright.dev) y JavaScript, sin framework de interfaz.

## Componentes de terceros

La fuente Source Sans 3 y docx-preview conservan sus licencias en `web/fuentes/LICENCIA.txt` y `scripts/lib/LICENCIA-docx-preview.txt`. Este proyecto no está afiliado a Anthropic, Atlassian ni TestRail.
