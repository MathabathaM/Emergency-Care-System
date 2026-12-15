# Emergency Care System

NestJS API (`emergency-backend`) and Next.js UI (`emergency-frontend`) for the Emergency Care Platform.

## Prerequisites

- Node.js 20+
- pnpm 11
- Docker Desktop (PostgreSQL and Redis via Compose)

## Setup

### 1. Backend

```bash
cd emergency-backend
cp .env.example .env
```

Set strong values for `JWT_SECRET` and `MFA_ENCRYPTION_KEY` in `.env`. Keep `DATABASE_URL` and `REDIS_URL` aligned with `compose.yaml` (user `ecp`, password `ecp_local_dev`, Postgres on port `5432`).

```bash
docker compose up -d
pnpm install
pnpm approve-builds --all
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm start:dev
```

If `pnpm` prints `ERR_PNPM_IGNORED_BUILDS`, run `pnpm approve-builds --all` then `pnpm install` again before migrate/seed/start.

- API: http://localhost:4000/api
- Health: http://localhost:4000/api/health
- Swagger: http://localhost:4000/docs

Seeded demo staff share the password `CareDemo2026!`. Change these credentials before deployment.

### 2. Frontend

In a second terminal:

```bash
cd emergency-frontend
cp .env.example .env.local
pnpm install
pnpm dev
```

Open http://localhost:3001. By default the UI calls `/api`, which Next.js proxies to `http://localhost:4000`. Keep the backend running or the UI will show a connection error.

If sign-in fails with a fetch/connection error, confirm http://localhost:4000/api/health works, then restart `pnpm start:dev` and `pnpm dev`.
