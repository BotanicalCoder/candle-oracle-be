# Candle Oracle

Candle Oracle is a multi market crypto and forex analysis workspace. The app is split into independently deployable services:

- `apps/api`: NestJS API. Owns authentication, analysis and research workflows, exchange integrations, and Postgres persistence.
- `apps/web`: React + Vite single page app. Static assets communicate with the API over HTTP.
The frontend and API run as separate processes and can be deployed to separate hosts. Each app has its own dependencies, lockfile, environment example, and build commands.

## Local development

Use Node.js 20 or newer:

```bash
cd apps/api
npm ci
cp .env.example .env
npm run dev
```

In another terminal:

```bash
cd apps/web
npm ci
cp .env.example .env.local
npm run dev
```

The API listens on `http://localhost:8787/api` and the React app on `http://localhost:5173`. The web app uses `VITE_API_BASE_URL` from `apps/web/.env.local`. The API loads its local `.env`; set `FRONTEND_ORIGIN=http://localhost:5173` there for credentialed browser requests.

## Build and run independently

Build each deployable app from its own folder:

```bash
(cd apps/api && npm run build)
(cd apps/web && npm run build)
```

Run the API from `apps/api` with `npm run start`. It requires the API runtime environment variables and Postgres database. The React build is static output in `apps/web/dist`; publish that directory to any static web host. Set `VITE_API_BASE_URL` at build time to the deployed API URL ending in `/api`. Configure the API's `FRONTEND_ORIGIN` to the exact deployed frontend origin (comma-separated origins are supported).

From `apps/api`, `npm run migrate:db` initializes the database tables.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for separate service deployment details and [docs/RUNBOOK_V1.md](docs/RUNBOOK_V1.md) for operational settings.

## Configuration

`apps/api/.env.example` documents API/database, OpenAI, market data, exchange, session, and risk settings. `apps/web/.env.example` documents the frontend API URL. Keep credentials out of source control. Live order submission is disabled by default.

## Project areas

- `apps/api/src/domain`, `apps/api/src/application`, and `apps/api/src/agents`: deterministic analysis policy and workflow orchestration.
- `apps/api/src/services`, `apps/api/src/data-access`, and `apps/api/src/infrastructure`: research, execution, provider, and persistence services.
- `apps/web/src/components`, `apps/web/src/hooks`, and `apps/web/src/lib`: React UI and view helpers.
- `apps/web/src`: Vite entrypoint, routing, and API client.
