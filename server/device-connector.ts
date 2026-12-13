/**
 * Stub VF-series device connector.
 * Real LAN calls to :8060 are not made in this prototype slice.
 */
import { sql, nowIso } from "./db.js";

export type ConnectorResult = {
  ok: boolean;
  stubbed: true;
  action: string;
  message: string;
};

async function log(deviceId: string | null, action: string, detail: unknown) {
  await sql(
    `INSERT INTO device_connector_log (device_id, action, detail, created_at)
     VALUES ($1, $2, $3, $4)`,
    [deviceId, action, JSON.stringify(detail), nowIso()],
  );
}

export async function bootstrapDevice(
  deviceId: string,
  lanHost: string,
): Promise<ConnectorResult> {
  const action = "setPassWord";
  await log(deviceId, action, { lanHost, note: "stub — would POST /setPassWord" });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed bootstrap for ${lanHost}:8060`,
  };
}

export async function pushConfig(
  deviceId: string,
  lanHost: string,
  httpAddr: string,
): Promise<ConnectorResult> {
  const action = "setConfig";
  await log(deviceId, action, {
    lanHost,
    httpAddr,
    recMode: 2,
    opendoorShow: true,
    note: "stub — would POST /setConfig",
  });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed setConfig httpAddr=${httpAddr}`,
  };
}

export async function enrollFace(
  deviceId: string,
  studentId: string,
  name: string,
): Promise<ConnectorResult> {
  const action = "faceCreate";
  await log(deviceId, action, {
    employeeNumber: studentId,
    name,
    note: "stub — would POST /person/faceCreate",
  });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed faceCreate for ${studentId} on ${deviceId}`,
  };
}

export async function deleteFace(
  deviceId: string,
  studentId: string,
): Promise<ConnectorResult> {
  const action = "faceDelete";
  await log(deviceId, action, {
    employeeNumber: studentId,
    note: "stub — would POST /person/faceDelete",
  });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed faceDelete for ${studentId}`,
  };
}

export async function syncPasscode(
  deviceId: string,
  studentId: string,
  name: string,
  passcode: string,
): Promise<ConnectorResult> {
  const action = "whiteListSync";
  await log(deviceId, action, {
    userType: 404,
    userId: studentId,
    userName: name,
    userData: "***",
    note: "stub — would POST /person/whiteListSync",
  });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed passcode whitelist for ${studentId}`,
  };
}

export async function revokePasscode(
  deviceId: string,
  studentId: string,
): Promise<ConnectorResult> {
  const action = "whiteListRevoke";
  await log(deviceId, action, {
    userType: 404,
    userId: studentId,
    note: "stub — would sync revoke",
  });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed passcode revoke for ${studentId}`,
  };
}

export async function pingDevice(
  deviceId: string,
  lanHost: string,
): Promise<ConnectorResult> {
  const action = "ping";
  await log(deviceId, action, { lanHost, note: "stub — device unreachable by design" });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed ping to ${lanHost}:8060 (mock online)`,
  };
}

export async function recentConnectorLogs(limit = 40) {
  return sql(
    `SELECT id, device_id as "deviceId", action, detail, created_at as "createdAt"
     FROM device_connector_log ORDER BY id DESC LIMIT $1`,
    [limit],
  );
}
