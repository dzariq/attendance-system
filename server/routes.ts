import { randomInt, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { nanoid } from "nanoid";
import { db, nowIso } from "./db.js";
import * as connector from "./device-connector.js";
import { requireViewer } from "./auth.js";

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
    hasDeviceKey: Boolean(r.device_key),
    status: r.status,
    lastSeenAt: r.last_seen_at,
    syncState: r.sync_state,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowStudent(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    classId: r.class_id,
    className: r.class_name,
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

function findOpenSession(deviceId?: string | null) {
  if (deviceId) {
    const specific = db
      .prepare(
        `SELECT * FROM attendance_sessions WHERE status = 'open' AND (device_id = ? OR device_id IS NULL)
         ORDER BY opened_at DESC LIMIT 1`,
      )
      .get(deviceId) as Record<string, unknown> | undefined;
    if (specific) return specific;
  }
  return db
    .prepare(
      `SELECT * FROM attendance_sessions WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`,
    )
    .get() as Record<string, unknown> | undefined;
}

function truncateTimeForDedupe(isoOrRaw: string): string {
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) return isoOrRaw.slice(0, 19);
  // Truncate to seconds
  return Math.floor(d.getTime() / 1000).toString();
}

function normalizeModality(type: string | undefined): string {
  if (!type) return "unknown";
  const t = type.toLowerCase();
  if (t === "face") return "face";
  if (t === "passcode" || t === "password" || t === "pwd") return "passcode";
  if (t.startsWith("qrcode")) return "qrcode";
  if (t === "card") return "card";
  return t;
}

// —— Health (public) ——
api.get("/health", (_req, res) => {
  res.json({ ok: true, service: "device-attendance", modalities: ["face", "passcode"] });
});

// Admin / portal routes require a signed-in Cursor viewer (simulated in local dev).
api.use((req, res, next) => {
  if (req.path.startsWith("/webhooks/")) return next();
  if (req.path === "/health") return next();
  return requireViewer(req, res, next);
});

// —— Devices ——
api.get("/devices", (_req, res) => {
  const rows = db.prepare(`SELECT * FROM devices ORDER BY name`).all() as Record<
    string,
    unknown
  >[];
  res.json({ devices: rows.map(rowDevice) });
});

api.get("/devices/:deviceId", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Device not found" });
  res.json(rowDevice(row));
});

api.post("/devices", (req, res) => {
  const { name, lanHost, port = 8060, siteId, deviceKey } = req.body ?? {};
  if (!name || !lanHost) {
    return res.status(400).json({ error: "name and lanHost are required" });
  }
  const id = req.body.id || `dev_${nanoid(8)}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO devices (id, name, lan_host, port, site_id, device_key, status, last_seen_at, sync_state, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'registered', NULL, 'idle', ?, ?)`,
  ).run(id, name, lanHost, port, siteId ?? null, deviceKey ?? null, now, now);
  const row = db.prepare(`SELECT * FROM devices WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json(rowDevice(row));
});

api.patch("/devices/:deviceId", (req, res) => {
  const existing = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({ error: "Device not found" });
  const name = req.body.name ?? existing.name;
  const lanHost = req.body.lanHost ?? existing.lan_host;
  const port = req.body.port ?? existing.port;
  const siteId = req.body.siteId !== undefined ? req.body.siteId : existing.site_id;
  const deviceKey =
    req.body.deviceKey !== undefined ? req.body.deviceKey : existing.device_key;
  const now = nowIso();
  db.prepare(
    `UPDATE devices SET name=?, lan_host=?, port=?, site_id=?, device_key=?, updated_at=? WHERE id=?`,
  ).run(name, lanHost, port, siteId, deviceKey, now, req.params.deviceId);
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown>;
  res.json(rowDevice(row));
});

api.post("/devices/:deviceId/bootstrap", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Device not found" });
  const result = connector.bootstrapDevice(
    String(row.id),
    String(row.lan_host),
  );
  db.prepare(`UPDATE devices SET status='bootstrapped', updated_at=? WHERE id=?`).run(
    nowIso(),
    row.id,
  );
  res.json({ deviceId: row.id, ...result });
});

api.post("/devices/:deviceId/config", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Device not found" });
  const base =
    req.body.callbackBase ||
    `${req.protocol}://${req.get("host")}`;
  const httpAddr = `${base}/api/v1/webhooks/devices/${row.id}/recognition`;
  const result = connector.pushConfig(
    String(row.id),
    String(row.lan_host),
    httpAddr,
  );
  db.prepare(
    `UPDATE devices SET sync_state='config_pushed', updated_at=? WHERE id=?`,
  ).run(nowIso(), row.id);
  res.json({ deviceId: row.id, httpAddr, ...result });
});

api.post("/devices/:deviceId/ping", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Device not found" });
  const result = connector.pingDevice(String(row.id), String(row.lan_host));
  const now = nowIso();
  db.prepare(`UPDATE devices SET last_seen_at=?, updated_at=? WHERE id=?`).run(
    now,
    now,
    row.id,
  );
  res.json({ deviceId: row.id, lastSeenAt: now, ...result });
});

api.delete("/devices/:deviceId", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Device not found" });
  db.prepare(`UPDATE devices SET status='disabled', updated_at=? WHERE id=?`).run(
    nowIso(),
    row.id,
  );
  res.json({ deviceId: row.id, status: "disabled" });
});

api.get("/devices/:deviceId/connector-logs", (req, res) => {
  const logs = db
    .prepare(
      `SELECT id, device_id as deviceId, action, detail, created_at as createdAt
       FROM device_connector_log WHERE device_id = ? ORDER BY id DESC LIMIT 50`,
    )
    .all(req.params.deviceId);
  res.json({ logs });
});

// —— Students ——
api.get("/students", (_req, res) => {
  const rows = db
    .prepare(`SELECT * FROM students ORDER BY name`)
    .all() as Record<string, unknown>[];
  res.json({ students: rows.map(rowStudent) });
});

api.get("/students/:studentId", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Student not found" });
  res.json(rowStudent(row));
});

api.post("/students", (req, res) => {
  const { name, classId, className, id } = req.body ?? {};
  if (!name) return res.status(400).json({ error: "name is required" });
  const studentId = id || `STU${nanoid(8).toUpperCase()}`;
  const now = nowIso();
  try {
    db.prepare(
      `INSERT INTO students (id, name, class_id, class_name, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', 0, 0, NULL, ?, ?)`,
    ).run(studentId, name, classId ?? null, className ?? null, now, now);
  } catch {
    return res.status(409).json({ error: "Student id already exists" });
  }
  const row = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(studentId) as Record<string, unknown>;
  res.status(201).json(rowStudent(row));
});

api.patch("/students/:studentId", (req, res) => {
  const existing = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({ error: "Student not found" });
  const name = req.body.name ?? existing.name;
  const classId =
    req.body.classId !== undefined ? req.body.classId : existing.class_id;
  const className =
    req.body.className !== undefined ? req.body.className : existing.class_name;
  const status = req.body.status ?? existing.status;
  const now = nowIso();
  db.prepare(
    `UPDATE students SET name=?, class_id=?, class_name=?, status=?, updated_at=? WHERE id=?`,
  ).run(name, classId, className, status, now, req.params.studentId);
  const row = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown>;
  res.json(rowStudent(row));
});

api.delete("/students/:studentId", (req, res) => {
  const existing = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({ error: "Student not found" });
  db.prepare(`UPDATE students SET status='inactive', updated_at=? WHERE id=?`).run(
    nowIso(),
    req.params.studentId,
  );
  res.json({ studentId: req.params.studentId, status: "inactive" });
});

// —— Enrollment ——
api.get("/students/:studentId/enrollment", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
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

api.post("/students/:studentId/enrollment/face", (req, res) => {
  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!student) return res.status(404).json({ error: "Student not found" });
  if (student.face_enrolled && !req.body?.replace) {
    return res.status(409).json({ error: "Already enrolled; pass replace:true" });
  }
  const deviceIds: string[] =
    req.body?.deviceIds?.length > 0
      ? req.body.deviceIds
      : (
          db.prepare(`SELECT id FROM devices WHERE status != 'disabled'`).all() as {
            id: string;
          }[]
        ).map((d) => d.id);

  const deviceResults = deviceIds.map((deviceId) => {
    const result = connector.enrollFace(
      deviceId,
      String(student.id),
      String(student.name),
    );
    return {
      deviceId,
      status: "enrolled",
      employeeNumber: student.id,
      connector: result,
    };
  });

  db.prepare(
    `UPDATE students SET face_enrolled=1, updated_at=? WHERE id=?`,
  ).run(nowIso(), student.id);

  res.status(201).json({
    studentId: student.id,
    modality: "face",
    deviceResults,
  });
});

api.delete("/students/:studentId/enrollment/face", (req, res) => {
  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!student) return res.status(404).json({ error: "Student not found" });
  const devices = db
    .prepare(`SELECT id FROM devices WHERE status != 'disabled'`)
    .all() as { id: string }[];
  for (const d of devices) {
    connector.deleteFace(d.id, String(student.id));
  }
  db.prepare(
    `UPDATE students SET face_enrolled=0, updated_at=? WHERE id=?`,
  ).run(nowIso(), student.id);
  res.json({ studentId: student.id, modality: "face", status: "revoked" });
});

api.post("/students/:studentId/enrollment/passcode", (req, res) => {
  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!student) return res.status(404).json({ error: "Student not found" });

  const passcode =
    typeof req.body?.passcode === "string" && /^\d{6}$/.test(req.body.passcode)
      ? req.body.passcode
      : String(randomInt(100000, 1000000));

  const deviceIds: string[] =
    req.body?.deviceIds?.length > 0
      ? req.body.deviceIds
      : (
          db.prepare(`SELECT id FROM devices WHERE status != 'disabled'`).all() as {
            id: string;
          }[]
        ).map((d) => d.id);

  const deviceResults = deviceIds.map((deviceId) => {
    const result = connector.syncPasscode(
      deviceId,
      String(student.id),
      String(student.name),
      passcode,
    );
    return { deviceId, status: "synced", userType: 404, connector: result };
  });

  db.prepare(
    `UPDATE students SET passcode_enrolled=1, passcode=?, updated_at=? WHERE id=?`,
  ).run(passcode, nowIso(), student.id);

  res.status(201).json({
    studentId: student.id,
    modality: "passcode",
    passcode,
    deviceResults,
  });
});

api.delete("/students/:studentId/enrollment/passcode", (req, res) => {
  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(req.params.studentId) as Record<string, unknown> | undefined;
  if (!student) return res.status(404).json({ error: "Student not found" });
  const devices = db
    .prepare(`SELECT id FROM devices WHERE status != 'disabled'`)
    .all() as { id: string }[];
  for (const d of devices) {
    connector.revokePasscode(d.id, String(student.id));
  }
  db.prepare(
    `UPDATE students SET passcode_enrolled=0, passcode=NULL, updated_at=? WHERE id=?`,
  ).run(nowIso(), student.id);
  res.json({ studentId: student.id, modality: "passcode", status: "revoked" });
});

api.post("/students/:studentId/enrollment/fingerprint", (_req, res) => {
  res.status(501).json({
    error: "Fingerprint enrollment not available — protocol not confirmed for VF wiki 640",
  });
});

// —— Sessions ——
api.get("/attendance/sessions", (_req, res) => {
  const rows = db
    .prepare(`SELECT * FROM attendance_sessions ORDER BY opened_at DESC`)
    .all() as Record<string, unknown>[];
  res.json({ sessions: rows.map(rowSession) });
});

api.post("/attendance/sessions", (req, res) => {
  const { title, classId, className, siteId, deviceId } = req.body ?? {};
  if (!title) return res.status(400).json({ error: "title is required" });
  const id = `ses_${nanoid(10)}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO attendance_sessions (id, title, class_id, class_name, site_id, device_id, status, opened_at, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL)`,
  ).run(
    id,
    title,
    classId ?? null,
    className ?? null,
    siteId ?? null,
    deviceId ?? null,
    now,
  );
  const row = db
    .prepare(`SELECT * FROM attendance_sessions WHERE id = ?`)
    .get(id) as Record<string, unknown>;
  res.status(201).json(rowSession(row));
});

api.post("/attendance/sessions/:sessionId/close", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM attendance_sessions WHERE id = ?`)
    .get(req.params.sessionId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Session not found" });
  const now = nowIso();
  db.prepare(
    `UPDATE attendance_sessions SET status='closed', closed_at=? WHERE id=?`,
  ).run(now, row.id);
  const updated = db
    .prepare(`SELECT * FROM attendance_sessions WHERE id = ?`)
    .get(row.id) as Record<string, unknown>;
  res.json(rowSession(updated));
});

api.get("/classes/:classId/attendance", (req, res) => {
  const classId = req.params.classId;
  const session =
    (req.query.sessionId
      ? (db
          .prepare(`SELECT * FROM attendance_sessions WHERE id = ?`)
          .get(String(req.query.sessionId)) as Record<string, unknown> | undefined)
      : findOpenSession()) ?? null;

  const students = db
    .prepare(
      `SELECT * FROM students WHERE class_id = ? AND status = 'active' ORDER BY name`,
    )
    .all(classId) as Record<string, unknown>[];

  const roster = students.map((s) => {
    let punch = null;
    if (session) {
      punch = db
        .prepare(
          `SELECT * FROM punches WHERE student_id = ? AND session_id = ? AND status != 'voided'
           ORDER BY recognized_at DESC LIMIT 1`,
        )
        .get(s.id, session.id) as Record<string, unknown> | undefined;
    }
    return {
      studentId: s.id,
      name: s.name,
      punchStatus: punch ? punch.status : "absent",
      modality: punch?.modality ?? null,
      recognizedAt: punch?.recognized_at ?? null,
    };
  });

  res.json({
    classId,
    session: session ? rowSession(session) : null,
    roster,
  });
});

// —— Punches ——
api.get("/attendance/punches", (req, res) => {
  const { studentId, deviceId, sessionId, modality, status, from, to } =
    req.query;
  let sql = `
    SELECT p.*, s.name as student_name, d.name as device_name
    FROM punches p
    LEFT JOIN students s ON s.id = p.student_id
    LEFT JOIN devices d ON d.id = p.device_id
    WHERE 1=1`;
  const params: unknown[] = [];
  if (studentId) {
    sql += ` AND p.student_id = ?`;
    params.push(studentId);
  }
  if (deviceId) {
    sql += ` AND p.device_id = ?`;
    params.push(deviceId);
  }
  if (sessionId) {
    sql += ` AND p.session_id = ?`;
    params.push(sessionId);
  }
  if (modality) {
    sql += ` AND p.modality = ?`;
    params.push(modality);
  }
  if (status) {
    sql += ` AND p.status = ?`;
    params.push(status);
  } else {
    sql += ` AND p.status != 'voided'`;
  }
  if (from) {
    sql += ` AND p.recognized_at >= ?`;
    params.push(from);
  }
  if (to) {
    sql += ` AND p.recognized_at <= ?`;
    params.push(to);
  }
  sql += ` ORDER BY p.recognized_at DESC LIMIT 200`;
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  res.json({ punches: rows.map(rowPunch) });
});

api.get("/attendance/punches/:punchId", (req, res) => {
  const row = db
    .prepare(
      `SELECT p.*, s.name as student_name, d.name as device_name
       FROM punches p
       LEFT JOIN students s ON s.id = p.student_id
       LEFT JOIN devices d ON d.id = p.device_id
       WHERE p.id = ?`,
    )
    .get(req.params.punchId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Punch not found" });
  res.json(rowPunch(row));
});

api.post("/attendance/punches", (req, res) => {
  const { studentId, deviceId, modality, recognizedAt, sessionId } =
    req.body ?? {};
  if (!studentId || !deviceId || !modality) {
    return res
      .status(400)
      .json({ error: "studentId, deviceId, and modality are required" });
  }
  const at = recognizedAt || nowIso();
  const result = ingestPunch({
    deviceId,
    personId: studentId,
    time: at,
    type: modality,
    sessionIdOverride: sessionId,
    source: "manual",
  });
  res.status(result.created ? 201 : 200).json(result.punch);
});

api.post("/attendance/punches/:punchId/void", (req, res) => {
  const row = db
    .prepare(`SELECT * FROM punches WHERE id = ?`)
    .get(req.params.punchId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: "Punch not found" });
  db.prepare(`UPDATE punches SET status='voided' WHERE id=?`).run(row.id);
  res.json({ punchId: row.id, status: "voided" });
});

// —— Webhook (device auth via stored deviceKey; no browser session) ——
api.post("/webhooks/devices/:deviceId/recognition", (req, res) => {
  const device = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(req.params.deviceId) as Record<string, unknown> | undefined;
  if (!device) {
    return res.status(404).json({ error: "Unknown device" });
  }

  const body = req.body ?? {};
  const expectedKey = String(device.device_key || "");
  const providedKey = String(body.deviceKey || req.get("x-device-key") || "");
  if (!expectedKey || !providedKey || !secretsEqual(expectedKey, providedKey)) {
    return res.status(401).json({ error: "invalid device credentials" });
  }

  const personId = body.personId || body.employeeNumber;
  const time = body.time || nowIso();
  const type = body.type || "face";

  if (!personId) {
    return res.status(400).json({ error: "personId required" });
  }

  const result = ingestPunch({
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
api.post("/simulator/recognize", (req, res) => {
  const { deviceId, studentId, modality = "face", time } = req.body ?? {};
  if (!deviceId || !studentId) {
    return res.status(400).json({ error: "deviceId and studentId are required" });
  }
  const device = db
    .prepare(`SELECT * FROM devices WHERE id = ?`)
    .get(deviceId) as Record<string, unknown> | undefined;
  if (!device) return res.status(404).json({ error: "Device not found" });

  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(studentId) as Record<string, unknown> | undefined;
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
    personId: student.id,
    time: time || nowIso(),
    deviceKey: device.device_key || device.id,
    type: mod === "passcode" ? "passcode" : mod,
  };

  // Simulate device POSTing to webhook
  const result = ingestPunch({
    deviceId: String(device.id),
    personId: String(student.id),
    time: String(payload.time),
    type: String(payload.type),
    deviceKey: String(payload.deviceKey),
    ip: String(payload.ip),
    raw: payload,
    source: "simulator",
  });

  db.prepare(`UPDATE devices SET last_seen_at=?, updated_at=? WHERE id=?`).run(
    nowIso(),
    nowIso(),
    device.id,
  );

  res.status(result.created ? 201 : 200).json({
    simulatedPayload: payload,
    webhookPath: `/api/v1/webhooks/devices/${device.id}/recognition`,
    punch: result.punch,
    duplicate: !result.created,
  });
});

api.get("/simulator/connector-logs", (_req, res) => {
  res.json({ logs: connector.recentConnectorLogs() });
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

function ingestPunch(input: IngestInput) {
  const modality = normalizeModality(input.type);
  const recognizedAt = (() => {
    const d = new Date(input.time);
    return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString();
  })();

  const student = db
    .prepare(`SELECT * FROM students WHERE id = ?`)
    .get(input.personId) as Record<string, unknown> | undefined;

  const session = input.sessionIdOverride
    ? (db
        .prepare(`SELECT * FROM attendance_sessions WHERE id = ?`)
        .get(input.sessionIdOverride) as Record<string, unknown> | undefined)
    : findOpenSession(input.deviceId);

  const dedupeKey = `${input.deviceId}:${input.personId}:${truncateTimeForDedupe(recognizedAt)}:${modality}`;

  const existing = db
    .prepare(`SELECT * FROM punches WHERE dedupe_key = ?`)
    .get(dedupeKey) as Record<string, unknown> | undefined;
  if (existing) {
    const joined = db
      .prepare(
        `SELECT p.*, s.name as student_name, d.name as device_name
         FROM punches p
         LEFT JOIN students s ON s.id = p.student_id
         LEFT JOIN devices d ON d.id = p.device_id
         WHERE p.id = ?`,
      )
      .get(existing.id) as Record<string, unknown>;
    return { created: false, punch: rowPunch(joined) };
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
    const recent = db
      .prepare(
        `SELECT * FROM punches
         WHERE student_id = ? AND device_id = ? AND status != 'voided'
         ORDER BY recognized_at DESC LIMIT 1`,
      )
      .get(student.id, input.deviceId) as Record<string, unknown> | undefined;
    if (recent) {
      const delta =
        new Date(recognizedAt).getTime() -
        new Date(String(recent.recognized_at)).getTime();
      if (delta >= 0 && delta < 90_000) {
        const joined = db
          .prepare(
            `SELECT p.*, s.name as student_name, d.name as device_name
             FROM punches p
             LEFT JOIN students s ON s.id = p.student_id
             LEFT JOIN devices d ON d.id = p.device_id
             WHERE p.id = ?`,
          )
          .get(recent.id) as Record<string, unknown>;
        return { created: false, punch: rowPunch(joined) };
      }
    }
  }

  const punchId = `pun_${nanoid(12)}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO punches (id, student_id, device_id, session_id, modality, recognized_at, status, dedupe_key, raw_payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    punchId,
    input.personId,
    input.deviceId,
    session?.id ?? null,
    modality,
    recognizedAt,
    status,
    dedupeKey,
    JSON.stringify({ ...((input.raw as object) || {}), source: input.source }),
    now,
  );

  const joined = db
    .prepare(
      `SELECT p.*, s.name as student_name, d.name as device_name
       FROM punches p
       LEFT JOIN students s ON s.id = p.student_id
       LEFT JOIN devices d ON d.id = p.device_id
       WHERE p.id = ?`,
    )
    .get(punchId) as Record<string, unknown>;

  return { created: true, punch: rowPunch(joined) };
}
