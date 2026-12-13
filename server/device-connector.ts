/**
 * Stub VF-series device connector.
 * Real LAN calls to :8060 are not made in this prototype slice.
 */
import { db, nowIso } from "./db.js";

export type ConnectorResult = {
  ok: boolean;
  stubbed: true;
  action: string;
  message: string;
};

function log(deviceId: string | null, action: string, detail: unknown) {
  db.prepare(
    `INSERT INTO device_connector_log (device_id, action, detail, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(deviceId, action, JSON.stringify(detail), nowIso());
}

export function bootstrapDevice(deviceId: string, lanHost: string): ConnectorResult {
  const action = "setPassWord";
  log(deviceId, action, { lanHost, note: "stub — would POST /setPassWord" });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed bootstrap for ${lanHost}:8060`,
  };
}

export function pushConfig(
  deviceId: string,
  lanHost: string,
  httpAddr: string,
): ConnectorResult {
  const action = "setConfig";
  log(deviceId, action, {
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

export function enrollFace(
  deviceId: string,
  studentId: string,
  name: string,
): ConnectorResult {
  const action = "faceCreate";
  log(deviceId, action, {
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

export function deleteFace(deviceId: string, studentId: string): ConnectorResult {
  const action = "faceDelete";
  log(deviceId, action, {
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

export function syncPasscode(
  deviceId: string,
  studentId: string,
  name: string,
  passcode: string,
): ConnectorResult {
  const action = "whiteListSync";
  log(deviceId, action, {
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

export function revokePasscode(deviceId: string, studentId: string): ConnectorResult {
  const action = "whiteListRevoke";
  log(deviceId, action, {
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

export function pingDevice(deviceId: string, lanHost: string): ConnectorResult {
  const action = "ping";
  log(deviceId, action, { lanHost, note: "stub — device unreachable by design" });
  return {
    ok: true,
    stubbed: true,
    action,
    message: `Stubbed ping to ${lanHost}:8060 (mock online)`,
  };
}

export function recentConnectorLogs(limit = 40) {
  return db
    .prepare(
      `SELECT id, device_id as deviceId, action, detail, created_at as createdAt
       FROM device_connector_log ORDER BY id DESC LIMIT ?`,
    )
    .all(limit);
}
