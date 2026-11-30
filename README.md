# Missing Pieces

A real-time digital event platform for a 90-minute team decision game.

## Run

```powershell
npm install
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001

## Initial account

Only the hardcoded Master Admin account exists initially:

| Role  | Username | Password   |
| ----- | -------- | ---------- |
| Admin | `admin`  | `admin123` |

Organizer, Judge, and Team credentials must be issued and stored through the Admin credential console.

The backend uses `missing_pieces.sqlite` and real-time Socket.IO updates.
