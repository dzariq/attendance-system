import { randomBytes, randomInt } from "node:crypto";
import { sql, nowIso } from "./db.js";
import { DEFAULT_CLASS_ID, DEFAULT_SCHOOL_ID } from "./tenant.js";

function samplePasscode(): string {
  return String(randomInt(100000, 1000000));
}

function sampleDeviceKey(label: string): string {
  return `dk_${label}_${randomBytes(12).toString("hex")}`;
}

export async function seedIfEmpty() {
  const countRows = await sql<{ c: string | number }>(
    "SELECT COUNT(*)::int as c FROM students",
  );
  const count = Number(countRows[0]?.c ?? 0);
  const alreadySeeded = count > 0;

  const now = nowIso();

  // Physical VF105 running DejaOS access sample on :8080 (NOT wiki Vbar :8060).
  // Cloud agents cannot reach 192.168.0.250 — smoke-test from Mac on the LAN.
  // A class owns at most one device (devices_one_class), so only the gate VF105
  // is bound to the default class. The simulator stays unassigned.
  const devices = [
    {
      id: "dev_vf105_gate",
      name: "VF105 Gate (LAN)",
      lan_host: "192.168.0.250",
      port: 8080,
      site_id: "campus-lan",
      school_id: DEFAULT_SCHOOL_ID,
      class_id: DEFAULT_CLASS_ID,
      device_key: sampleDeviceKey("vf105"),
      api_password: "password",
    },
    {
      id: "dev_sim_hall",
      name: "Simulator Hall B",
      lan_host: "127.0.0.1",
      port: 8080,
      site_id: "block-b",
      school_id: DEFAULT_SCHOOL_ID,
      class_id: null as string | null,
      device_key: sampleDeviceKey("hall_b"),
      api_password: "password",
    },
  ];

  for (const d of devices) {
    await sql(
      `INSERT INTO devices (id, name, lan_host, port, site_id, school_id, class_id, device_key, api_password, status, last_seen_at, sync_state, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'registered', $10, 'idle', $10, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        d.id,
        d.name,
        d.lan_host,
        d.port,
        d.site_id,
        d.school_id,
        d.class_id,
        d.device_key,
        d.api_password,
        now,
      ],
    );
  }

  const students = [
    {
      id: "STU2024001",
      name: "Ali Rahman",
      class_id: "FORM3-A",
      class_name: "Form 3A",
      face_enrolled: 1,
      passcode_enrolled: 1,
      passcode: samplePasscode(),
    },
    {
      id: "STU2024002",
      name: "Siti Nurhaliza",
      class_id: "FORM3-A",
      class_name: "Form 3A",
      face_enrolled: 1,
      passcode_enrolled: 0,
      passcode: null,
    },
    {
      id: "STU2024003",
      name: "Weijun Tan",
      class_id: "FORM3-B",
      class_name: "Form 3B",
      face_enrolled: 0,
      passcode_enrolled: 1,
      passcode: samplePasscode(),
    },
    {
      id: "STU2024004",
      name: "Priya Nair",
      class_id: "FORM3-B",
      class_name: "Form 3B",
      face_enrolled: 1,
      passcode_enrolled: 1,
      passcode: samplePasscode(),
    },
    {
      id: "STU2024005",
      name: "Daniel Chong",
      class_id: "FORM3-A",
      class_name: "Form 3A",
      face_enrolled: 0,
      passcode_enrolled: 0,
      passcode: null,
    },
  ];

  for (const s of students) {
    await sql(
      `INSERT INTO students (id, user_id, name, school_id, class_id, class_name, device_id, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
       VALUES ($1, $1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        s.id,
        s.name,
        DEFAULT_SCHOOL_ID,
        DEFAULT_CLASS_ID,
        "Form 3A",
        "dev_vf105_gate",
        s.face_enrolled,
        s.passcode_enrolled,
        s.passcode,
        now,
      ],
    );
  }

  const sessionId = "ses_morning_gate";
  await sql(
    `INSERT INTO attendance_sessions (id, title, class_id, class_name, site_id, device_id, status, opened_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NULL)
     ON CONFLICT (id) DO NOTHING`,
    [
      sessionId,
      "Morning gate check-in",
      null,
      "All forms",
      "campus-lan",
      "dev_vf105_gate",
      now,
    ],
  );

  if (alreadySeeded) {
    return { seeded: false, message: "Database already seeded — skipping." };
  }

  return {
    seeded: true,
    message: `Seeded ${devices.length} devices (incl. VF105 @ 192.168.0.250:8080), ${students.length} students, 1 open session (${sessionId}).`,
  };
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith("seed.ts") || process.argv[1].endsWith("seed.js"));

if (isDirect) {
  const result = await seedIfEmpty();
  console.log(result.message);
}
