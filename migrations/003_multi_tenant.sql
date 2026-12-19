-- Tenant = school. Each VF device belongs to one school class.
CREATE TABLE IF NOT EXISTS schools (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id),
  name TEXT NOT NULL,
  code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS classes_school_code
  ON classes (school_id, code);

ALTER TABLE devices ADD COLUMN IF NOT EXISTS school_id TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS class_id TEXT;

ALTER TABLE students ADD COLUMN IF NOT EXISTS school_id TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS user_id TEXT;

ALTER TABLE punches ADD COLUMN IF NOT EXISTS school_id TEXT;
ALTER TABLE punches ADD COLUMN IF NOT EXISTS class_id TEXT;

ALTER TABLE attendance_sessions ADD COLUMN IF NOT EXISTS school_id TEXT;

INSERT INTO schools (id, name, created_at, updated_at)
SELECT 'sch_collinz', 'Collinz', NOW()::text, NOW()::text
WHERE NOT EXISTS (SELECT 1 FROM schools WHERE id = 'sch_collinz');

INSERT INTO classes (id, school_id, name, code, created_at, updated_at)
SELECT 'cls_form3a', 'sch_collinz', 'Form 3A', 'FORM3-A', NOW()::text, NOW()::text
WHERE NOT EXISTS (SELECT 1 FROM classes WHERE id = 'cls_form3a');

-- Existing VF105 (and any unscoped device) lands on Collinz / Form 3A.
UPDATE devices
SET school_id = COALESCE(school_id, 'sch_collinz'),
    class_id = COALESCE(class_id, 'cls_form3a')
WHERE school_id IS NULL OR class_id IS NULL;

UPDATE students
SET user_id = COALESCE(NULLIF(user_id, ''), id),
    school_id = COALESCE(school_id, 'sch_collinz'),
    class_id = CASE
      WHEN class_id IS NULL OR class_id IN ('FORM3-A', 'Form 3A') THEN 'cls_form3a'
      ELSE class_id
    END,
    class_name = COALESCE(class_name, 'Form 3A'),
    device_id = COALESCE(device_id, 'dev_vf105_gate')
WHERE school_id IS NULL OR device_id IS NULL OR user_id IS NULL OR user_id = ''
   OR class_id IS NULL OR class_id IN ('FORM3-A', 'Form 3A');

UPDATE punches p
SET school_id = COALESCE(p.school_id, d.school_id),
    class_id = COALESCE(p.class_id, d.class_id)
FROM devices d
WHERE p.device_id = d.id
  AND (p.school_id IS NULL OR p.class_id IS NULL);

UPDATE attendance_sessions
SET school_id = COALESCE(school_id, 'sch_collinz')
WHERE school_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS students_device_user
  ON students (device_id, user_id);
