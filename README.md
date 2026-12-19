# GateMark — Device Attendance Admin

School admin portal for **face + passcode** attendance with VF105 terminals. Admin-only — no student mobile app.

## Device protocol: `:8080` vs `:8060`

| Stack | Port | Auth | Used by GateMark? |
|-------|------|------|-------------------|
| **DejaOS access sample** (`vf105_v12_access_sdk2.0`) | **8080** | `POST /login` → `Authorization: <accessToken>` | **Yes** (this repo) |
| Wiki Vbar VF HTTP (doc 640) | **8060** | body field `pass` | No — different paths (`/person/faceCreate`, `httpAddr`, …) |

Physical unit: `http://192.168.0.250:8080` (web login password `password`). Face + passcode verified on-device. Cloud VMs cannot reach that LAN IP — run the Mac service in [dzariq/attendance-local](https://github.com/dzariq/attendance-local). That service talks to the VF105, receives MQTT punches, pulls users, and pushes both to this cloud app.

Cloud ingest (set the same `GATEWAY_SECRET` on Render and on the Mac; never commit it):

- `POST /api/v1/gateway/punches` `{ deviceId, records: [{ userId, recognizedAt, modality, success }] }`
- `POST /api/v1/gateway/users` `{ deviceId, users: [{ userId, name, face, passcode }] }`
- Header: `Authorization: Bearer $GATEWAY_SECRET`

Live recognition push on the DejaOS sample is **MQTT** (`access_device/v2/event/access`), not wiki `httpAddr`. GateMark ingests punches automatically:

1. Background poll of device `/getRecord` every 2 seconds for bound LAN terminals
2. Local MQTT broker on port 1883; GateMark points the VF105 at this Mac and ingests `access_device/v2/event/access`
3. Manual `POST /api/v1/devices/{id}/records/pull` (Devices → Pull records)
4. Optional HTTP webhook (wiki shape or MQTT-bridged batch) at `/api/v1/webhooks/devices/{id}/recognition`
5. Built-in simulator (no hardware)

The Attendance page refreshes every 2 seconds so new punches show without a manual pull.

## Quick start

```bash
npm install
npm run dev
```

- UI: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:8787/api/v1](http://localhost:8787/api/v1)

Local data uses PGlite in `.pglite/` (Postgres when `DATABASE_URL` is set). Seeded on first boot when empty (5 students, VF105 @ `192.168.0.250:8080`, simulator device, 1 open session). Tenant = school. Each VF device is bound to one school class. Students and punches are scoped to school + class + device.

## Admin pages

| Page | Path | What it does |
|------|------|----------------|
| Home | `/` | Brand hero + entry CTAs |
| Schools | `/schools` | Add schools (tenants) |
| Classes | `/classes` | Create/edit classes; assign one VF device; start/end a GateMark-local session for that class device |
| Students | `/students` | Pull users from VF105; Delete removes person on GateMark and device |
| Attendance | `/attendance` | List/filter punches; live VF105 ingest; void corrections |
| Devices | `/devices` | Register LAN host:8080; assign to a class from Classes; bootstrap / config / ping / pull records |
| Sessions | `/sessions` | Open/close attendance windows; class sessions can also start/end on Classes |
| Simulator | `/simulator` | Fire a face/passcode recognition into the webhook |

## Mac LAN smoke test (physical VF105)

From a Mac that can open `http://192.168.0.250:8080/` (login password `password`):

```bash
# 1. Start GateMark on the Mac (same LAN as the terminal)
npm install && npm run dev

# 2. Confirm Devices shows VF105 Gate @ 192.168.0.250:8080
#    (seeded) or register it with api password `password`, port 8080.

# 3. Ping / bootstrap (must be on LAN — fails from Cloud)
curl -s -X POST http://localhost:8787/api/v1/devices/dev_vf105_gate/ping
curl -s -X POST http://localhost:8787/api/v1/devices/dev_vf105_gate/bootstrap
curl -s -X POST http://localhost:8787/api/v1/devices/dev_vf105_gate/config

# 4. Sync a 6-digit passcode to the device for a student
curl -s -X POST http://localhost:8787/api/v1/students/STU2024005/enrollment/passcode \
  -H 'content-type: application/json' \
  -d '{"deviceIds":["dev_vf105_gate"]}'

# 5. Face enroll requires a JPEG base64 photo
curl -s -X POST http://localhost:8787/api/v1/students/STU2024005/enrollment/face \
  -H 'content-type: application/json' \
  -d '{"replace":true,"deviceIds":["dev_vf105_gate"],"photoBase64":"<JPEG_BASE64>"}'

# 6. Face/passcode punches on the terminal appear on Attendance automatically.
#    Pull records is optional if you want an immediate manual sync.
curl -s -X POST http://localhost:8787/api/v1/devices/dev_vf105_gate/records/pull \
  -H 'content-type: application/json' \
  -d '{"page":0,"size":50}'
```

Direct device probes (no GateMark):

```bash
curl -s http://192.168.0.250:8080/getPublicConfig -H 'content-type: application/json' -d '{}'
curl -s http://192.168.0.250:8080/login -H 'content-type: application/json' \
  -d '{"userPassword":"password"}'
# Use returned data.accessToken as Authorization header (raw token, no Bearer prefix)
```

## Connector mapping (DejaOS :8080)

| GateMark action | Device HTTP |
|-----------------|-------------|
| Ping / bootstrap | `/login`, `/getConfig`, `/insertPermission` (`gm_always`) |
| Push config | `/setConfig` `{ sys: { pwd: 1 } }` (enables passcode UI) |
| Enroll face | `/insertUser` + `/insertKey` type `300` (`faceType: 0` + JPEG base64) |
| Issue passcode | `/insertUser` + `/insertKey` type `400` (6 digits) |
| Pull punches | `/getRecord` → attendance ingest |
| Pull users | `/getUser` (+ `/getKey` for face/passcode flags) → Students upsert |

## Simulate a punch (no hardware)

```bash
curl -s -X POST http://localhost:8787/api/v1/simulator/recognize \
  -H 'content-type: application/json' \
  -d '{"deviceId":"dev_vf105_gate","studentId":"STU2024001","modality":"face"}'
```

Webhook `deviceKey` must match the key stored for that device (set at registration / seed / bootstrap SN).

## Stack

- Express + TypeScript + Postgres (`pg` / `@electric-sql/pglite` locally)
- React 19 + Vite + React Router
- Real DejaOS `:8080` HTTP connector (LAN); simulator for offline demos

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
- Header School / Class / Device scope filters Students, Attendance, and Devices. Sessions stay GateMark-local.
- Bound LAN devices are polled for pass records, and MQTT access events are ingested live. Attendance refreshes without Pull records.
- A class owns one VF device. Assign that device on Classes.
- Start/end a class session on Classes. The session stays GateMark-local and is scoped to that class device.
- People are created on the VF105 only. GateMark Students stays Pull users + Delete.
