# Emergency Backend

Standalone NestJS API for the Emergency Care Platform. PostgreSQL stores application data; Redis is used by the Socket.IO adapter when available.

## Run locally

1. Install Node.js 20+, pnpm 11, and Docker Desktop.
2. Copy `.env.example` to `.env`; set strong values for `JWT_SECRET` and `MFA_ENCRYPTION_KEY`.
3. Run `docker compose up -d` to start PostgreSQL and Redis.
4. Run `pnpm install`, `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:seed`, then `pnpm start:dev`.
5. API base URL: http://localhost:4000/api. Health check: http://localhost:4000/api/health.

Seeded demo staff share the password `CareDemo2026!`; change these credentials before deployment.
