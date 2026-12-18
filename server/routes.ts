import { randomInt, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { nanoid } from "nanoid";
import { sql, nowIso } from "./db.js";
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

async function findOpenSession(deviceId?: string | null) {
  if (deviceId) {
    const specific = await sql(
      `SELECT * FROM attendance_sessions WHERE status = 'open' AND (device_id = $1 OR device_id IS NULL)
       ORDER BY opened_at DESC LIMIT 1`,
      [deviceId],
    );
    if (specific[0]) return specific[0];
  }
  const rows = await sql(
    `SELECT * FROM attendance_sessions WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`,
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

// Admin / portal routes require a signed-in Cursor viewer (simulated in local dev).
api.use((req, res, next) => {
  if (req.path.startsWith("/webhooks/")) return next();
  if (req.path === "/health") return next();
  return requireViewer(req, res, next);
});

// —— Devices ——
api.get("/devices", async (_req, res) => {
  const rows = await sql(`SELECT * FROM devices ORDER BY name`);
  res.json({ devices: rows.map(rowDevice) });
});

api.get("/devices/:deviceId", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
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
  } = req.body ?? {};
  if (!name || !lanHost) {
    return res.status(400).json({ error: "name and lanHost are required" });
  }
  const id = req.body.id || `dev_${nanoid(8)}`;
  const now = nowIso();
  await sql(
    `INSERT INTO devices (id, name, lan_host, port, site_id, device_key, api_password, status, last_seen_at, sync_state, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'registered', NULL, 'idle', $8, $8)`,
    [
      id,
      name,
      lanHost,
      port,
      siteId ?? null,
      deviceKey ?? null,
      apiPassword ?? null,
      now,
    ],
  );
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [id]);
  res.status(201).json(rowDevice(rows[0]));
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
  if (req.body.apiPassword !== undefined) {
    connector.clearDeviceTokens(String(req.params.deviceId));
  }
  const now = nowIso();
  await sql(
    `UPDATE devices SET name=$1, lan_host=$2, port=$3, site_id=$4, device_key=$5, api_password=$6, updated_at=$7 WHERE id=$8`,
    [name, lanHost, port, siteId, deviceKey, apiPassword, now, req.params.deviceId],
  );
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  res.json(rowDevice(rows[0]));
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

  const punches = [];
  for (const record of result.records) {
    if (!record.success || !record.userId) continue;
    const known = await sql(`SELECT id FROM students WHERE id = $1`, [
      record.userId,
    ]);
    if (!known[0]) {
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
      time: record.recognizedAt,
      type: record.modality,
      deviceKey: String(row.device_key || ""),
      raw: record,
      source: "records_pull",
    });
    punches.push({
      recordId: record.id,
      created: ingested.created,
      punch: ingested.punch,
    });
  }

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

api.post("/devices/:deviceId/users/pull", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  const result = await connector.pullUsers(deviceTarget(row), {
    pageSize: Number(req.body?.size ?? 50),
    maxPages: Number(req.body?.maxPages ?? 40),
  });
  if (!result.ok || !result.users) {
    const status = result.authFailed ? 401 : 502;
    return res.status(status).json({ deviceId: row.id, ...result });
  }

  const students = [];
  let created = 0;
  let updated = 0;
  for (const user of result.users) {
    const now = nowIso();
    const existing = await sql(`SELECT * FROM students WHERE id = $1`, [
      user.userId,
    ]);
    if (!existing[0]) {
      await sql(
        `INSERT INTO students (id, name, class_id, class_name, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
         VALUES ($1, $2, NULL, NULL, 'active', $3, $4, NULL, $5, $5)`,
        [
          user.userId,
          user.name,
          user.face ? 1 : 0,
          user.passcode ? 1 : 0,
          now,
        ],
      );
      created += 1;
      students.push({
        userId: user.userId,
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
        : String(existing[0].name || user.userId);
    await sql(
      `UPDATE students
       SET name=$1, status='active', face_enrolled=$2, passcode_enrolled=$3, updated_at=$4
       WHERE id=$5`,
      [
        nextName,
        user.face ? 1 : 0,
        user.passcode ? 1 : 0,
        now,
        user.userId,
      ],
    );
    updated += 1;
    students.push({
      userId: user.userId,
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

api.delete("/devices/:deviceId", async (req, res) => {
  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    req.params.deviceId,
  ]);
  const row = rows[0];
  if (!row) return res.status(404).json({ error: "Device not found" });
  await sql(`UPDATE devices SET status='disabled', updated_at=$1 WHERE id=$2`, [
    nowIso(),
    row.id,
  ]);
  res.json({ deviceId: row.id, status: "disabled" });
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
api.get("/students", async (_req, res) => {
  const rows = await sql(`SELECT * FROM students ORDER BY name`);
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

api.post("/students", async (req, res) => {
  const { name, classId, className, id } = req.body ?? {};
  if (!name) return res.status(400).json({ error: "name is required" });
  const studentId = id || `STU${nanoid(8).toUpperCase()}`;
  const now = nowIso();
  try {
    await sql(
      `INSERT INTO students (id, name, class_id, class_name, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', 0, 0, NULL, $5, $5)`,
      [studentId, name, classId ?? null, className ?? null, now],
    );
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23505") {
      return res.status(409).json({ error: "Student id already exists" });
    }
    throw err;
  }
  const rows = await sql(`SELECT * FROM students WHERE id = $1`, [studentId]);
  res.status(201).json(rowStudent(rows[0]));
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
  if (!existingRows[0]) return res.status(404).json({ error: "Student not found" });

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

  const fromDevice =
    req.query.fromDevice !== "0" &&
    req.query.fromDevice !== "false" &&
    req.body?.fromDevice !== false;

  const deviceResults: {
    deviceId: string;
    ok: boolean;
    message: string;
  }[] = [];
  if (fromDevice) {
    const devices = await loadActiveDevices(
      Array.isArray(req.body?.deviceIds) ? req.body.deviceIds : undefined,
    );
    for (const device of devices) {
      const result = await connector.deletePerson(
        deviceTarget(device),
        studentId,
      );
      deviceResults.push({
        deviceId: String(device.id),
        ok: result.ok,
        message: result.message,
      });
    }
  }

  // Punches reference students — clear them so the roster row can go.
  await sql(`DELETE FROM punches WHERE student_id = $1`, [studentId]);
  await sql(`DELETE FROM students WHERE id = $1`, [studentId]);

  const deviceFailed = deviceResults.filter((d) => !d.ok);
  res.json({
    studentId,
    deleted: true,
    fromDevice,
    deviceResults,
    message:
      deviceFailed.length > 0
        ? `Deleted ${studentId} from GateMark; ${deviceFailed.length} device(s) failed: ${deviceFailed
            .map((d) => `${d.deviceId}: ${d.message}`)
            .join("; ")}`
        : fromDevice
          ? `Deleted ${studentId} from GateMark and ${deviceResults.length} device(s)`
          : `Deleted ${studentId} from GateMark`,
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

api.post("/students/:studentId/enrollment/face", async (req, res) => {
  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ error: "Student not found" });
  if (student.face_enrolled && !req.body?.replace) {
    return res.status(409).json({ error: "Already enrolled; pass replace:true" });
  }
  const photoBase64 =
    typeof req.body?.photoBase64 === "string" ? req.body.photoBase64 : undefined;
  const devices = await loadActiveDevices(req.body?.deviceIds);

  const deviceResults = [];
  let anyOk = false;
  for (const device of devices) {
    const result = await connector.enrollFace(
      deviceTarget(device),
      String(student.id),
      String(student.name),
      photoBase64,
    );
    if (result.ok) anyOk = true;
    deviceResults.push({
      deviceId: device.id,
      status: result.ok ? "enrolled" : "failed",
      employeeNumber: student.id,
      connector: result,
    });
  }

  if (anyOk) {
    await sql(`UPDATE students SET face_enrolled=1, updated_at=$1 WHERE id=$2`, [
      nowIso(),
      student.id,
    ]);
  }

  res.status(anyOk ? 201 : 502).json({
    studentId: student.id,
    modality: "face",
    deviceResults,
  });
});

api.delete("/students/:studentId/enrollment/face", async (req, res) => {
  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ error: "Student not found" });
  const devices = await loadActiveDevices();
  for (const d of devices) {
    await connector.deleteFace(deviceTarget(d), String(student.id));
  }
  await sql(`UPDATE students SET face_enrolled=0, updated_at=$1 WHERE id=$2`, [
    nowIso(),
    student.id,
  ]);
  res.json({ studentId: student.id, modality: "face", status: "revoked" });
});

api.post("/students/:studentId/enrollment/passcode", async (req, res) => {
  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ error: "Student not found" });

  const passcode =
    typeof req.body?.passcode === "string" && /^\d{6}$/.test(req.body.passcode)
      ? req.body.passcode
      : String(randomInt(100000, 1000000));

  const devices = await loadActiveDevices(req.body?.deviceIds);

  const deviceResults = [];
  let anyOk = false;
  for (const device of devices) {
    const result = await connector.syncPasscode(
      deviceTarget(device),
      String(student.id),
      String(student.name),
      passcode,
    );
    if (result.ok) anyOk = true;
    deviceResults.push({
      deviceId: device.id,
      status: result.ok ? "synced" : "failed",
      userType: 400,
      connector: result,
    });
  }

  if (anyOk) {
    await sql(
      `UPDATE students SET passcode_enrolled=1, passcode=$1, updated_at=$2 WHERE id=$3`,
      [passcode, nowIso(), student.id],
    );
  }

  res.status(anyOk ? 201 : 502).json({
    studentId: student.id,
    modality: "passcode",
    passcode: anyOk ? passcode : undefined,
    deviceResults,
  });
});

api.delete("/students/:studentId/enrollment/passcode", async (req, res) => {
  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    req.params.studentId,
  ]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ error: "Student not found" });
  const devices = await loadActiveDevices();
  for (const d of devices) {
    await connector.revokePasscode(deviceTarget(d), String(student.id));
  }
  await sql(
    `UPDATE students SET passcode_enrolled=0, passcode=NULL, updated_at=$1 WHERE id=$2`,
    [nowIso(), student.id],
  );
  res.json({ studentId: student.id, modality: "passcode", status: "revoked" });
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
    `INSERT INTO attendance_sessions (id, title, class_id, class_name, site_id, device_id, status, opened_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NULL)`,
    [
      id,
      title,
      classId ?? null,
      className ?? null,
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
    session = await findOpenSession();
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
  const { studentId, deviceId, sessionId, modality, status, from, to } =
    req.query;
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

  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    studentId,
  ]);
  const student = studentRows[0];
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
  const result = await ingestPunch({
    deviceId: String(device.id),
    personId: String(student.id),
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

  const studentRows = await sql(`SELECT * FROM students WHERE id = $1`, [
    input.personId,
  ]);
  const student = studentRows[0];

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
  await sql(
    `INSERT INTO punches (id, student_id, device_id, session_id, modality, recognized_at, status, dedupe_key, raw_payload, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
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
