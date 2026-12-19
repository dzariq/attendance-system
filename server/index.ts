import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { startLocalMqttBroker } from "./local-mqtt.js";
import { api } from "./routes.js";
import { startRecordSync } from "./record-sync.js";
import { seedIfEmpty } from "./seed.js";
import { ensureDefaultTenant } from "./tenant.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;

const seedResult = await seedIfEmpty();
console.log(seedResult.message);
await ensureDefaultTenant();
// Render cannot reach the campus LAN. The Mac attendance-local service owns MQTT
// and device HTTP, then pushes punches and users to this cloud process.
const cloudHost = Boolean(process.env.RENDER);
if (!cloudHost) {
  await startLocalMqttBroker();
} else {
  console.log("[cloud] LAN MQTT broker and device polling stay on the Mac gateway");
}

const app = express();
const corsOrigin = process.env.CORS_ORIGIN;
app.use(
  cors(
    corsOrigin
      ? { origin: corsOrigin, credentials: true }
      : { origin: false },
  ),
);
app.use(express.json({ limit: "2mb" }));

app.use("/api/v1", api);

const distDir = path.join(__dirname, "..", "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(distDir, "index.html"));
  });
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Device Attendance API listening on http://127.0.0.1:${PORT}`);
  console.log(`REST base: http://127.0.0.1:${PORT}/api/v1`);
  if (!cloudHost) startRecordSync();
});
