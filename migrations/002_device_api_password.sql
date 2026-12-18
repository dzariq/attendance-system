-- DejaOS access sample (:8080) uses base.password for /login.
-- Wiki Vbar (:8060) is a different stack; GateMark targets :8080 by default.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS api_password TEXT;
ALTER TABLE devices ALTER COLUMN port SET DEFAULT 8080;
