import { randomBytes, randomInt } from "node:crypto";
import { db, nowIso } from "./db.js";

function samplePasscode(): string {
  return String(randomInt(100000, 1000000));
}

function sampleDeviceKey(label: string): string {
  return `dk_${label}_${randomBytes(12).toString("hex")}`;
}

export function seedIfEmpty() {
  const count = db.prepare("SELECT COUNT(*) as c FROM students").get() as {
    c: number;
  };

  if (count.c > 0) {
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

  const insertDevice = db.prepare(`
    INSERT INTO devices (id, name, lan_host, port, site_id, device_key, status, last_seen_at, sync_state, created_at, updated_at)
    VALUES (@id, @name, @lan_host, @port, @site_id, @device_key, 'registered', @now, 'idle', @now, @now)
  `);

  for (const d of devices) {
    insertDevice.run({ ...d, now });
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

  const insertStudent = db.prepare(`
    INSERT INTO students (id, name, class_id, class_name, status, face_enrolled, passcode_enrolled, passcode, created_at, updated_at)
    VALUES (@id, @name, @class_id, @class_name, 'active', @face_enrolled, @passcode_enrolled, @passcode, @now, @now)
  `);

  for (const s of students) {
    insertStudent.run({ ...s, now });
  }

  const sessionId = "ses_morning_gate";
  db.prepare(`
    INSERT INTO attendance_sessions (id, title, class_id, class_name, site_id, device_id, status, opened_at, closed_at)
    VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL)
  `).run(
    sessionId,
    "Morning gate check-in",
    null,
    "All forms",
    "campus-north",
    "dev_gate_a",
    now,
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
  const result = seedIfEmpty();
  console.log(result.message);
}
