# SPACED / TASKS

A calm, monochrome habit, goal, and to-do tracker in the **SPACED** suite—built to turn long-term ambitions into realistic daily execution while keeping everyday errands cleanly out of the way.

---

## The SPACED Theme & Design Philosophy

**SPACED / TASKS** follows a strict monochrome visual language designed to remove visual noise and keep attention on what matters today:

- **Pure Monochrome Surfaces**: Dark-first (`#0E0E0E` canvas, `#161616` elevated surfaces, `#EAEAEA` primary text) with an instant Light mode (`#F4F4F4` canvas, `#FFFFFF` surfaces, `#141414` ink). Zero gradients, zero drop shadows, zero neon glow, and zero decorative clutter.
- **Hairline Hierarchy Over Nested Cards**: Sections and rows are separated by crisp `1px` borders and intentional whitespace rather than stacked card boxes.
- **Editorial Typography & Tabular Precision**: Clean `Inter` titles paired with `Space Mono` tabular numerals for counts, minute budgets, and `DD/MM/YYYY` dates so columns stay aligned and scannable at a glance.
- **Compact, Responsive Controls**: Tight action chips, toolbar buttons, and row icon controls keep dense milestone and to-do lists effortless to scan on both mobile PWA and desktop viewports.

---

## What Makes It Good (Core Strengths)

1. **Clean Separation Between Goals and Everyday To-Dos**
   - **Goals & Tasks** power your long-term milestones, daily time budgets, Goal `%` progress bars, and Activity heat-map.
   - **To-Dos** live in their own lightweight list so quick errands (*"Pay electricity bill"*, *"Pick up parcel"*) never skew your habit analytics or mark days as missed on your heat-map.
   - Completed to-dos automatically clear themselves **24 hours after the last change** (editing or unchecking resets or clears the timer), keeping your list naturally tidy.

2. **Human-Friendly 4:00 AM Logical Day**
   - Night owls aren't penalized at midnight. Any completion logged between `00:00` and `03:59` local time counts toward the previous logical day; the new day rolls over cleanly at `04:00 AM`.

3. **Smart Task Cadences Without Guilt Piles**
   - **`ONCE`**: Carries forward automatically until checked off, stays visible for the rest of its completion day, then clears the next day.
   - **`DAILY`**: Appears cleanly each day within its active window—missed past days are recorded honestly in Activity rather than piling up on Today.
   - **`WEEKLY` (`1–6/wk`)**: Tracks completions across Monday–Sunday weeks and automatically hides for the rest of the week once your weekly target is met.

4. **AI-Assisted Planning & Replanning (Plus Manual JSON)**
   - Built-in Gemini planning asks 4–6 clarifying questions tailored to your goal, deadline, and daily minute budget, then generates a realistic milestone-and-task schedule (capped at realistic daily load).
   - **Replan Mode** summarizes your actual progress, missed items, and current schedule to reshape remaining work from today onward without wiping historical completion logs.
   - Works even without an API key via copy-ready prompts and **Manual JSON** import/validation.

5. **Offline-First With Instant `UNDO` & Immutable History**
   - Every toggle, delete, replan, or clear action runs instantaneously against local storage and offers an immediate **`UNDO`** toast backed by monotonic tombstone reconciliation.
   - Editing or deleting a task never rewrites the past: Activity logs preserve immutable snapshots of task titles, goal titles, and minutes as they were when completed.

---

## How the App Works (4-Tab Workflow)

| Tab | Role | Key Capabilities |
| :--- | :--- | :--- |
| **`TODAY`** | Daily Cockpit | Shows today's scheduled Goal tasks grouped by Goal with done/minute totals, plus a **`TO-DO`** section at the bottom for pinned or due/overdue to-dos. |
| **`TO-DO`** | Quick Capture & Backlog | Inline quick-add bar with one-tap **Pin to Today**, `OPEN` / `DONE` filtering, `PINNED / DUE`, `UPCOMING`, and `INBOX` grouping, optional details modal (`DD/MM/YYYY` due date, notes, **Move to Goal**), and 24-hour auto-clear for completed items. |
| **`GOALS`** | Long-Term Structure | Active/Archived filtering, inline pencil icon for editing a goal's name/deadline, ordered milestones, numeric + bar progress up to the deadline, and **Create Plan** / **Replan**. |
| **`ACTIVITY`** | Consistency & Audit | Rolling 52-week monochrome heat-map (3 four-month pages or a single 12-month slide), day drill-down showing **`DONE`** timestamps and **`MISSED`** / **`PENDING`** items, and per-log deletion with `UNDO`. |

Open the top-right **Settings / About** icon to toggle Dark/Light theme, enable the optional **InfinitySpace Canvas** halftone backdrop (off by default in the workspace; always active on the login screen), switch between 4-month paginated or 12-month heat-map view, install the app as a PWA, or manage Cloud Sync.

---

## Tech Stack & Architecture

- **Frontend**: TypeScript, Vite, CSS custom properties & components via `@spaced/core`
- **Backend Proxy**: Express (`server.ts`) serving Vite middleware in development, static `dist/` in production, and server-side Gemini routes (`/api/plan/questions`, `/api/plan/generate`) via `@google/genai`
- **Persistence & Sync**:
  - **Local-First**: Immediate reads/writes to `localStorage` per signed-in username
  - **Cloud Sync (Optional)**: Last-Write-Wins (`updatedAt`) REST sync against Cloud Firestore (`/accounts/{username}/tasks/store` and `/accounts/{username}/tasks/todos`) and Firebase Realtime Database (`/accounts/{username}/tasks/prefs.json`)

---

## Quickstart (Local Development)

### Prerequisites
- Node.js (v22+ recommended, with `--experimental-strip-types` support for tests)
- `npm`

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` or configure secrets in your environment:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | For AI Plan / Replan | Server-side Gemini API key used by `/api/plan/*` routes (Manual JSON works without it). |
| `APP_URL` | Optional | Public URL where the app is hosted. |
| `VITE_FIREBASE_RTDB_URL` | Optional | Overrides the default Firebase RTDB REST endpoint for user preferences. |

### 3. Run the Development Server
```bash
npm run dev
```
The Express + Vite server listens on `http://localhost:3000`.

---

## Available Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Starts `server.ts` via `tsx` with Vite middleware on port `3000`. |
| `npm run build` | Builds the production frontend bundle into `dist/`. |
| `npm start` | Runs the production Express server (`node server.ts`) serving `dist/` and `/api/*`. |
| `npm run lint` | Runs TypeScript type-checking (`tsc --noEmit`). |
| `npm test` | Executes the unit & integration test suite (`tests/*.test.ts`). |
| `npm run compose-rules` | Composes `@spaced/core` base rules with `firestore.extension.rules` into `firestore.rules`. |

---

## Cloud Sync & Firestore Security Rules Notes

- **Goals, Milestones, Tasks & Logs** sync via `/accounts/{username}/tasks/store`.
- **Standalone To-Dos** sync via an isolated `/accounts/{username}/tasks/todos` document so Goals & Tasks sync continues working uninterrupted even if older rules are still live.
- If you manage or deploy the backing Firebase project, run `npm run compose-rules` (already reflected in `firestore.rules`) and deploy the updated `firestore.rules` so remote `/tasks/todos` sync is permitted alongside `/tasks/store`.
- Users can toggle **Cloud Sync** on/off or trigger **`SYNC NOW`** anytime from **Settings / About**.
