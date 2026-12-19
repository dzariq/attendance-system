import mqtt, { type MqttClient } from "mqtt";
import { sql, nowIso } from "./db.js";
import * as connector from "./device-connector.js";
import {
  localMqttUrlForDevice,
  localMqttUrlForGateMark,
} from "./local-mqtt.js";
import { ingestDeviceRecords, ingestMqttAccess } from "./routes.js";

const POLL_MS = 2000;
const MQTT_REFRESH_MS = 30_000;
const PAGE_SIZE = 50;
const MAX_PAGES = 8;

type DeviceRow = Record<string, unknown>;

type MqttBinding = {
  deviceId: string;
  uuid: string;
  sn: string;
  client: MqttClient;
  topic: string;
  brokerKey: string;
};

let pollTimer: ReturnType<typeof setInterval> | null = null;
let mqttTimer: ReturnType<typeof setInterval> | null = null;
let polling = false;
const mqttByDevice = new Map<string, MqttBinding>();
const lastPollError = new Map<string, string>();

function isLanDevice(row: DeviceRow) {
  const host = String(row.lan_host || "");
  return host !== "" && host !== "127.0.0.1" && host !== "localhost";
}

async function boundLanDevices() {
  const rows = await sql(
    `SELECT * FROM devices
     WHERE school_id IS NOT NULL AND class_id IS NOT NULL
       AND status != 'disabled'`,
  );
  return rows.filter(isLanDevice);
}

async function pullDevicePages(row: DeviceRow) {
  const target = connector.targetFromRow(row);
  const records: NonNullable<
    Awaited<ReturnType<typeof connector.pullRecords>>["records"]
  > = [];
  let totalPage = 1;
  for (let page = 0; page < totalPage && page < MAX_PAGES; page += 1) {
    const result = await connector.pullRecords(target, {
      page,
      size: PAGE_SIZE,
      quiet: true,
    });
    if (!result.ok || !result.records) {
      return result;
    }
    records.push(...result.records);
    const reported = Number(
      (result.data as { totalPage?: number } | undefined)?.totalPage,
    );
    totalPage = Number.isFinite(reported) && reported > 0 ? reported : page + 1;
    if (result.records.length === 0) break;
  }
  return {
    ok: true as const,
    records,
    stubbed: false as const,
    action: "getRecord",
    message: `Pulled ${records.length} record(s)`,
  };
}

async function pollOnce() {
  if (polling) return;
  polling = true;
  try {
    const devices = await boundLanDevices();
    for (const row of devices) {
      const deviceId = String(row.id);
      try {
        const pulled = await pullDevicePages(row);
        if (!pulled.ok || !("records" in pulled) || !pulled.records) {
          const message =
            "message" in pulled ? String(pulled.message) : "pull failed";
          if (lastPollError.get(deviceId) !== message) {
            lastPollError.set(deviceId, message);
            console.warn(`[record-sync] ${deviceId}: ${message}`);
          }
          continue;
        }
        lastPollError.delete(deviceId);
        const punches = await ingestDeviceRecords(
          row,
          pulled.records,
          "records_poll",
        );
        const created = punches.filter((p) => p.created).length;
        const now = nowIso();
        await sql(
          `UPDATE devices SET last_seen_at=$1, updated_at=$2 WHERE id=$3`,
          [now, now, deviceId],
        );
        if (created > 0) {
          console.log(
            `[record-sync] ${deviceId}: ingested ${created} new punch(es) from device records`,
          );
        }
      } catch (err) {
        const message = (err as Error).message;
        if (lastPollError.get(deviceId) !== message) {
          lastPollError.set(deviceId, message);
          console.warn(`[record-sync] ${deviceId}: ${message}`);
        }
      }
    }
  } finally {
    polling = false;
  }
}

function closeMqtt(deviceId: string) {
  const existing = mqttByDevice.get(deviceId);
  if (!existing) return;
  existing.client.end(true);
  mqttByDevice.delete(deviceId);
}

async function refreshMqtt() {
  const devices = await boundLanDevices();
  const seen = new Set<string>();
  for (const row of devices) {
    const deviceId = String(row.id);
    seen.add(deviceId);
    try {
      const live = await connector.readLiveConfig(connector.targetFromRow(row));
      const deviceBroker = localMqttUrlForDevice();
      if (live.mqttAddr !== deviceBroker) {
        await connector.setDeviceConfig(connector.targetFromRow(row), {
          mqtt: { addr: deviceBroker },
        });
        console.log(
          `[record-sync] pointed ${deviceId} MQTT at GateMark broker ${deviceBroker} (was ${live.mqttAddr || "unset"})`,
        );
      }
      if (live.heartEn) {
        await connector.setDeviceConfig(connector.targetFromRow(row), {
          sys: { heart_en: 0 },
        });
      }
      const topic = `${live.mqttPrefix}access_device/v2/event/#`;
      const brokerKey = `${deviceBroker}|${topic}|${live.uuid}|${live.sn}`;
      const current = mqttByDevice.get(deviceId);
      if (current?.brokerKey === brokerKey && current.client.connected) {
        current.uuid = live.uuid;
        current.sn = live.sn;
        continue;
      }
      closeMqtt(deviceId);
      console.log(
        `[record-sync] mqtt config ${deviceId} sn=${live.sn} uuid=${live.uuid || "-"} prefix=${live.mqttPrefix || "-"} heart=${live.heartEn} addr=${deviceBroker}`,
      );
      const client = mqtt.connect(localMqttUrlForGateMark(), {
        reconnectPeriod: 2000,
        connectTimeout: 8000,
        clientId: `gatemark-${deviceId}-${Math.random().toString(16).slice(2, 8)}`,
      });
      const binding: MqttBinding = {
        deviceId,
        uuid: live.uuid,
        sn: live.sn,
        client,
        topic,
        brokerKey,
      };
      mqttByDevice.set(deviceId, binding);
      client.on("connect", () => {
        client.subscribe(topic, { qos: 1 }, (err) => {
          if (err) {
            console.warn(`[record-sync] mqtt subscribe failed for ${deviceId}: ${err.message}`);
            return;
          }
          console.log(`[record-sync] mqtt listening for ${deviceId} on ${topic}`);
        });
      });
      client.on("error", (err) => {
        console.warn(`[record-sync] mqtt ${deviceId}: ${err.message}`);
      });
      client.on("message", (msgTopic, buf) => {
        void handleMqttMessage(binding, buf, msgTopic);
      });
    } catch (err) {
      closeMqtt(deviceId);
      console.warn(
        `[record-sync] mqtt config ${deviceId}: ${(err as Error).message}`,
      );
    }
  }
  for (const deviceId of [...mqttByDevice.keys()]) {
    if (!seen.has(deviceId)) closeMqtt(deviceId);
  }
}

async function handleMqttMessage(
  binding: MqttBinding,
  buf: Buffer,
  msgTopic = "",
) {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
  } catch {
    console.warn(`[record-sync] mqtt non-json ${binding.deviceId} topic=${msgTopic}`);
    return;
  }
  const uuid = payload.uuid != null ? String(payload.uuid) : "";
  if (binding.uuid && uuid && uuid !== binding.uuid) {
    console.warn(`[record-sync] mqtt uuid mismatch for ${binding.deviceId}`);
    return;
  }
  if (!msgTopic.endsWith("/access") && msgTopic !== "access") {
    return;
  }

  const rows = await sql(`SELECT * FROM devices WHERE id = $1`, [
    binding.deviceId,
  ]);
  const row = rows[0];
  if (!row) return;
  const punches = await ingestMqttAccess(row, payload);
  const created = punches.filter((p) => p.created).length;
  if (created > 0) {
    console.log(
      `[record-sync] ${binding.deviceId}: ingested ${created} live MQTT punch(es)`,
    );
  }
}

export function startRecordSync() {
  if (pollTimer) return;
  console.log(
    "[record-sync] polling VF105 /getRecord every 2s and listening for MQTT access events",
  );
  void pollOnce();
  void refreshMqtt();
  pollTimer = setInterval(() => void pollOnce(), POLL_MS);
  mqttTimer = setInterval(() => void refreshMqtt(), MQTT_REFRESH_MS);
}

export function stopRecordSync() {
  if (pollTimer) clearInterval(pollTimer);
  if (mqttTimer) clearInterval(mqttTimer);
  pollTimer = null;
  mqttTimer = null;
  for (const deviceId of [...mqttByDevice.keys()]) closeMqtt(deviceId);
}
