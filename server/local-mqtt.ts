import { createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import { Aedes } from "aedes";

export const LOCAL_MQTT_PORT = Number(process.env.GATEMARK_MQTT_PORT) || 1883;

let server: Server | null = null;

export function detectLanIp(): string {
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("192.168.") || entry.address.startsWith("10.")) {
        return entry.address;
      }
    }
  }
  return "127.0.0.1";
}

export function localMqttUrlForDevice(): string {
  return `mqtt://${detectLanIp()}:${LOCAL_MQTT_PORT}`;
}

export function localMqttUrlForGateMark(): string {
  return `mqtt://127.0.0.1:${LOCAL_MQTT_PORT}`;
}

export async function startLocalMqttBroker(): Promise<void> {
  if (server) return;
  const broker = await Aedes.createBroker();
  server = createServer(broker.handle);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(LOCAL_MQTT_PORT, "0.0.0.0", () => {
      server!.off("error", reject);
      resolve();
    });
  });
  broker.on("client", (client) => {
    console.log(`[local-mqtt] client connected ${client.id}`);
  });
  console.log(
    `[local-mqtt] broker listening on 0.0.0.0:${LOCAL_MQTT_PORT} (device url ${localMqttUrlForDevice()})`,
  );
}
