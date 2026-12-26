# 8i11

Bill's personal Next.js app: On This Day stories, text tools, health dashboards and coach, F1 predictions, games, and weather.

- **Live site:** https://8i11.vercel.app
- **Repo:** `boneshakerbike/8i11`
- **Hosting:** Vercel. A push to `main` goes live automatically. Each PR gets a preview.

## Do not break these rules

1. **Vercel previews share the production database.** Anything saved or deleted on a preview changes live data.
2. **Never use the production Turso values in a development environment.** Use a separate, empty dev database, or leave both Turso variables unset to use a local file.
3. **Never make the dev database by branching or copying production.** It stores live Oura, Google and COROS login tokens.
4. **Never connect or disconnect Oura on a preview.** There is one shared token row, so it changes the live connection.
5. **Never commit secrets, print them, or ask for them in chat.** `.env*` files are gitignored.
6. **Never commit directly to `main`.** Work on a branch and open a PR.

## Commands

```bash
npm ci                                # Install
npm run lint -- --max-warnings 0      # Must pass before a PR
npx vitest run                        # Must pass before a PR
npm run build                         # Must pass before a PR
npm start                             # Serve the build on http://localhost:3000
```

- Install, lint, tests and build need no environment variables.
- There is no database setup, migration or seed command. Tables are created automatically on first use. Do not invent one.
- To view the app, prefer `npm run build` then `npm start`. `npm run dev` has caused a reload loop in a cloud VM.

## Environment variables

**Needed to run the app in development**

| Variable | Value |
|---|---|
| `NEXTAUTH_SECRET` | Any long random text. Do not reuse the production value. |
| `NEXTAUTH_URL` | `http://localhost:3000` |
| `GUEST_PINS` | Comma-separated PINs for guest login. `GUEST_PIN` is the old single-PIN name and still works. |

**Add when needed**

| Variable | Used for |
|---|---|
| `ANTHROPIC_API_KEY` | AI features. Use a development key. |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Dev database. If unset, the app uses `data/posts.db`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Owner login. Local use needs its own GitHub OAuth app. |
| `ALLOWED_GITHUB_USERS` | Optional. Defaults to `boneshakerbike`. |
| `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET` | Oura |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Google Drive |
| `RIDEWITHGPS_API_KEY`, `RIDEWITHGPS_AUTH_TOKEN` | Ride with GPS. No OAuth. |
| `COROS_MCP_URL` | Optional. Defaults to the US server. COROS needs no key. |

**Keep in Vercel only:** production Turso values, `CRON_SECRET`, `FRAME_SECRET`, and `ADMIN_PIN` (Preview environment only).

- Routes check that `ANTHROPIC_API_KEY` is set before calling the API. In Antigravity, add it as an environment variable. A network secret alone makes AI routes return "not configured".
- Vercel sets the `VERCEL_*` variables. Do not add them by hand.
- Check what Vercel marks as "Development" before running `vercel env pull`. It could download production values.

## Who can sign in

| Sign-in | Works on | Access |
|---|---|---|
| GitHub (owner) | Live site, and localhost with its own OAuth app | Everything |
| Admin PIN | Vercel previews only | Coach, health and COROS. Not Google Drive or story changes. |
| Guest PIN | Everywhere | General pages, Oura and Ride with GPS. Not the coach or main health pages. |

GitHub login cannot return to a preview URL.

## Where to test

| Feature | Test on |
|---|---|
| Public pages, games, guest pages | Localhost or a preview |
| Coach, health, COROS | A preview with the Admin PIN. Saves reach the live database. |
| GitHub login, Google Drive, story changes | Localhost with the dev database |
| Oura connection | Localhost with the dev database |

Localhost callback URLs to register with each service:

- GitHub: `http://localhost:3000/api/auth/callback/github`
- Google: `http://localhost:3000/api/google/callback` (also the value of `GOOGLE_REDIRECT_URI`)
- Oura: `http://localhost:3000/api/oura/callback`

## Where things are

| Path | Contents |
|---|---|
| `src/app/` | Pages, with API routes in `src/app/api/` |
| `src/lib/` | Shared logic and database code |
| `src/proxy.ts` | Which routes need a login |
| `src/lib/auth.ts`, `owner.ts`, `owner_guard.ts` | Sign-in and owner checks |
| `src/lib/db.ts`, `src/lib/f1/db.ts` | Database tables and queries |
| `src/lib/models.ts` | All AI model names |
| `mr_bear/` | Standalone Python scripts |
| `docs/health-roadmap.md` | Source of truth for Health and Coach work |

## Code rules

- Use `snake_case` in `src/lib` and API routes. Match the surrounding file in components.
- Import with the `@/` alias, which points to `src/`.
- Import model names from `src/lib/models.ts`. Do not hardcode them in routes.
- Set page titles as `8i11 | Page Name`.
- Dates follow Mountain Time (`America/Denver`). Vercel runs in UTC, so get "today" from `mt_date_str()` in `src/lib/coaching/day.ts`.
- Enforce owner-only actions in the API route. Hiding a button is not a security check.
- Put tests in a `__tests__` folder next to the code.
- Read `docs/health-roadmap.md` before changing Health or Coach, and update its status section when the work lands.

## Working with Bill

- Be concise, direct and factual. Use short paragraphs or bullets.
- State conclusions and reasons explicitly.
- Do not use em dashes.
- After a change, say what to test, where to test it, and what the result should be.
