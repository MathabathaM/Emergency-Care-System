# Emergency Frontend

Standalone Next.js frontend for the Emergency Care Platform.

## Run locally

1. Install Node.js 20+ and pnpm 11.
2. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_API_URL` to the running backend URL (default: `http://localhost:4000/api`).
3. Run `pnpm install` and `pnpm dev`.
4. Open http://localhost:3001.

The frontend uses live API data. It does not include a local database or mock API.
