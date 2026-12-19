import { sql, nowIso } from "./db.js";

export const DEFAULT_SCHOOL_ID = "sch_collinz";
export const DEFAULT_CLASS_ID = "cls_form3a";

export async function ensureDefaultTenant() {
  const now = nowIso();
  await sql(
    `INSERT INTO schools (id, name, created_at, updated_at)
     VALUES ($1, $2, $3, $3)
     ON CONFLICT (id) DO NOTHING`,
    [DEFAULT_SCHOOL_ID, "Collinz", now],
  );
  await sql(
    `INSERT INTO classes (id, school_id, name, code, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT (id) DO NOTHING`,
    [DEFAULT_CLASS_ID, DEFAULT_SCHOOL_ID, "Form 3A", "FORM3-A", now],
  );
  await sql(
    `UPDATE devices
     SET school_id = COALESCE(school_id, $1),
         class_id = COALESCE(class_id, $2)
     WHERE id = 'dev_vf105_gate' AND (school_id IS NULL OR class_id IS NULL)`,
    [DEFAULT_SCHOOL_ID, DEFAULT_CLASS_ID],
  );
  await sql(
    `UPDATE students
     SET user_id = COALESCE(NULLIF(user_id, ''), id),
         school_id = COALESCE(school_id, $1),
         class_id = COALESCE(class_id, $2),
         class_name = COALESCE(class_name, 'Form 3A'),
         device_id = COALESCE(device_id, 'dev_vf105_gate')
     WHERE school_id IS NULL OR device_id IS NULL OR user_id IS NULL OR user_id = ''`,
    [DEFAULT_SCHOOL_ID, DEFAULT_CLASS_ID],
  );
  await sql(
    `UPDATE punches p
     SET school_id = COALESCE(p.school_id, d.school_id),
         class_id = COALESCE(p.class_id, d.class_id)
     FROM devices d
     WHERE p.device_id = d.id
       AND (p.school_id IS NULL OR p.class_id IS NULL)`,
  );
}

export async function requireDeviceBound(device: Record<string, unknown>) {
  if (!device.school_id || !device.class_id) {
    return "Bind this device to a school and class before pulling users or records.";
  }
  return null;
}

export async function classRow(classId: string) {
  const rows = await sql(`SELECT * FROM classes WHERE id = $1`, [classId]);
  return rows[0];
}

export async function findStudentForDevice(deviceId: string, personId: string) {
  const byUser = await sql(
    `SELECT * FROM students WHERE device_id = $1 AND user_id = $2`,
    [deviceId, personId],
  );
  if (byUser[0]) return byUser[0];
  const byId = await sql(`SELECT * FROM students WHERE id = $1`, [personId]);
  const row = byId[0];
  if (!row) return undefined;
  if (row.device_id && String(row.device_id) !== deviceId) return undefined;
  return row;
}
