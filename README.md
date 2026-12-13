# GateMark — Device Attendance Admin (prototype)

Local school admin portal for **face + passcode** attendance with VF-style terminals. Admin-only — no student mobile app. Device LAN calls are **stubbed**; use the built-in simulator to punch without hardware.

## Quick start

```bash
npm install
npm run dev
```

- UI: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:8787/api/v1](http://localhost:8787/api/v1)

Local data uses PGlite in `.pglite/` (Postgres when `DATABASE_URL` is set for hosted publish). Seeded on first boot when empty (5 students, 2 devices, 1 open session).

## Admin pages

| Page | Path | What it does |
|------|------|----------------|
| Home | `/` | Brand hero + entry CTAs |
| Students | `/students` | CRUD + face/passcode enrollment status |
| Attendance | `/attendance` | List/filter punches; void corrections |
| Devices | `/devices` | Mock LAN device registry; bootstrap/config/ping stubs |
| Sessions | `/sessions` | Open/close attendance windows |
| Simulator | `/simulator` | Fire a face/passcode recognition into the webhook |

## Simulate a punch

1. Open **Simulator**.
2. Pick a device (e.g. Main Gate A) and a student who has the matching enrollment (Ali has both face and passcode).
3. Choose modality **face** or **passcode** → **Fire recognition**.
4. Check **Attendance** for the new punch (times display in Asia/Kuala_Lumpur).

API equivalent:

```bash
curl -s -X POST http://localhost:8787/api/v1/simulator/recognize \
  -H 'content-type: application/json' \
  -d '{"deviceId":"dev_gate_a","studentId":"STU2024001","modality":"face"}'
```

Webhook shape (what a real device would POST). `deviceKey` must match the key stored for that device (set at registration / seed; not returned by list APIs):

`POST /api/v1/webhooks/devices/{deviceId}/recognition`

```json
{
  "ip": "192.168.1.50",
  "personId": "STU2024001",
  "time": "2026-12-13T02:00:00.000Z",
  "deviceKey": "<device-secret>",
  "type": "face"
}
```

Admin API routes require a signed-in Cursor viewer on the hosted app (locally a simulated viewer is used).

## Stack

- Express + TypeScript + Postgres (`pg` / `@electric-sql/pglite` locally)
- React 19 + Vite + React Router
- Stub device connector (logs intended `:8060` calls; no real VF HTTP)

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | API + Vite together |
| `npm run seed` | Re-run seed (no-op if students exist) |
| `npm run build` | Build UI into `dist/` |
| `npm start` | Serve API (+ `dist` if built) |

## Scope notes

- v1 modalities: **face + passcode** only (fingerprint returns `501`).
- Enrollment never creates attendance rows; punches never enroll.
- Dedupes by `deviceId:personId:second:modality` plus a 90s same-student/device window.
