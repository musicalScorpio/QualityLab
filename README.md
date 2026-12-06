# QualityLab

QualityLab is one automated testing engine for any app. It discovers the app, then tries to break it.

It covers:

- API probes from OpenAPI
- UI screen checks with Playwright
- E2E crawl
- WCAG accessibility with axe
- Fuzzing with fast-check
- Adversarial and hostile-input testing

There are no strategy documents. The project is the tests.

## Requirements

- Node.js 20+
- Playwright browsers: `npx playwright install chromium`

## Quick start

Point QualityLab at any project:

```bash
node bin/qualitylab.js init --project ../my-app
```

Edit the generated `.qualitylab.json` and set the app URLs.

```bash
node bin/qualitylab.js discover --project ../my-app
node bin/qualitylab.js run --project ../my-app
```

Run only the attack suites:

```bash
node bin/qualitylab.js attack --project ../my-app
```

Run selected suites:

```bash
node bin/qualitylab.js run --project ../my-app --suites api,accessibility
```

Reports are written to `.qualitylab/reports/` in the target project.

## Commands

| Command | Purpose |
|---|---|
| `init` | Create config and app manifest |
| `discover` | Understand the app and write `.qualitylab/app.json` |
| `run` | Run all configured suites |
| `attack` | Run fuzzing and adversarial suites |
| `list` | Show suites |
| `doctor` | Check the local setup |

## Config

```json
{
  "name": "My App",
  "web": {
    "baseURL": "http://127.0.0.1:5173"
  },
  "api": {
    "baseURL": "http://127.0.0.1:8000",
    "openapi": "/openapi.json"
  },
  "auth": {
    "login": {
      "url": "/auth/login",
      "body": {
        "email": "user@example.com",
        "password": "password"
      },
      "tokenPath": "token"
    },
    "ui": {
      "storage": {
        "token": "$token"
      }
    }
  }
}
```

Environment overrides:

- `QUALITYLAB_WEB_URL`
- `QUALITYLAB_API_URL`
- `QUALITYLAB_OPENAPI`
- `QUALITYLAB_AUTH_TOKEN`
- `QUALITYLAB_REPORT_DIR`

## What discovery understands

- Frontend projects with React, Vue, Svelte, Next, Vite, or a `frontend/` directory
- Backend projects using FastAPI, Flask, Django, Express, Koa, Fastify, or Nest
- OpenAPI JSON files and live `/openapi.json` endpoints
- React Router `path="..."` declarations
- Declared factory surfaces in `.factory/config.json`

## Layout

```text
bin/                 CLI entry point
src/                 config, discovery, manifest, http, browser, runner, report
src/suites/          api, ui, e2e, accessibility, fuzzing, adversarial
test/                engine tests (node --test)
examples/            example config
```

That is the whole project.

## Develop

```bash
npm install
npx playwright install chromium
npm test
node bin/qualitylab.js doctor --project ../my-app
```
