-- A class owns at most one VF device.
CREATE UNIQUE INDEX IF NOT EXISTS devices_one_class
  ON devices (class_id)
  WHERE class_id IS NOT NULL;
