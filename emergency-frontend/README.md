# Emergency Frontend

Standalone Next.js frontend for the Emergency Care Platform.

## Run locally

1. Install Node.js 20+ and pnpm 11.
2. Copy `.env.example` to `.env.local` (default `NEXT_PUBLIC_API_URL=/api` is proxied to the backend).
3. Run `pnpm install` and `pnpm dev`.
4. Open http://localhost:3001 with the backend already running on port 4000.

The frontend uses live API data. It does not include a local database or mock API.
