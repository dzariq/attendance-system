import { randomBytes, randomInt } from "node:crypto";
import { sql, nowIso } from "./db.js";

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

  if (count > 0) {
    return { seeded: false, message: "Database already seeded — skipping." };
  }

  const now = nowIso();

  const devices = [
    {
      id: "dev_gate_a",
      name: "Main Gate A",
      lan_host: "192.168.1.50",
      port: 8060,
      site_id: "campus-north",
      device_key: sampleDeviceKey("gate_a"),
    },
    {
      id: "dev_hall_b",
      name: "Hall B Entrance",
      lan_host: "192.168.1.61",
      port: 8060,
      site_id: "block-b",
      device_key: sampleDeviceKey("hall_b"),
    },
  ];

  for (const d of devices) {
    await sql(
      `INSERT INTO devices (id, name, lan_host, port, site_id, device_key, status, last_seen_at, sync_state, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'registered', $7, 'idle', $7, $7)`,
      [d.id, d.name, d.lan_host, d.port, d.site_id, d.device_key, now],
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
      `INSERT INTO students (id, name, class_id, class_name, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $8)`,
      [
        s.id,
        s.name,
        s.class_id,
        s.class_name,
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
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NULL)`,
    [
      sessionId,
      "Morning gate check-in",
      null,
      "All forms",
      "campus-north",
      "dev_gate_a",
      now,
    ],
  );

  return {
    seeded: true,
    message: `Seeded ${devices.length} devices, ${students.length} students, 1 open session (${sessionId}). Sample passcodes and device keys are generated at seed time and are not printed.`,
  };
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith("seed.ts") || process.argv[1].endsWith("seed.js"));

if (isDirect) {
  const result = await seedIfEmpty();
  console.log(result.message);
}
