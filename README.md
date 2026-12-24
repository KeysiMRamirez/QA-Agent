# QA Agent

A local web app where a Claude agent helps you test a web portal from start to finish. It reads the Jira story, asks about anything unclear, designs the test cases, logs them in TestRail, runs them in the browser, and generates the evidence document. You decide what gets tested and approve every key step.

![Home screen with stories sorted into four columns](docs/inicio.png)

> The screenshots show a fictional online store. This repository contains no company data. The app interface and the agent's messages are currently in Spanish.

## What it does

1. **Understands the story.** It reads the story in Jira, compares it with your business rules, and asks you about anything missing.
2. **Designs the test cases.** It groups them by feature and warns you when one looks like an existing case, so you don't end up with duplicates.
3. **Waits for your approval.** You can edit or remove cases before anything is logged in TestRail.
4. **Logs and runs them.** It tests in the browser, takes screenshots, and records each result in the test run.
5. **Generates the document.** Once you approve the results, it fills in your Word template. You can preview it in the app and download it as a PDF.

![Agent window with the conversation and the cases to review](docs/chat.png)

You can also rerun a single case, a whole feature, or only the cases that failed. Each case keeps its previous runs.

![Details of an executed case, with its data, screenshot, and steps](docs/caso.png)

## Requirements

- Windows with Microsoft Edge
- Node.js 20.12 or later
- A Claude plan that includes Claude Code, or an Anthropic API key
- A TestRail account
- Optional: Jira Cloud, an Oracle or SQL Server database, Postman CLI, and Microsoft Word for more accurate PDFs (Edge is used if Word isn't installed)

The app has not been tested on macOS or Linux. If you have Edge installed, you can try `npm ci`, `npm run entrar` (sign in), and `npm run app`.

## Installation

1. Download or clone the repository.
2. Double-click `Iniciar.cmd`. The first time, it installs the dependencies, creates your `.env` file, and asks you to sign in with your Claude account.
3. The app opens at `http://localhost:4173`. Keep the terminal window open while you work.

## Configuration

Open the settings screen, the last item in the app menu:

| Section | What to fill in |
|---|---|
| Portal | Name, URL, and test environment. Never production |
| Jira | URL (`https://your-company.atlassian.net`), project key, and the statuses that mean a story is ready to test, spelled exactly as in your Jira |
| TestRail | URL, project name, and project number |
| Database | Allowed servers |

Usernames and passwords go only in `.env`:

| Variable | Purpose |
|---|---|
| `JIRA_USER`, `JIRA_TOKEN` | Your email and an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) |
| `DB_ORACLE_USER`, `DB_ORACLE_PASSWORD`, `DB_ORACLE_CONEXION` | A read-only database user and its connection string |
| `TESTRAIL_USER`, `TESTRAIL_API_KEY` | Only needed if you use the TestRail API |
| `ANTHROPIC_API_KEY` | Optional. If empty, your Claude account is used |

By default, the agent works in TestRail through the browser, as a person would. To use the API instead, set `testrail.modo` to `api` in `config/qa.config.json`.

### Adapt it to your project

- **Business rules:** replace the example in `conocimiento/reglas-negocio.md`, which is created the first time you start the app. The agent adds your answers there.
- **Categories:** edit the portal modules and customer types from the test cases screen.
- **Templates:** add your Word template from the documents screen. The available placeholders are listed in [`plantillas/LEEME.md`](plantillas/LEEME.md).
- **Logo and colors:** replace `web/logo.png` and edit the variables at the top of `web/estilo.css`.
- **Agent behavior:** its instructions are in `.claude/agents/qa.md`.

![Business rules grouped by topic](docs/reglas.png)

## Security

- The app only accepts connections from your own computer.
- The agent's navigation is limited to TestRail and the servers you allow. A link on the portal, or the code in a test, could still lead to another site.
- Database access only allows `SELECT`, and personal data is masked. This is a second line of defense: the main one is a database user without write permissions.
- The agent cannot read `.env`, and the app only reads from Jira. It never changes anything there.
- A case cannot be marked as Passed or Failed without evidence.
- The text the agent reads (stories, rules, screens, and results) is sent to Claude. Make sure your company allows this before using it with internal information.

### What stays out of Git

`.gitignore` excludes `.env`, sessions, conversations, settings, business rules, test cases, results, and templates. To share them with your team, use a private repository and remove only the entries you need from `.gitignore`. Never remove `.env`, `.perfil-navegador`, or `web/.datos`.

## Project structure

| Folder | Contents |
|---|---|
| `web/` | The app: server, agent connection, and interface |
| `scripts/` | Commands the agent uses for test cases, runs, Jira, TestRail, databases, and documents |
| `.claude/` | Agent instructions and permissions |
| `config/`, `conocimiento/` | Settings and business rules, with examples |
| `casos/`, `ejecuciones/`, `sql/`, `tests/`, `postman/`, `plantillas/` | Your work: test cases, runs, queries, automated tests, API collections, and templates. Not uploaded to Git |

Built with the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), [Playwright](https://playwright.dev), and plain JavaScript, with no UI framework.

## Third-party components

The Source Sans 3 font and docx-preview keep their own licenses, in `web/fuentes/LICENCIA.txt` and `scripts/lib/LICENCIA-docx-preview.txt`. This project is not affiliated with Anthropic, Atlassian, or TestRail.
