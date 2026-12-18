# EWU NotesHub 

> **East West University — academic notes, shared freely..**
> A minimal academic notes-sharing platform — dark/light mode, glass UI, ZIP downloads.

---

## Project Structure

```
notown/
├── frontend/               ← All HTML, CSS, JS (open in browser)
│   ├── index.html          ← Home
│   ├── upload.html         ← Contribute notes
│   ├── download.html       ← Explore & download
│   ├── auth.html           ← Sign in / Create account
│   ├── dashboard.html      ← User dashboard
│   ├── reviews.html        ← Community reviews & feedback
│   └── assets/
│       ├── css/main.css    ← Design system (colors, components)
│       ├── fonts/          ← Funnel Display variable font
│       └── js/
│           ├── main.js     ← Shared: theme, API, icons, nav
│           ├── auth.js     ← Sign in / Sign up logic
│           ├── upload.js   ← Contribution form logic
│           ├── download.js ← Explore + ZIP download logic
│           ├── reviews.js  ← Reviews & complaints logic
│           └── dashboard.js← Dashboard: uploads + history
│
└── backend/                ← Node/Express API + Supabase
    ├── api/                ← Legacy PHP files; not used by the Node server
    ├── server.js           ← API routes, Supabase access, uploads, ZIP exports
    ├── package.json        ← Backend scripts and dependencies
    ├── supabase/schema.sql ← Database tables, storage bucket, and catalog seed
    └── .env.example        ← Supabase/server configuration template
```

---

## Setup with Supabase + Node

### Step 1 — Install prerequisites

Create a Supabase project and open its SQL Editor.

### Step 2 — Configure the backend

Copy `backend/.env.example` to `backend/.env`, then set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and a strong `SESSION_SECRET`. Keep the service-role key private and never put it in frontend code. Run [`backend/supabase/schema.sql`](backend/supabase/schema.sql) in the Supabase SQL Editor; this creates the tables, private `notes` Storage bucket, RPC, and seed catalog.

### Step 3 — Install dependencies and start everything

From the project root, run:

```sh
npm start
```

The root command installs frontend/backend dependencies when they are missing, then starts the Node API and Vite frontend together. Vite opens the site at `http://localhost:5173` and proxies `/api/*` to the backend at `http://localhost:3000`. Press `Ctrl+C` to stop both services.

Vite proxies `/api/*` to the backend at `http://localhost:3000`.

### Existing data

The Node backend is configured to use Supabase. Existing records and uploaded files must be imported separately before retiring their previous database. The configured source database was not reachable during this change, so no existing records or files were copied.

---

## Color Palette

| Token       | Light           | Dark            |
|-------------|-----------------|-----------------|
| Background  | `#EDEAE4`       | `#292D30`       |
| Foreground  | `#292D30`       | `#EDEAE4`       |
| Lime accent | `#B4F045`       | `#B4F045`       |
| Purple      | `#554BF9`       | `#554BF9`       |

## Font

**Funnel Display** (variable weight 100–900) — loaded locally from `assets/fonts/`.

---

## Authentication Rules

| Action                      | Guest | Signed in |
|-----------------------------|-------|-----------|
| Browse notes                | ✅    | ✅        |
| Download (≤2 courses)       | ✅    | ✅        |
| Download (3+ courses)       | ❌    | ✅        |
| Upload / contribute notes   | ❌    | ✅        |
| Write reviews               | ❌    | ✅        |
| Submit complaints           | ✅    | ✅        |
| Dashboard                   | ❌    | ✅        |

---

## Download as ZIP

Every download — single note or bulk — is delivered as a `.zip`:

- **Single note** → `NoteTitle.zip` (file + INFO.txt)
- **Bulk (multiple courses)** → `notown_YYYY-MM-DD.zip` with one folder per course + CONTENTS.txt per folder + root README.txt

---

## Troubleshooting

| Problem | Fix |
|---|---|
| API returns blank / 500 | Check the terminal running `npm run dev` |
| Database connection failed | Check `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env`, and run the Supabase schema |
| Uploads not saving | Confirm the private `notes` Storage bucket exists and the service-role key is valid |
| Font not loading | Confirm `FunnelDisplay.ttf` is in `frontend/assets/fonts/` |
| ZIP downloads fail | Confirm the note object exists in the private Supabase `notes` bucket |

---

*notown — DBMS project. Minimal. Functional. Yours.*
