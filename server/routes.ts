import { timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { nanoid } from "nanoid";
import { sql, nowIso } from "./db.js";
import * as connector from "./device-connector.js";
import { requireViewer } from "./auth.js";
import {
  classRow,
  DEFAULT_SCHOOL_ID,
  findStudentForDevice,
  requireDeviceBound,
} from "./tenant.js";

export const api = Router();

function secretsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function rowDevice(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    lanHost: r.lan_host,
    port: r.port,
    siteId: r.site_id,
    schoolId: r.school_id ?? null,
    classId: r.class_id ?? null,
    schoolName: r.school_name ?? null,
    className: r.class_name ?? null,
    hasDeviceKey: Boolean(r.device_key),
    hasApiPassword: Boolean(r.api_password),
    status: r.status,
    lastSeenAt: r.last_seen_at,
    syncState: r.sync_state,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function deviceTarget(row: Record<string, unknown>) {
  return connector.targetFromRow(row);
}

function rowStudent(r: Record<string, unknown>) {
  return {
    id: r.id,
    userId: r.user_id ?? r.id,
    name: r.name,
    schoolId: r.school_id ?? null,
    classId: r.class_id,
    className: r.class_name,
    deviceId: r.device_id ?? null,
    status: r.status,
    enrollment: {
      face: Boolean(r.face_enrolled),
      passcode: Boolean(r.passcode_enrolled),
    },
    // Passcode shown only when explicitly requested (issue response); list hides value
    hasPasscode: Boolean(r.passcode),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowPunch(r: Record<string, unknown>) {
  return {
    punchId: r.id,
    studentId: r.student_id,
    studentName: r.student_name,
    deviceId: r.device_id,
    deviceName: r.device_name,
    schoolId: r.school_id ?? null,
    classId: r.class_id ?? null,
    sessionId: r.session_id,
    modality: r.modality,
    recognizedAt: r.recognized_at,
    status: r.status,
    dedupeKey: r.dedupe_key,
    createdAt: r.created_at,
  };
}

function rowSession(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    classId: r.class_id,
    className: r.class_name,
    siteId: r.site_id,
    deviceId: r.device_id,
    status: r.status,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
  };
}

async function findOpenSession(deviceId?: string | null) {
  if (deviceId) {
    const specific = await sql(
      `SELECT * FROM attendance_sessions
       WHERE status = 'open' AND device_id = $1
       ORDER BY opened_at DESC LIMIT 1`,
      [deviceId],
    );
    if (specific[0]) return specific[0];
    const device = await sql(`SELECT class_id FROM devices WHERE id = $1`, [
      deviceId,
    ]);
    if (device[0]?.class_id) {
      const byClass = await sql(
        `SELECT * FROM attendance_sessions
         WHERE status = 'open' AND class_id = $1
         ORDER BY opened_at DESC LIMIT 1`,
        [device[0].class_id],
      );
      if (byClass[0]) return byClass[0];
    }
    return undefined;
  }
  const rows = await sql(
    `SELECT * FROM attendance_sessions WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`,
  );
  return rows[0];
}

async function openClassSession(classId: string) {
  const rows = await sql(
    `SELECT * FROM attendance_sessions
     WHERE status = 'open' AND class_id = $1
     ORDER BY opened_at DESC LIMIT 1`,
    [classId],
  );
  return rows[0];
}

function truncateTimeForDedupe(isoOrRaw: string): string {
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) return isoOrRaw.slice(0, 19);
  // Truncate to seconds
  return Math.floor(d.getTime() / 1000).toString();
}

function normalizeModality(type: string | undefined): string {
  if (!type) return "unknown";
  const t = String(type).toLowerCase();
  if (t === "face" || t === "300") return "face";
  if (t === "passcode" || t === "password" || t === "pwd" || t === "400" || t === "pin")
    return "passcode";
  if (t.startsWith("qrcode") || t === "qr") return "qrcode";
  if (t === "card" || t === "200" || t === "201" || t === "202" || t === "nfc")
    return "card";
  if (t === "500" || t === "fingerprint") return "fingerprint";
  return t;
}

// —— Health (public) ——
api.get("/health", (_req, res) => {
  res.json({ ok: true, service: "device-attendance", modalities: ["face", "passcode"] });
});

function requireGateway(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.GATEWAY_SECRET?.trim() ?? "";
  if (!expected) {
    return res.status(503).json({
      error: "gateway_secret_unset",
      message: "Set GATEWAY_SECRET on GateMark before the local gateway can sync.",
    });
  }
  const header = String(req.get("authorization") || "");
  const bearer = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";
  const provided = bearer || String(req.get("x-gateway-secret") || "");
  if (!provided || !secretsEqual(provided, expected)) {
    return res.status(401).json({ error: "invalid gateway credentials" });
  }
  next();
}

// Admin / portal routes require a signed-in Cursor viewer (simulated in local dev).
// Gateway routes use GATEWAY_SECRET instead — the Mac service cannot present a Cursor session.
api.use((req, res, next) => {
  if (req.path.startsWith("/webhooks/")) return next();
  if (req.path.startsWith("/gateway/")) return next();
  if (req.path === "/health") return next();
  return requireViewer(req, res, next);
});

// —— Devices ——
api.get("/schools", async (_req, res) => {
  const rows = await sql(`SELECT * FROM schools ORDER BY name`);
  res.json({
    schools: rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

api.post("/schools", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });
  const id = req.body.id || `sch_${nanoid(8)}`;
  const now = nowIso();
  await sql(
    `INSERT INTO schools (id, name, created_at, updated_at) VALUES ($1, $2, $3, $3)`,
    [id, name, now],
  );
  const rows = await sql(`SELECT * FROM schools WHERE id = $1`, [id]);
  res.status(201).json({
    id: rows[0].id,
    name: rows[0].name,
    createdAt: rows[0].created_at,
    updatedAt: rows[0].updated_at,
  });
});

function rowClass(r: Record<string, unknown>) {
  const sessionOpen = Boolean(r.session_id);
  return {
    id: r.id,
    schoolId: r.school_id,
    name: r.name,
    code: r.code,
    deviceId: r.device_id ?? null,
    deviceName: r.device_name ?? null,
    sessionId: r.session_id ?? null,
    sessionStatus: sessionOpen ? "open" : "none",
    sessionOpenedAt: r.session_opened_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const CLASS_SELECT = `
  SELECT c.*, d.id as device_id, d.name as device_name,
         sess.id as session_id, sess.opened_at as session_opened_at
  FROM classes c
  LEFT JOIN devices d ON d.class_id = c.id
  LEFT JOIN attendance_sessions sess
    ON sess.class_id = c.id AND sess.status = 'open'`;

async function loadClass(classId: string) {
  const rows = await sql(`${CLASS_SELECT} WHERE c.id = $1`, [classId]);
  return rows[0];
}

async function stampDeviceScope(
  deviceId: string,
  schoolId: string | null,
  classId: string | null,
  className: string | null,
) {
  const now = nowIso();
  await sql(
    `UPDATE devices SET school_id=$1, class_id=$2, updated_at=$3 WHERE id=$4`,
    [schoolId, classId, now, deviceId],
  );
  await sql(
    `UPDATE students
     SET school_id=$1, class_id=$2, class_name=$3, updated_at=$4
     WHERE device_id=$5`,
    [schoolId, classId, className, now, deviceId],
  );
  await sql(
    `UPDATE punches SET school_id=$1, class_id=$2 WHERE device_id=$3`,
    [schoolId, classId, deviceId],
  );
}

async function assignDeviceToClass(classId: string, deviceId: string | null) {
  const klass = await classRow(classId);
  if (!klass) return { error: "Class not found" as const, status: 404 };
  const current = await sql(`SELECT * FROM devices WHERE class_id = $1`, [
    classId,
  ]);
  if (!deviceId) {
    if (current[0]) {
      await stampDeviceScope(String(current[0].id), null, null, null);
    }
    return { klass: await loadClass(classId) };
  }
  const deviceRows = await sql(`SELECT * FROM devices WHERE id = $1`, [deviceId]);
  const device = deviceRows[0];
  if (!device) return { error: "Device not found" as const, status: 404 };
  if (current[0] && String(current[0].id) !== deviceId) {
    await stampDeviceScope(String(current[0].id), null, null, null);
  }
  if (device.class_id && String(device.class_id) !== classId) {
    await stampDeviceScope(deviceId, null, null, null);
  }
  await stampDeviceScope(
    deviceId,
    String(klass.school_id),
    classId,
    String(klass.name),
  );
  return { klass: await loadClass(classId) };
}

api.get("/classes", async (req, res) => {
  const schoolId = req.query.schoolId ? String(req.query.schoolId) : "";
  const rows = schoolId
    ? await sql(`${CLASS_SELECT} WHERE c.school_id = $1 ORDER BY c.name`, [
        schoolId,
      ])
    : await sql(`${CLASS_SELECT} ORDER BY c.name`);
  res.json({ classes: rows.map(rowClass) });
});

api.post("/classes", async (req, res) => {
  const schoolId = String(req.body?.schoolId || "").trim();
  const name = String(req.body?.name || "").trim();
  const code = req.body?.code ? String(req.body.code).trim() : null;
  if (!schoolId || !name) {
    return res.status(400).json({ error: "schoolId and name are required" });
  }
  const school = await sql(`SELECT id FROM schools WHERE id = $1`, [schoolId]);
  if (!school[0]) return res.status(404).json({ error: "School not found" });
  const id = req.body.id || `cls_${nanoid(8)}`;
  const now = nowIso();
  await sql(
    `INSERT INTO classes (id, school_id, name, code, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [id, schoolId, name, code, now],
  );
  const created = await loadClass(id);
  res.status(201).json(rowClass(created));
});

api.patch("/classes/:classId", async (req, res) => {
  const existing = await classRow(String(req.params.classId));
  if (!existing) return res.status(404).json({ error: "Class not found" });
  const name =
    req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const code =
    req.body?.code !== undefined
      ? String(req.body.code || "").trim() || null
      : existing.code;
  const schoolId =
    req.body?.schoolId !== undefined
      ? String(req.body.schoolId).trim()
      : String(existing.school_id);
  if (!name) return res.status(400).json({ error: "name is required" });
  const school = await sql(`SELECT id FROM schools WHERE id = $1`, [schoolId]);
  if (!school[0]) return res.status(404).json({ error: "School not found" });
  const now = nowIso();
  await sql(
    `UPDATE classes SET school_id=$1, name=$2, code=$3, updated_at=$4 WHERE id=$5`,
    [schoolId, name, code, now, existing.id],
  );
  const bound = await sql(`SELECT id FROM devices WHERE class_id = $1`, [
    existing.id,
  ]);
  if (bound[0]) {
    await stampDeviceScope(
      String(bound[0].id),
      schoolId,
      String(existing.id),
      String(name),
    );
  }
  await sql(
    `UPDATE attendance_sessions SET class_name=$1, school_id=$2 WHERE class_id=$3 AND status='open'`,
    [name, schoolId, existing.id],
  );
  res.json(rowClass(await loadClass(String(existing.id))));
});

api.delete("/classes/:classId", async (req, res) => {
  const classId = String(req.params.classId);
  const existing = await classRow(classId);
  if (!existing) return res.status(404).json({ error: "Class not found" });
  const bound = await sql(`SELECT id FROM devices WHERE class_id = $1`, [classId]);
  if (bound[0]) {
    return res.status(409).json({
      error: "Unassign the class device before deleting this class.",
    });
  }
  const students = await sql(
    `SELECT id FROM students WHERE class_id = $1 LIMIT 1`,
    [classId],
  );
  if (students[0]) {
    return res.status(409).json({
      error: "This class still has students. Move or delete them first.",
    });
  }
  await sql(`DELETE FROM classes WHERE id = $1`, [classId]);
  res.json({ classId, deleted: true });
});

api.post("/classes/:classId/device", async (req, res) => {
  const deviceId =
    req.body?.deviceId === null || req.body?.deviceId === ""
      ? null
      : String(req.body?.deviceId || "").trim() || null;
  if (req.body?.deviceId === undefined) {
    return res.status(400).json({ error: "deviceId is required (or null to unassign)" });
  }
  const result = await assignDeviceToClass(String(req.params.classId), deviceId);
  if ("error" in result) {
    return res.status(result.status ?? 400).json({ error: result.error });
  }
  await sql(
    `UPDATE attendance_sessions SET device_id=$1 WHERE class_id=$2 AND status='open'`,
    [deviceId, req.params.classId],
  );
  res.json(rowClass(await loadClass(String(req.params.classId))));
});

api.post("/classes/:classId/sessions/start", async (req, res) => {
  const classId = String(req.params.classId);
  const klass = await loadClass(classId);
  if (!klass) return res.status(404).json({ error: "Class not found" });
  if (!klass.device_id) {
    return res.status(400).json({
      error: "Assign a VF device to this class before starting a session.",
    });
  }
  const existing = await openClassSession(classId);
  if (existing) {
    return res.status(409).json({
      error: "This class already has an open session.",
      session: rowSession(existing),
    });
  }
  const id = `ses_${nanoid(10)}`;
  const now = nowIso();
  const title =
    String(req.body?.title || "").trim() || `${klass.name} session`;
  await sql(
    `INSERT INTO attendance_sessions (id, title, class_id, class_name, school_id, site_id, device_id, status, opened_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, NULL)`,
    [
      id,
      title,
      classId,
      klass.name,
      klass.school_id,
      null,
      klass.device_id,
      now,
    ],
  );
  res.status(201).json(rowClass(await loadClass(classId)));
});

api.post("/classes/:classId/sessions/end", async (req, res) => {
  const classId = String(req.params.classId);
  const klass = await classRow(classId);
  if (!klass) return res.status(404).json({ error: "Class not found" });
  const existing = await openClassSession(classId);
  if (!existing) {
    return res.status(409).json({ error: "This class has no open session." });
  }
  const now = nowIso();
  await sql(
    `UPDATE attendance_sessions SET status='closed', closed_at=$1 WHERE id=$2`,
    [now, existing.id],
  );
  res.json(rowClass(await loadClass(classId)));
});

api.get("/devices", async (req, res) => {
  const schoolId = req.query.schoolId ? String(req.query.schoolId) : "";
  const classId = req.query.classId ? String(req.query.classId) : "";
  let query = `
    SELECT d.*, s.name as school_name, c.name as class_name
    FROM devices d
    LEFT JOIN schools s ON s.id = d.school_id
    LEFT JOIN classes c ON c.id = d.class_id
    WHERE 1=1`;
  const params: unknown[] = [];
  if (schoolId) {
    params.push(schoolId);
    query += ` AND d.school_id = $${params.length}`;
  }
  if (classId) {
    params.push(classId);
    query += ` AND d.class_id = $${params.length}`;
  }
  query += ` ORDER BY d.name`;
  const rows = await sql(query, params);
  res.json({ devices: rows.map(rowDevice) });
});

async function loadDevice(deviceId: string) {
  const rows = await sql(
    `SELECT d.*, s.name as school_name, c.name as class_name
     FROM devices d
     LEFT JOIN schools s ON s.id = d.school_id
     LEFT JOIN classes c ON c.id = d.class_id
     WHERE d.id = $1`,
    [deviceId],
  );
  return rows[0];
}

async function resolveClassBinding(schoolId: string, classId: string) {
  const klass = await classRow(classId);
  if (!klass) return { error: "Class not found" as const };
  if (String(klass.school_id) !== schoolId) {
    return { error: "Class does not belong to that school" as const };
  }
  return { klass };
}

api.get("/devices/:deviceId", async (req, res) => {
  const row = await loadDevice(req.params.deviceId);
  if (!row) return res.status(404).json({ error: "Device not found" });
  res.json(rowDevice(row));
});

api.post("/devices", async (req, res) => {
  const {
    name,
    lanHost,
    port = 8080,
    siteId,
    deviceKey,
    apiPassword = "password",
    schoolId,
    classId,
  } = req.body ?? {};
  if (!name || !lanHost) {
    return res.status(400).json({ error: "name and lanHost are required" });
  }
  if (classId) {
    const bound = await resolveClassBinding(
      String(schoolId || ""),
      String(classId),
    );
    if ("error" in bound) return res.status(400).json({ error: bound.error });
    const taken = await sql(`SELECT id FROM devices WHERE class_id = $1`, [
      classId,
    ]);
    if (taken[0]) {
      return res.status(409).json({
        error: "That class already owns a device. Assign from Classes.",
      });
    }
  }
  const id = req.body.id || `dev_${nanoid(8)}`;
  const now = nowIso();
  await sql(
    `INSERT INTO devices (id, name, lan_host, port, site_id, school_id, class_id, device_key, api_password, status, last_seen_at, sync_state, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'registered', NULL, 'idle', $10, $10)`,
    [
      id,
      name,
      lanHost,
      port,
      siteId ?? null,
      classId ? String(schoolId) : schoolId ? String(schoolId) : null,
      classId ? String(classId) : null,
      deviceKey ?? null,
      apiPassword ?? null,
      now,
    ],
  );
  const row = await loadDevice(id);
  res.status(201).json(rowDevice(row));
});

api.patch("/devices/:deviceId", async (req, res) => {
  const existingRows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ error: "Device not found" });
  const name = req.body.name ?? existing.name;
  const lanHost = req.body.lanHost ?? existing.lan_host;
  const port = req.body.port ?? existing.port;
  const siteId = req.body.siteId !== undefined ? req.body.siteId : existing.site_id;
  const deviceKey =
    req.body.deviceKey !== undefined ? req.body.deviceKey : existing.device_key;
  const apiPassword =
    req.body.apiPassword !== undefined
      ? req.body.apiPassword
      : existing.api_password;
  const schoolId =
    req.body.schoolId !== undefined ? req.body.schoolId : existing.school_id;
  const classId =
    req.body.classId !== undefined ? req.body.classId : existing.class_id;
  if (schoolId && classId) {
    const bound = await resolveClassBinding(String(schoolId), String(classId));
    if ("error" in bound) return res.status(400).json({ error: bound.error });
    const taken = await sql(
      `SELECT id FROM devices WHERE class_id = $1 AND id != $2`,
      [classId, req.params.deviceId],
    );
    if (taken[0]) {
      return res.status(409).json({
        error: "That class already owns a device. Assign from Classes.",
      });
    }
  }
  if (req.body.apiPassword !== undefined) {
    connector.clearDeviceTokens(String(req.params.deviceId));
  }
  const now = nowIso();
  await sql(
    `UPDATE devices SET name=$1, lan_host=$2, port=$3, site_id=$4, device_key=$5, api_password=$6, school_id=$7, class_id=$8, updated_at=$9 WHERE id=$10`,
    [
      name,
      lanHost,
      port,
      siteId,
      deviceKey,
      apiPassword,
      schoolId,
      classId,
      now,
      req.params.deviceId,
    ],
  );
  const row = await loadDevice(String(req.params.deviceId));
  res.json(rowDevice(row));
});

api.post("/devices/:deviceId/bootstrap", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const result = await connector.bootstrapDevice(deviceTarget(row));
  if (result.ok) {
    const sn = (result.data as { sn?: string } | undefined)?.sn;
    await sql(
      `UPDATE devices SET status='bootstrapped', device_key=COALESCE(NULLIF(device_key,''), $1), updated_at=$2 WHERE id=$3`,
      [sn || row.device_key, nowIso(), row.id],
    );
  }
  const status = result.ok ? 200 : 502;
  res.status(status).json({ deviceId: row.id, ...result });
});

api.post("/devices/:deviceId/config", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const base =
    req.body.callbackBase ||
    `${req.protocol}://${req.get("host")}`;
  const httpAddr = `${base}/api/v1/webhooks/devices/${row.id}/recognition`;
  const result = await connector.pushConfig(deviceTarget(row), httpAddr);
  if (result.ok) {
    await sql(
      `UPDATE devices SET sync_state='config_pushed', updated_at=$1 WHERE id=$2`,
      [nowIso(), row.id],
    );
  }
  res.status(result.ok ? 200 : 502).json({ deviceId: row.id, httpAddr, ...result });
});

api.post("/devices/:deviceId/ping", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const result = await connector.pingDevice(deviceTarget(row));
  const now = nowIso();
  if (result.ok) {
    await sql(`UPDATE devices SET last_seen_at=$1, updated_at=$2 WHERE id=$3`, [
      now,
      now,
      row.id,
    ]);
  }
  res.status(result.ok ? 200 : 502).json({
    deviceId: row.id,
    lastSeenAt: result.ok ? now : row.last_seen_at,
    ...result,
  });
});

api.post("/devices/:deviceId/records/pull", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const unboundRecords = await requireDeviceBound(row);
  if (unboundRecords) {
    return res.status(400).json({ error: unboundRecords, deviceId: row.id });
  }
  const result = await connector.pullRecords(deviceTarget(row), {
    page: Number(req.body?.page ?? 0),
    size: Number(req.body?.size ?? 50),
    startTime:
      req.body?.startTime != null ? Number(req.body.startTime) : undefined,
    endTime: req.body?.endTime != null ? Number(req.body.endTime) : undefined,
  });
  if (!result.ok || !result.records) {
    const status = result.authFailed ? 401 : 502;
    return res.status(status).json({ deviceId: row.id, ...result });
  }

  const punches = await ingestDeviceRecords(row, result.records, "records_pull");

  const now = nowIso();
  await sql(`UPDATE devices SET last_seen_at=$1, updated_at=$2 WHERE id=$3`, [
    now,
    now,
    row.id,
  ]);

  res.json({
    deviceId: row.id,
    pulled: result.records.length,
    ingested: punches.length,
    punches,
    ...result,
  });
});

export async function ingestDeviceRecords(
  row: Record<string, unknown>,
  records: {
    id?: string;
    userId?: string;
    success?: boolean;
    recognizedAt?: string;
    modality?: string;
  }[],
  source: string,
) {
  const punches = [];
  for (const record of records) {
    if (!record.success || !record.userId) continue;
    const known = await findStudentForDevice(String(row.id), record.userId);
    if (!known) {
      punches.push({
        recordId: record.id,
        created: false,
        skipped: "unknown_student",
        userId: record.userId,
      });
      continue;
    }
    const ingested = await ingestPunch({
      deviceId: String(row.id),
      personId: record.userId,
      time: record.recognizedAt || nowIso(),
      type: record.modality || "face",
      deviceKey: String(row.device_key || ""),
      raw: record,
      source,
    });
    punches.push({
      recordId: record.id,
      created: ingested.created,
      punch: ingested.punch,
    });
  }
  return punches;
}

type GatewayUser = {
  userId: string;
  name: string;
  face: boolean;
  passcode: boolean;
};

async function upsertDeviceUsers(
  row: Record<string, unknown>,
  users: GatewayUser[],
) {
  const klass = await classRow(String(row.class_id));
  const className = klass ? String(klass.name) : String(row.class_id);
  const students = [];
  let created = 0;
  let updated = 0;
  for (const user of users) {
    const now = nowIso();
    const existing = await findStudentForDevice(String(row.id), user.userId);
    if (!existing) {
      const taken = await sql(`SELECT id FROM students WHERE id = $1`, [
        user.userId,
      ]);
      const studentId = taken[0] ? `stu_${nanoid(10)}` : user.userId;
      await sql(
        `INSERT INTO students (id, user_id, name, school_id, class_id, class_name, device_id, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $9, NULL, $10, $10)`,
        [
          studentId,
          user.userId,
          user.name,
          row.school_id,
          row.class_id,
          className,
          row.id,
          user.face ? 1 : 0,
          user.passcode ? 1 : 0,
          now,
        ],
      );
      created += 1;
      students.push({
        userId: user.userId,
        studentId,
        name: user.name,
        created: true,
        updated: false,
        face: user.face,
        passcode: user.passcode,
      });
      continue;
    }

    const nextName =
      user.name && user.name !== user.userId
        ? user.name
        : String(existing.name || user.userId);
    await sql(
      `UPDATE students
       SET name=$1, user_id=$2, school_id=$3, class_id=$4, class_name=$5, device_id=$6,
           status='active', face_enrolled=$7, passcode_enrolled=$8, updated_at=$9
       WHERE id=$10`,
      [
        nextName,
        user.userId,
        row.school_id,
        row.class_id,
        className,
        row.id,
        user.face ? 1 : 0,
        user.passcode ? 1 : 0,
        now,
        existing.id,
      ],
    );
    updated += 1;
    students.push({
      userId: user.userId,
      studentId: existing.id,
      name: nextName,
      created: false,
      updated: true,
      face: user.face,
      passcode: user.passcode,
    });
  }

  const now = nowIso();
  await sql(`UPDATE devices SET last_seen_at=$1, updated_at=$2 WHERE id=$3`, [
    now,
    now,
    row.id,
  ]);

  return { created, updated, students };
}

export async function ingestMqttAccess(
  row: Record<string, unknown>,
  payload: Record<string, unknown>,
) {
  const batch = Array.isArray(payload.data)
    ? (payload.data as Record<string, unknown>[])
    : payload.data && typeof payload.data === "object"
      ? [payload.data as Record<string, unknown>]
      : Array.isArray(payload.records)
        ? (payload.records as Record<string, unknown>[])
        : [];
  const records = batch.map((record) => {
    const ts = Number(record.timeStamp ?? record.time);
    const recognizedAt = Number.isFinite(ts)
      ? new Date(String(ts).length > 12 ? ts : ts * 1000).toISOString()
      : nowIso();
    const type = record.type as string | number | undefined;
    const modality =
      String(type) === "300"
        ? "face"
        : String(type) === "400"
          ? "passcode"
          : String(type || "face");
    return {
      id: record.id != null ? String(record.id) : payload.serialNo != null ? String(payload.serialNo) : undefined,
      userId: record.userId != null ? String(record.userId) : undefined,
      success: record.result == null || Number(record.result) === 0,
      recognizedAt,
      modality,
    };
  });
  return ingestDeviceRecords(row, records, "mqtt_access");
}

api.post("/devices/:deviceId/users/pull", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const unboundUsers = await requireDeviceBound(row);
  if (unboundUsers) {
    return res.status(400).json({ error: unboundUsers, deviceId: row.id });
  }
  const result = await connector.pullUsers(deviceTarget(row), {
    pageSize: Number(req.body?.size ?? 50),
    maxPages: Number(req.body?.maxPages ?? 40),
  });
  if (!result.ok || !result.users) {
    const status = result.authFailed ? 401 : 502;
    return res.status(status).json({ deviceId: row.id, ...result });
  }

  const { created, updated, students } = await upsertDeviceUsers(
    row,
    result.users,
  );

  res.json({
    deviceId: row.id,
    pulled: result.users.length,
    created,
    updated,
    students,
    ...result,
    message:
      result.message +
      (created || updated
        ? ` · ${created} created, ${updated} updated in Students`
        : ""),
  });
});

api.get("/gateway/health", requireGateway, (_req, res) => {
  res.json({ ok: true, service: "gatemark-gateway-ingest" });
});

api.post("/gateway/punches", requireGateway, async (req, res) => {
  const deviceId = String(req.body?.deviceId || "");
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [deviceId]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });

  const records = Array.isArray(req.body?.records) ? req.body.records : [];
  const punches = await ingestDeviceRecords(row, records, "gateway");
  res.json({
    deviceId,
    ingested: punches.filter((p: { created?: boolean }) => p.created).length,
    punches,
  });
});

api.post("/gateway/users", requireGateway, async (req, res) => {
  const deviceId = String(req.body?.deviceId || "");
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [deviceId]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const unbound = await requireDeviceBound(row);
  if (unbound) {
    return res.status(400).json({ error: unbound, deviceId });
  }

  const rawUsers = Array.isArray(req.body?.users) ? req.body.users : [];
  const users: GatewayUser[] = [];
  for (const item of rawUsers) {
    const userId = item?.userId != null ? String(item.userId).trim() : "";
    if (!userId) continue;
    const nameRaw = item?.name != null ? String(item.name).trim() : "";
    users.push({
      userId,
      name: nameRaw || userId,
      face: Boolean(item?.face),
      passcode: Boolean(item?.passcode),
    });
  }

  const { created, updated, students } = await upsertDeviceUsers(row, users);
  res.json({
    deviceId,
    upserted: users.length,
    created,
    updated,
    students,
  });
});

api.delete("/devices/:deviceId", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });

  const soft =
    req.query.soft === "1" ||
    req.query.soft === "true" ||
    req.body?.soft === true;
  if (soft) {
    await sql(`UPDATE devices SET status='disabled', updated_at=$1 WHERE id=$2`, [
      nowIso(),
      row.id,
    ]);
    return res.json({ deviceId: row.id, status: "disabled", deleted: false });
  }

  const deviceId = String(row.id);
  await sql(`DELETE FROM punches WHERE device_id = $1`, [deviceId]);
  await sql(`DELETE FROM students WHERE device_id = $1`, [deviceId]);
  await sql(
    `UPDATE attendance_sessions SET device_id=NULL WHERE device_id = $1`,
    [deviceId],
  );
  await sql(`DELETE FROM device_connector_log WHERE device_id = $1`, [deviceId]);
  await sql(`DELETE FROM devices WHERE id = $1`, [deviceId]);
  connector.clearDeviceTokens(deviceId);
  res.json({
    deviceId,
    deleted: true,
    message: `Removed ${row.name} (${deviceId}) from GateMark`,
  });
});

api.get("/devices/:deviceId/connector-logs", async (req, res) => {
  const logs = await sql(
    `SELECT id, device_id as "deviceId", action, detail, created_at as "createdAt"
     FROM device_connector_log WHERE device_id = $1 ORDER BY id DESC LIMIT 50`,
    [req.params.deviceId],
  );
  res.json({ logs });
});

// —— Students ——
api.get("/students", async (req, res) => {
  const schoolId = req.query.schoolId ? String(req.query.schoolId) : "";
  const classId = req.query.classId ? String(req.query.classId) : "";
  const deviceId = req.query.deviceId ? String(req.query.deviceId) : "";
  let query = `SELECT * FROM students WHERE 1=1`;
  const params: unknown[] = [];
  if (schoolId) {
    params.push(schoolId);
    query += ` AND school_id = $${params.length}`;
  }
  if (classId) {
    params.push(classId);
    query += ` AND class_id = $${params.length}`;
  }
  if (deviceId) {
    params.push(deviceId);
    query += ` AND device_id = $${params.length}`;
  }
  query += ` ORDER BY name`;
  const rows = await sql(query, params);
  res.json({ students: rows.map(rowStudent) });
});

api.get("/students/:studentId", async (req, res) => {
  const rows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Student not found" });
  res.json(rowStudent(row));
});

api.post("/students", (_req, res) => {
  res.status(405).json({
    error:
      "People are created on the VF105. Use Devices/Students → Pull users after enrolling on the device.",
  });
});

api.patch("/students/:studentId", async (req, res) => {
  const existingRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ error: "Student not found" });
  const name = req.body.name ?? existing.name;
  const classId =
    req.body.classId !== undefined ? req.body.classId : existing.class_id;
  const className =
    req.body.className !== undefined ? req.body.className : existing.class_name;
  const status = req.body.status ?? existing.status;
  const now = nowIso();
  await sql(
    `UPDATE students SET name=$1, class_id=$2, class_name=$3, status=$4, updated_at=$5 WHERE id=$6`,
    [name, classId, className, status, now, req.params.studentId],
  );
  const rows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  res.json(rowStudent(rows[0]));
});

api.delete("/students/:studentId", async (req, res) => {
  const studentId = String(req.params.studentId);
  const existingRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    studentId,
  ]);
  const student = existingRows[0];
  if (!student) return res.status(404).json({ error: "Student not found" });

  const soft =
    req.query.soft === "1" ||
    req.query.soft === "true" ||
    req.body?.soft === true;
  if (soft) {
    await sql(`UPDATE students SET status='inactive', updated_at=$1 WHERE id=$2`, [
      nowIso(),
      studentId,
    ]);
    return res.json({ studentId, status: "inactive", deleted: false });
  }

  const boundDeviceId = student.device_id ? String(student.device_id) : "";
  const requestedIds = Array.isArray(req.body?.deviceIds)
    ? req.body.deviceIds
    : boundDeviceId
      ? [boundDeviceId]
      : undefined;
  const devices = (await loadActiveDevices(requestedIds)).filter(
    (d) => String(d.lan_host) !== "127.0.0.1",
  );

  if (devices.length === 0) {
    return res.status(502).json({
      error:
        "No VF105 device available to delete this person. Register the terminal, then retry Delete.",
    });
  }

  const personId = String(student.user_id || student.id);
  const deviceResults: {
    deviceId: string;
    ok: boolean;
    message: string;
    authFailed?: boolean;
  }[] = [];
  for (const device of devices) {
    const result = await connector.deletePerson(
      deviceTarget(device),
      personId,
    );
    deviceResults.push({
      deviceId: String(device.id),
      ok: result.ok,
      message: result.message,
      authFailed: result.authFailed,
    });
  }

  const deviceFailed = deviceResults.filter((d) => !d.ok);
  if (deviceFailed.length > 0) {
    const status = deviceFailed.some((d) => d.authFailed) ? 401 : 502;
    return res.status(status).json({
      studentId,
      deleted: false,
      deviceResults,
      error: `VF105 delete failed; student kept in GateMark. ${deviceFailed
        .map((d) => `${d.deviceId}: ${d.message}`)
        .join("; ")}`,
      message: `VF105 delete failed; student kept in GateMark. ${deviceFailed
        .map((d) => `${d.deviceId}: ${d.message}`)
        .join("; ")}`,
    });
  }

  // Punches reference students — clear them so the roster row can go.
  await sql(`DELETE FROM punches WHERE student_id = $1`, [studentId]);
  await sql(`DELETE FROM students WHERE id = $1`, [studentId]);

  res.json({
    studentId,
    deleted: true,
    fromDevice: true,
    deviceResults,
    message: `Deleted ${studentId} from GateMark and ${deviceResults.length} VF105 device(s)`,
  });
});

// —— Enrollment ——
api.get("/students/:studentId/enrollment", async (req, res) => {
  const rows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Student not found" });
  res.json({
    studentId: row.id,
    modalities: {
      face: { enrolled: Boolean(row.face_enrolled) },
      passcode: { enrolled: Boolean(row.passcode_enrolled) },
      fingerprint: { enrolled: false, available: false },
    },
  });
});

api.post("/students/:studentId/enrollment/face", (_req, res) => {
  res.status(405).json({
    error:
      "Enroll face on the VF105, then Pull users. GateMark does not create people.",
  });
});

api.delete("/students/:studentId/enrollment/face", (_req, res) => {
  res.status(405).json({
    error:
      "Change face enrollment on the VF105, then Pull users. Use Delete to remove the person.",
  });
});

api.post("/students/:studentId/enrollment/passcode", (_req, res) => {
  res.status(405).json({
    error:
      "Issue passcodes on the VF105, then Pull users. GateMark does not create people.",
  });
});

api.delete("/students/:studentId/enrollment/passcode", (_req, res) => {
  res.status(405).json({
    error:
      "Change passcodes on the VF105, then Pull users. Use Delete to remove the person.",
  });
});

async function loadActiveDevices(deviceIds?: string[]) {
  if (deviceIds && deviceIds.length > 0) {
    const rows: Record<string, unknown>[] = [];
    for (const id of deviceIds) {
      const found = await sql(`SELECT * FROM devices WHERE id = $1 AND status != 'disabled'`, [
        id,
      ]);
      if (found[0]) rows.push(found[0]);
    }
    return rows;
  }
  return sql(`SELECT * FROM devices WHERE status != 'disabled'`);
}

api.post("/students/:studentId/enrollment/fingerprint", (_req, res) => {
  res.status(501).json({
    error: "Fingerprint enrollment not available — protocol not confirmed for VF wiki 640",
  });
});

// —— Sessions ——
api.get("/attendance/sessions", async (_req, res) => {
  const rows = await sql(
    `SELECT * FROM attendance_sessions ORDER BY opened_at DESC`,
  );
  res.json({ sessions: rows.map(rowSession) });
});

api.post("/attendance/sessions", async (req, res) => {
  const { title, classId, className, siteId, deviceId } = req.body ?? {};
  if (!title) return res.status(400).json({ error: "title is required" });
  const id = `ses_${nanoid(10)}`;
  const now = nowIso();
  await sql(
    `INSERT INTO attendance_sessions (id, title, class_id, class_name, school_id, site_id, device_id, status, opened_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, NULL)`,
    [
      id,
      title,
      classId ?? null,
      className ?? null,
      req.body?.schoolId ?? null,
      siteId ?? null,
      deviceId ?? null,
      now,
    ],
  );
  const rows = await sql(`SELECT * FROM attendance_sessions WHERE id = $1`, [id]);
  res.status(201).json(rowSession(rows[0]));
});

api.post("/attendance/sessions/:sessionId/close", async (req, res) => {
  const rows = await sql(`SELECT * FROM attendance_sessions WHERE id = $1`, [
    req.params.sessionId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Session not found" });
  const now = nowIso();
  await sql(
    `UPDATE attendance_sessions SET status='closed', closed_at=$1 WHERE id=$2`,
    [now, row.id],
  );
  const updated = await sql(`SELECT * FROM attendance_sessions WHERE id = $1`, [
    row.id,
  ]);
  res.json(rowSession(updated[0]));
});

api.get("/classes/:classId/attendance", async (req, res) => {
  const classId = req.params.classId;
  let session: Record<string, unknown> | undefined;
  if (req.query.sessionId) {
    const sessionRows = await sql(
      `SELECT * FROM attendance_sessions WHERE id = $1`,
      [String(req.query.sessionId)],
    );
    session = sessionRows[0];
  } else {
    session = await openClassSession(classId);
  }

  const students = await sql(
    `SELECT * FROM students WHERE class_id = $1 AND status = 'active' ORDER BY name`,
    [classId],
  );

  const roster = [];
  for (const s of students) {
    let punch: Record<string, unknown> | undefined;
    if (session) {
      const punchRows = await sql(
        `SELECT * FROM punches WHERE student_id = $1 AND session_id = $2 AND status != 'voided'
         ORDER BY recognized_at DESC LIMIT 1`,
        [s.id, session.id],
      );
      punch = punchRows[0];
    }
    roster.push({
      studentId: s.id,
      name: s.name,
      punchStatus: punch ? punch.status : "absent",
      modality: punch?.modality ?? null,
      recognizedAt: punch?.recognized_at ?? null,
    });
  }

  res.json({
    classId,
    session: session ? rowSession(session) : null,
    roster,
  });
});

// —— Punches ——
api.get("/attendance/punches", async (req, res) => {
  const {
    studentId,
    deviceId,
    sessionId,
    modality,
    status,
    from,
    to,
    schoolId,
    classId,
  } = req.query;
  let query = `
    SELECT p.*, s.name as student_name, d.name as device_name
    FROM punches p
    LEFT JOIN students s ON s.id = p.student_id
    LEFT JOIN devices d ON d.id = p.device_id
    WHERE 1=1`;
  const params: unknown[] = [];
  const push = (clause: string, value: unknown) => {
    params.push(value);
    query += ` AND ${clause.replace("?", `$${params.length}`)}`;
  };
  if (studentId) push(`p.student_id = ?`, studentId);
  if (deviceId) push(`p.device_id = ?`, deviceId);
  if (schoolId) push(`p.school_id = ?`, schoolId);
  if (classId) push(`p.class_id = ?`, classId);
  if (sessionId) push(`p.session_id = ?`, sessionId);
  if (modality) push(`p.modality = ?`, modality);
  if (status) {
    push(`p.status = ?`, status);
  } else {
    query += ` AND p.status != 'voided'`;
  }
  if (from) push(`p.recognized_at >= ?`, from);
  if (to) push(`p.recognized_at <= ?`, to);
  query += ` ORDER BY p.recognized_at DESC LIMIT 200`;
  const rows = await sql(query, params);
  res.json({ punches: rows.map(rowPunch) });
});

api.get("/attendance/punches/:punchId", async (req, res) => {
  const rows = await sql(
    `SELECT p.*, s.name as student_name, d.name as device_name
     FROM punches p
     LEFT JOIN students s ON s.id = p.student_id
     LEFT JOIN devices d ON d.id = p.device_id
     WHERE p.id = $1`,
    [req.params.punchId],
  );
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Punch not found" });
  res.json(rowPunch(row));
});

api.post("/attendance/punches", async (req, res) => {
  const { studentId, deviceId, modality, recognizedAt, sessionId } =
    req.body ?? {};
  if (!studentId || !deviceId || !modality) {
    return res
      .status(400)
      .json({ error: "studentId, deviceId, and modality are required" });
  }
  const at = recognizedAt || nowIso();
  const result = await ingestPunch({
    deviceId,
    personId: studentId,
    time: at,
    type: modality,
    sessionIdOverride: sessionId,
    source: "manual",
  });
  res.status(result.created ? 201 : 200).json(result.punch);
});

api.post("/attendance/punches/:punchId/void", async (req, res) => {
  const rows = await sql(`SELECT * FROM punches WHERE id = $1`, [
    req.params.punchId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Punch not found" });
  await sql(`UPDATE punches SET status='voided' WHERE id=$1`, [row.id]);
  res.json({ punchId: row.id, status: "voided" });
});

// —— Webhook (device auth via stored deviceKey; no browser session) ——
// Accepts wiki-shaped single events OR DejaOS MQTT-bridged access batches.
api.post("/webhooks/devices/:deviceId/recognition", async (req, res) => {
  const deviceRows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const device = deviceRows[0];
  if (!device) {
    return res.status(404).json({ error: "Unknown device" });
  }

  const body = req.body ?? {};
  const expectedKey = String(device.device_key || "");
  const providedKey = String(
    body.deviceKey || body.sn || req.get("x-device-key") || "",
  );
  if (!expectedKey || !providedKey || !secretsEqual(expectedKey, providedKey)) {
    return res.status(401).json({ error: "invalid device credentials" });
  }

  // DejaOS MQTT access_device/v2/event/access style (optionally bridged to HTTP):
  // { sn, type: "access", records: [{ userId, type, result, timeStamp, ... }] }
  // or mqttReply payload with data: [records]
  const batchRecords: Record<string, unknown>[] = Array.isArray(body.records)
    ? body.records
    : Array.isArray(body.data)
      ? body.data
      : [];

  if (batchRecords.length > 0 || body.type === "access") {
    const punches = [];
    for (const record of batchRecords) {
      if (record.result != null && Number(record.result) !== 0) continue;
      const personId = record.userId || record.personId;
      if (!personId) continue;
      const ts = Number(record.timeStamp ?? record.time);
      const time = Number.isFinite(ts)
        ? new Date(String(ts).length > 12 ? ts : ts * 1000).toISOString()
        : String(record.time || nowIso());
      const ingested = await ingestPunch({
        deviceId: String(device.id),
        personId: String(personId),
        time,
        type: String(record.type || "face"),
        deviceKey: providedKey,
        ip: body.ip,
        raw: record,
        source: "webhook_dejaos",
      });
      punches.push({
        punchId: ingested.punch.punchId,
        status: ingested.punch.status,
        duplicate: !ingested.created,
      });
    }
    return res.status(200).json({
      acknowledged: true,
      code: 0,
      ingested: punches.length,
      punches,
    });
  }

  const personId = body.personId || body.employeeNumber || body.userId;
  const time = body.time || nowIso();
  const type = body.type || "face";

  if (!personId) {
    return res.status(400).json({ error: "personId required" });
  }

  const result = await ingestPunch({
    deviceId: String(device.id),
    personId: String(personId),
    time: String(time),
    type: String(type),
    deviceKey: providedKey,
    ip: body.ip,
    raw: body,
    source: "webhook",
  });

  res.status(200).json({
    acknowledged: true,
    punchId: result.punch.punchId,
    status: result.punch.status,
    duplicate: !result.created,
  });
});

// —— Mock device simulator ——
api.post("/simulator/recognize", async (req, res) => {
  const { deviceId, studentId, modality = "face", time } = req.body ?? {};
  if (!deviceId || !studentId) {
    return res.status(400).json({ error: "deviceId and studentId are required" });
  }
  const deviceRows = await sql(`SELECT * FROM devices WHERE id = $1`, [deviceId]);
  const device = deviceRows[0];
  if (!device) return res.status(404).json({ error: "Device not found" });

  const student =
    (await findStudentForDevice(String(deviceId), String(studentId))) ||
    (
      await sql(`SELECT * FROM students WHERE id = $1`, [studentId])
    )[0];
  if (!student) return res.status(404).json({ error: "Student not found" });

  const mod = normalizeModality(modality);
  if (mod === "face" && !student.face_enrolled) {
    return res.status(422).json({
      error: "Student has no face enrollment — enroll first or choose passcode",
    });
  }
  if (mod === "passcode" && !student.passcode_enrolled) {
    return res.status(422).json({
      error: "Student has no passcode enrollment — issue a passcode first",
    });
  }

  const payload = {
    ip: device.lan_host,
    personId: String(student.user_id || student.id),
    time: time || nowIso(),
    deviceKey: device.device_key || device.id,
    type: mod === "passcode" ? "passcode" : mod,
  };

  // Simulate device POSTing to webhook
  const result = await ingestPunch({
    deviceId: String(device.id),
    personId: String(student.user_id || student.id),
    time: String(payload.time),
    type: String(payload.type),
    deviceKey: String(payload.deviceKey),
    ip: String(payload.ip),
    raw: payload,
    source: "simulator",
  });

  const now = nowIso();
  await sql(`UPDATE devices SET last_seen_at=$1, updated_at=$2 WHERE id=$3`, [
    now,
    now,
    device.id,
  ]);

  res.status(result.created ? 201 : 200).json({
    simulatedPayload: payload,
    webhookPath: `/api/v1/webhooks/devices/${device.id}/recognition`,
    punch: result.punch,
    duplicate: !result.created,
  });
});

api.get("/simulator/connector-logs", async (_req, res) => {
  res.json({ logs: await connector.recentConnectorLogs() });
});

type IngestInput = {
  deviceId: string;
  personId: string;
  time: string;
  type: string;
  deviceKey?: string;
  ip?: string;
  raw?: unknown;
  sessionIdOverride?: string;
  source: string;
};

async function ingestPunch(input: IngestInput) {
  const modality = normalizeModality(input.type);
  const recognizedAt = (() => {
    const d = new Date(input.time);
    return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString();
  })();

  const student = await findStudentForDevice(input.deviceId, input.personId);

  const session = input.sessionIdOverride
    ? (
        await sql(`SELECT * FROM attendance_sessions WHERE id = $1`, [
          input.sessionIdOverride,
        ])
      )[0]
    : await findOpenSession(input.deviceId);

  const dedupeKey = `${input.deviceId}:${input.personId}:${truncateTimeForDedupe(recognizedAt)}:${modality}`;

  const existingRows = await sql(`SELECT * FROM punches WHERE dedupe_key = $1`, [
    dedupeKey,
  ]);
  const existing = existingRows[0];
  if (existing) {
    const joined = await sql(
      `SELECT p.*, s.name as student_name, d.name as device_name
       FROM punches p
       LEFT JOIN students s ON s.id = p.student_id
       LEFT JOIN devices d ON d.id = p.device_id
       WHERE p.id = $1`,
      [existing.id],
    );
    return { created: false, punch: rowPunch(joined[0]) };
  }

  let status = "accepted";
  if (!student) {
    status = "rejected";
  } else if (!session) {
    status = "accepted_late";
  } else if (
    session.class_id &&
    student.class_id &&
    session.class_id !== student.class_id
  ) {
    status = "accepted"; // still accept; school can filter
  }

  // Repeat-scan window: same student+device within 90s
  if (student) {
    const recentRows = await sql(
      `SELECT * FROM punches
       WHERE student_id = $1 AND device_id = $2 AND status != 'voided'
       ORDER BY recognized_at DESC LIMIT 1`,
      [student.id, input.deviceId],
    );
    const recent = recentRows[0];
    if (recent) {
      const delta =
        new Date(recognizedAt).getTime() -
        new Date(String(recent.recognized_at)).getTime();
      if (delta >= 0 && delta < 90_000) {
        const joined = await sql(
          `SELECT p.*, s.name as student_name, d.name as device_name
           FROM punches p
           LEFT JOIN students s ON s.id = p.student_id
           LEFT JOIN devices d ON d.id = p.device_id
           WHERE p.id = $1`,
          [recent.id],
        );
        return { created: false, punch: rowPunch(joined[0]) };
      }
    }
  }

  const punchId = `pun_${nanoid(12)}`;
  const now = nowIso();
  const deviceRows = await sql(`SELECT school_id, class_id FROM devices WHERE id = $1`, [
    input.deviceId,
  ]);
  const deviceScope = deviceRows[0] || {};
  const punchStudentId = student ? String(student.id) : input.personId;
  await sql(
    `INSERT INTO punches (id, student_id, device_id, school_id, class_id, session_id, modality, recognized_at, status, dedupe_key, raw_payload, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      punchId,
      punchStudentId,
      input.deviceId,
      student?.school_id ?? deviceScope.school_id ?? null,
      student?.class_id ?? deviceScope.class_id ?? null,
      session?.id ?? null,
      modality,
      recognizedAt,
      status,
      dedupeKey,
      JSON.stringify({ ...((input.raw as object) || {}), source: input.source }),
      now,
    ],
  );

  const joined = await sql(
    `SELECT p.*, s.name as student_name, d.name as device_name
     FROM punches p
     LEFT JOIN students s ON s.id = p.student_id
     LEFT JOIN devices d ON d.id = p.device_id
     WHERE p.id = $1`,
    [punchId],
  );

  return { created: true, punch: rowPunch(joined[0]) };
}
