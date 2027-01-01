# Missing Pieces

A real-time digital event platform for a 90-minute team decision game, built with React, Express, Socket.IO, and SQLite.

## Local development

```powershell
npm ci
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001
- Local development Admin: `admin` / `admin123`

The local default is for development only. Production requires a configured Admin password. Organizer, Judge, and Team credentials are created from the Admin credential console.

## Production build and start

Use Node.js 22.12 or newer:

```powershell
npm ci
npm run build
npm start
```

The Express server serves the Vite `dist/` build and the API/Socket.IO from the same origin. Production startup fails if `dist/index.html` is missing. Set the following environment variables in the hosting platform (do not commit secrets):

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Yes | Set to `production` |
| `PORT` | Platform-provided | HTTP port assigned by the host |
| `TRUST_PROXY` | Azure/reverse proxy | Set to `true` only when deployed behind a trusted proxy, so client IP/session throttling use forwarded metadata |
| `DB_PATH` | Yes | Absolute path on persistent storage for the SQLite database |
| `ADMIN_PASSWORD` | First production bootstrap | Strong initial Admin password; replaces the insecure local `admin/admin123` seed if present |
| `ADMIN_USERNAME` | No | Bootstrap Admin username; defaults to `admin` |
| `CORS_ORIGINS` | No | Comma-separated exact origins only when the UI is hosted separately; leave empty for same-origin deployment |
| `VITE_API_URL` | No | Build-time API base URL only for a separately hosted API; omit for same-origin deployment |

On first production start, configure `ADMIN_PASSWORD` before starting the server. Keep all credentials in App Service application settings or a secret store. The password is stored as a scrypt hash; existing plaintext credentials are migrated to hashes during startup.

## Azure App Service

This version uses a local SQLite database and in-memory sessions/socket state. Deploy as **one Linux App Service instance only**:

1. Use the Node.js 22 runtime and deploy the repository with its lockfile.
2. Set the startup command to `npm start`; build with `npm ci && npm run build` in the deployment pipeline.
3. Enable App Service persistent storage and set `DB_PATH=/home/data/missing_pieces.sqlite`.
4. Configure `NODE_ENV=production` and a unique, strong `ADMIN_PASSWORD` in App Service settings.
5. Enable WebSockets. Keep the app at one instance and disable scale-out/slot sharing for live event traffic.
6. Bind the domain and enable HTTPS in App Service; the browser uses same-origin API and Socket.IO connections by default.
7. Back up the SQLite database regularly and test restoring a backup before a live event.

Do not run multiple instances or point multiple servers at the same SQLite file. SQLite file locking does not provide a supported multi-instance deployment model, and login sessions are held in memory. Multi-instance hosting requires migrating persistent state and sessions to shared services before scaling out.

For a separate frontend/API origin, set `VITE_API_URL` at build time and set `CORS_ORIGINS` to the exact HTTPS frontend origin. Do not use wildcard origins.
