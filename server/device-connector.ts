/**
 * GateMark ↔ VF105 device connector.
 *
 * IMPORTANT — two different device HTTP stacks exist:
 *
 * 1) DejaOS access sample (`vf105_v12_access_sdk2.0`) — THIS connector.
 *    Base URL: `http://{lanHost}:8080`
 *    Auth: POST /login { userPassword } → Authorization: <accessToken>
 *    People: /insertUser, /delUser, /getUser
 *    Credentials (vouchers): /insertKey, /delKey, /getKey
 *      type "300" = face (extra.faceType 0 = JPEG base64, 1 = feature blob)
 *      type "400" = 6-digit passcode
 *    Config: /getConfig, /setConfig  (nested groups, e.g. { sys: { pwd: 1 } })
 *    Records: /getRecord (poll). Live push is MQTT `access_device/v2/event/access`,
 *    not the wiki Vbar `httpAddr` webhook.
 *
 * 2) Wiki Vbar VF HTTP protocol (doc 640) — NOT implemented here.
 *    Base URL: `http://{device_ip}:8060/` with body field `pass`, paths like
 *    /person/faceCreate, /person/whiteListSync, /setConfig httpAddr, /findRecords.
 *
 * Physical unit under test: 192.168.0.250:8080 (web login password default `password`).
 * Cloud VMs cannot reach that LAN IP — smoke-test from a Mac on the same LAN.
 */
import { createHash, randomBytes } from "node:crypto";
import { sql, nowIso } from "./db.js";

/** Permanent door permission id synced to every enrolled person. */
export const ALWAYS_PERMISSION_ID = "gm_always";

export type DeviceTarget = {
  deviceId: string;
  lanHost: string;
  port: number;
  /** DejaOS web /login password (`base.password`). Default on sample: `password`. */
  apiPassword: string;
};

export type ConnectorResult = {
  ok: boolean;
  stubbed: false;
  action: string;
  message: string;
  data?: unknown;
  unreachable?: boolean;
  /** True when device /login rejected the stored API password. */
  authFailed?: boolean;
};

export class DeviceHttpError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status = 502, body?: unknown) {
    super(message);
    this.name = "DeviceHttpError";
    this.status = status;
    this.body = body;
  }
}

type TokenCache = { token: string; expiresAt: number };
const tokenCache = new Map<string, TokenCache>();

async function log(deviceId: string | null, action: string, detail: unknown) {
  await sql(
    `INSERT INTO device_connector_log (device_id, action, detail, created_at)
     VALUES ($1, $2, $3, $4)`,
    [deviceId, action, JSON.stringify(detail), nowIso()],
  );
}

function baseUrl(target: DeviceTarget): string {
  const host = target.lanHost.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const port = target.port || 8080;
  return `http://${host}:${port}`;
}

function cacheKey(target: DeviceTarget): string {
  return `${target.deviceId}|${baseUrl(target)}`;
}

/** Drop cached access tokens for a device (call after apiPassword changes). */
export function clearDeviceTokens(deviceId: string) {
  for (const key of tokenCache.keys()) {
    if (key.startsWith(`${deviceId}|`)) tokenCache.delete(key);
  }
}

function newKeyId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function stripDataUrl(b64: string): string {
  const m = b64.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  return m ? m[1] : b64;
}

async function rawFetch(
  target: DeviceTarget,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 8_000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${baseUrl(target)}${path}`, {
      ...rest,
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = (err as Error)?.name === "AbortError";
    throw new DeviceHttpError(
      aborted
        ? `Device timed out at ${baseUrl(target)} (Cloud VM cannot reach LAN; test from Mac)`
        : `Device unreachable at ${baseUrl(target)}: ${(err as Error).message}`,
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

type DeviceEnvelope = {
  code?: number;
  message?: string;
  data?: unknown;
};

async function parseEnvelope(res: Response): Promise<DeviceEnvelope> {
  const text = await res.text();
  try {
    return JSON.parse(text) as DeviceEnvelope;
  } catch {
    throw new DeviceHttpError(
      `Non-JSON response from device (${res.status})`,
      502,
      text.slice(0, 200),
    );
  }
}

async function login(target: DeviceTarget, force = false): Promise<string> {
  const key = cacheKey(target);
  const cached = tokenCache.get(key);
  if (!force && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  const password = target.apiPassword || "password";
  const res = await rawFetch(target, "/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userPassword: password }),
    timeoutMs: 8_000,
  });
  const envelope = await parseEnvelope(res);
  if (envelope.code !== 200) {
    const authFail = envelope.code === 403 || envelope.code === 401;
    throw new DeviceHttpError(
      authFail
        ? `Device login rejected (wrong web/API password for ${baseUrl(target)}). Open the device UI at that URL, confirm the password, then update GateMark’s API password for this device.`
        : envelope.message || `Login failed (code ${envelope.code})`,
      authFail ? 401 : 502,
      envelope,
    );
  }
  const token = String(
    (envelope.data as { accessToken?: string } | null)?.accessToken || "",
  );
  if (!token) {
    throw new DeviceHttpError("Login succeeded but no accessToken returned", 502, envelope);
  }
  // Device tokens are valid ~24h; refresh a bit early.
  tokenCache.set(key, { token, expiresAt: Date.now() + 20 * 60 * 60 * 1000 });
  return token;
}

async function authedPost(
  target: DeviceTarget,
  path: string,
  data: unknown,
  opts: { timeoutMs?: number } = {},
): Promise<DeviceEnvelope> {
  const attempt = async (forceLogin: boolean) => {
    const token = await login(target, forceLogin);
    const res = await rawFetch(target, path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // DejaOS web UI sets Authorization to the raw accessToken (no "Bearer ").
        Authorization: token,
      },
      body: JSON.stringify({ data }),
      timeoutMs: opts.timeoutMs ?? 15_000,
    });
    return parseEnvelope(res);
  };

  let envelope = await attempt(false);
  if (envelope.code === 401) {
    tokenCache.delete(cacheKey(target));
    envelope = await attempt(true);
  }
  if (envelope.code !== 200) {
    const detail =
      Array.isArray(envelope.data) && envelope.data[0]
        ? JSON.stringify(envelope.data[0])
        : envelope.message || `Device returned code ${envelope.code}`;
    throw new DeviceHttpError(detail, 502, envelope);
  }
  return envelope;
}

async function ensureAlwaysPermission(target: DeviceTarget): Promise<void> {
  const listed = await authedPost(target, "/getPermission", {
    page: 0,
    size: 100,
    permissionId: ALWAYS_PERMISSION_ID,
  });
  const content = (listed.data as { content?: unknown[] } | null)?.content;
  if (Array.isArray(content) && content.length > 0) return;

  await authedPost(target, "/insertPermission", [
    {
      permissionId: ALWAYS_PERMISSION_ID,
      extra: { source: "gatemark" },
      time: { type: 0 },
    },
  ]);
}

async function upsertPerson(
  target: DeviceTarget,
  studentId: string,
  name: string,
): Promise<void> {
  await ensureAlwaysPermission(target);
  const existing = await authedPost(target, "/getUser", {
    page: 0,
    size: 10,
    userId: studentId,
  });
  const content = (existing.data as { content?: unknown[] } | null)?.content;
  const body = [
    {
      userId: studentId,
      name,
      permissionIds: [ALWAYS_PERMISSION_ID],
      extra: {},
    },
  ];
  if (Array.isArray(content) && content.length > 0) {
    await authedPost(target, "/modifyUser", body);
  } else {
    await authedPost(target, "/insertUser", body);
  }
}

async function findKeys(
  target: DeviceTarget,
  filter: { userId?: string; type?: string },
): Promise<{ keyId: string; type: string | number; userId: string; code?: string }[]> {
  const envelope = await authedPost(target, "/getKey", {
    page: 0,
    size: 100,
    ...filter,
  });
  const content = (envelope.data as { content?: unknown[] } | null)?.content;
  return (Array.isArray(content) ? content : []) as {
    keyId: string;
    type: string | number;
    userId: string;
    code?: string;
  }[];
}

function mapVoucherType(type: string | number | undefined): string {
  const t = String(type ?? "");
  if (t === "300") return "face";
  if (t === "400") return "passcode";
  if (t === "200" || t === "201" || t === "202") return "card";
  if (t === "500") return "fingerprint";
  return t || "unknown";
}

function resultOk(result: unknown): boolean {
  // DejaOS access sample: result 0 = success, 1 = failure (same polarity as wiki findRecords).
  return Number(result) === 0;
}

export async function bootstrapDevice(
  target: DeviceTarget,
): Promise<ConnectorResult> {
  const action = "bootstrap";
  try {
    await login(target, true);
    await ensureAlwaysPermission(target);
    const cfg = await authedPost(target, "/getConfig", "");
    const data = cfg.data as Record<string, unknown> | null;
    const sys = (data?.sys as Record<string, unknown> | undefined) || {};
    await log(target.deviceId, action, {
      baseUrl: baseUrl(target),
      sn: sys.sn,
      model: sys.model,
      permission: ALWAYS_PERMISSION_ID,
      note: "DejaOS :8080 login + always-permission ready",
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Bootstrapped ${baseUrl(target)} (SN ${sys.sn || "unknown"})`,
      data: { sn: sys.sn, model: sys.model, appVersion: sys.appVersion },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { error: message, unreachable: true });
    return {
      ok: false,
      stubbed: false,
      action,
      message,
      unreachable: true,
    };
  }
}

export async function pushConfig(
  target: DeviceTarget,
  httpAddr: string,
): Promise<ConnectorResult> {
  const action = "setConfig";
  try {
    // Enable passcode UI on device. Real-time punches are MQTT, not wiki httpAddr —
    // we still record the GateMark webhook URL for operators / future MQTT bridge.
    await authedPost(target, "/setConfig", {
      sys: { pwd: 1 },
    });
    await log(target.deviceId, action, {
      baseUrl: baseUrl(target),
      sys: { pwd: 1 },
      gatemarkWebhook: httpAddr,
      note:
        "DejaOS sample has no wiki httpAddr; enabled sys.pwd. Use MQTT access events or POST …/records/pull.",
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Enabled passcode (sys.pwd=1) on ${baseUrl(target)}. Webhook ${httpAddr} is for GateMark/MQTT bridge — not native DejaOS HTTP push.`,
      data: { httpAddr, mqttTopic: "access_device/v2/event/access" },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { error: message, httpAddr });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

export async function enrollFace(
  target: DeviceTarget,
  studentId: string,
  name: string,
  photoBase64?: string,
): Promise<ConnectorResult> {
  const action = "insertKey:face";
  try {
    if (!photoBase64) {
      const message =
        "Face enroll on VF105 requires photoBase64 (JPEG). Pass it in the enrollment request body.";
      await log(target.deviceId, action, { studentId, error: message });
      return { ok: false, stubbed: false, action, message };
    }
    await upsertPerson(target, studentId, name);
    const existing = await findKeys(target, { userId: studentId, type: "300" });
    if (existing.length > 0) {
      await authedPost(target, "/delKey", {
        keyIds: existing.map((k) => k.keyId),
      });
    }
    const keyId = newKeyId("face");
    await authedPost(
      target,
      "/insertKey",
      [
        {
          keyId,
          userId: studentId,
          type: "300",
          code: stripDataUrl(photoBase64),
          extra: { faceType: 0 },
        },
      ],
      { timeoutMs: 60_000 },
    );
    await log(target.deviceId, action, {
      studentId,
      keyId,
      faceType: 0,
      photoSha256: createHash("sha256")
        .update(stripDataUrl(photoBase64))
        .digest("hex")
        .slice(0, 16),
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Face enrolled for ${studentId} on ${baseUrl(target)}`,
      data: { keyId },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { studentId, error: message });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

export async function deleteFace(
  target: DeviceTarget,
  studentId: string,
): Promise<ConnectorResult> {
  const action = "delKey:face";
  try {
    const existing = await findKeys(target, { userId: studentId, type: "300" });
    if (existing.length > 0) {
      await authedPost(target, "/delKey", {
        keyIds: existing.map((k) => k.keyId),
      });
    }
    await log(target.deviceId, action, {
      studentId,
      deleted: existing.map((k) => k.keyId),
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Face credentials removed for ${studentId}`,
      data: { deleted: existing.length },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { studentId, error: message });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

/** Remove person + vouchers on device via DejaOS `/delUser`. */
export async function deletePerson(
  target: DeviceTarget,
  studentId: string,
): Promise<ConnectorResult> {
  const action = "delUser";
  try {
    await authedPost(target, "/delUser", [studentId]);
    await log(target.deviceId, action, { studentId });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Removed ${studentId} from ${baseUrl(target)}`,
    };
  } catch (err) {
    const result = failureResult(action, err);
    await log(target.deviceId, action, {
      studentId,
      error: result.message,
      authFailed: Boolean(result.authFailed),
    });
    return result;
  }
}

export async function syncPasscode(
  target: DeviceTarget,
  studentId: string,
  name: string,
  passcode: string,
): Promise<ConnectorResult> {
  const action = "insertKey:passcode";
  try {
    if (!/^\d{6}$/.test(passcode)) {
      throw new DeviceHttpError("Passcode must be exactly 6 digits", 400);
    }
    await upsertPerson(target, studentId, name);
    const existing = await findKeys(target, { userId: studentId, type: "400" });
    if (existing.length > 0) {
      await authedPost(target, "/delKey", {
        keyIds: existing.map((k) => k.keyId),
      });
    }
    const keyId = newKeyId("pwd");
    await authedPost(target, "/insertKey", [
      {
        keyId,
        userId: studentId,
        type: "400",
        code: passcode,
        extra: {},
      },
    ]);
    await log(target.deviceId, action, {
      studentId,
      keyId,
      userType: 400,
      userData: "***",
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Passcode synced for ${studentId} on ${baseUrl(target)}`,
      data: { keyId },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { studentId, error: message });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

export async function revokePasscode(
  target: DeviceTarget,
  studentId: string,
): Promise<ConnectorResult> {
  const action = "delKey:passcode";
  try {
    const existing = await findKeys(target, { userId: studentId, type: "400" });
    if (existing.length > 0) {
      await authedPost(target, "/delKey", {
        keyIds: existing.map((k) => k.keyId),
      });
    }
    await log(target.deviceId, action, {
      studentId,
      deleted: existing.map((k) => k.keyId),
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Passcode revoked for ${studentId}`,
      data: { deleted: existing.length },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { studentId, error: message });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

export async function pingDevice(
  target: DeviceTarget,
): Promise<ConnectorResult> {
  const action = "ping";
  try {
    // Prefer authenticated getConfig for SN/model; fall back to public probe.
    let data: Record<string, unknown> | null = null;
    try {
      const cfg = await authedPost(target, "/getConfig", "sys");
      data = (cfg.data as Record<string, unknown>) || null;
    } catch {
      const res = await rawFetch(target, "/getPublicConfig", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        timeoutMs: 5_000,
      });
      const envelope = await parseEnvelope(res);
      if (envelope.code !== 200) {
        throw new DeviceHttpError(
          envelope.message || "Public config probe failed",
          502,
          envelope,
        );
      }
      data = (envelope.data as Record<string, unknown>) || null;
    }
    const sys = (data?.sys as Record<string, unknown> | undefined) || data || {};
    await log(target.deviceId, action, {
      baseUrl: baseUrl(target),
      sn: sys.sn,
      model: sys.model || data?.model,
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Reachable ${baseUrl(target)} (model ${sys.model || data?.model || "?"})`,
      data: { sn: sys.sn, model: sys.model || data?.model },
    };
  } catch (err) {
    const message = (err as Error).message;
    await log(target.deviceId, action, { error: message, unreachable: true });
    return { ok: false, stubbed: false, action, message, unreachable: true };
  }
}

export type DeviceRecord = {
  id?: string;
  userId?: string;
  name?: string;
  type?: string | number;
  result?: number;
  timeStamp?: number;
  code?: string;
  message?: string;
  modality: string;
  recognizedAt: string;
  success: boolean;
};

export type DeviceUser = {
  userId: string;
  name: string;
  face: boolean;
  passcode: boolean;
};

function failureResult(
  action: string,
  err: unknown,
): ConnectorResult {
  const message = (err as Error).message;
  const httpErr = err instanceof DeviceHttpError ? err : null;
  const authFailed = httpErr?.status === 401;
  const unreachable =
    !authFailed &&
    (!httpErr || /unreachable|timed out/i.test(message));
  return {
    ok: false,
    stubbed: false,
    action,
    message,
    unreachable,
    authFailed: Boolean(authFailed),
  };
}

/** Page through DejaOS `/getUser` (+ `/getKey` for enrollment flags). */
export async function pullUsers(
  target: DeviceTarget,
  opts: { pageSize?: number; maxPages?: number } = {},
): Promise<ConnectorResult & { users?: DeviceUser[] }> {
  const action = "getUser";
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 100);
  const maxPages = Math.max(opts.maxPages ?? 40, 1);
  try {
    const byId = new Map<string, DeviceUser>();
    let page = 0;
    let totalPage = 1;
    while (page < totalPage && page < maxPages) {
      const envelope = await authedPost(target, "/getUser", {
        page,
        size: pageSize,
      });
      const payload = envelope.data as {
        content?: Record<string, unknown>[];
        totalPage?: number;
      } | null;
      const raw = Array.isArray(payload?.content) ? payload!.content! : [];
      for (const r of raw) {
        const userId = r.userId != null ? String(r.userId).trim() : "";
        if (!userId) continue;
        const nameRaw = r.name != null ? String(r.name).trim() : "";
        byId.set(userId, {
          userId,
          name: nameRaw || userId,
          face: false,
          passcode: false,
        });
      }
      const reported = Number(payload?.totalPage);
      totalPage = Number.isFinite(reported) && reported > 0 ? reported : page + 1;
      if (raw.length === 0) break;
      if (raw.length < pageSize && !(Number.isFinite(reported) && reported > page + 1)) {
        break;
      }
      page += 1;
    }

    // Best-effort voucher scan so Students enrollment badges match the device.
    try {
      let kPage = 0;
      let kTotal = 1;
      while (kPage < kTotal && kPage < maxPages) {
        const kenvelope = await authedPost(target, "/getKey", {
          page: kPage,
          size: pageSize,
        });
        const kpayload = kenvelope.data as {
          content?: { userId?: string; type?: string | number }[];
          totalPage?: number;
        } | null;
        const kraw = Array.isArray(kpayload?.content) ? kpayload!.content! : [];
        for (const k of kraw) {
          const userId = k.userId != null ? String(k.userId).trim() : "";
          if (!userId) continue;
          const user =
            byId.get(userId) ??
            ({
              userId,
              name: userId,
              face: false,
              passcode: false,
            } satisfies DeviceUser);
          const t = String(k.type ?? "");
          if (t === "300") user.face = true;
          if (t === "400") user.passcode = true;
          byId.set(userId, user);
        }
        const reported = Number(kpayload?.totalPage);
        kTotal = Number.isFinite(reported) && reported > 0 ? reported : kPage + 1;
        if (kraw.length === 0) break;
        if (kraw.length < pageSize && !(Number.isFinite(reported) && reported > kPage + 1)) {
          break;
        }
        kPage += 1;
      }
    } catch {
      // Users still useful without voucher enrichment.
    }

    const users = [...byId.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    await log(target.deviceId, action, {
      count: users.length,
      pageSize,
    });
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Pulled ${users.length} user(s) from ${baseUrl(target)}`,
      users,
      data: { total: users.length },
    };
  } catch (err) {
    const result = failureResult(action, err);
    await log(target.deviceId, action, {
      error: result.message,
      authFailed: Boolean(result.authFailed),
    });
    return result;
  }
}

export type DeviceLiveConfig = {
  sn: string;
  uuid: string;
  mqttAddr: string;
  mqttUsername: string;
  mqttPassword: string;
  mqttPrefix: string;
};

export async function readLiveConfig(
  target: DeviceTarget,
): Promise<DeviceLiveConfig & { heartEn: number; mqttClientId: string }> {
  const cfg = await authedPost(target, "/getConfig", "");
  const data = (cfg.data || {}) as Record<string, unknown>;
  const sys = (data.sys as Record<string, unknown> | undefined) || {};
  const mqtt = (data.mqtt as Record<string, unknown> | undefined) || {};
  return {
    sn: String(sys.sn || ""),
    uuid: String(sys.uuid || ""),
    mqttAddr: String(mqtt.addr || data["mqtt.addr"] || ""),
    mqttUsername: String(mqtt.username || data["mqtt.username"] || ""),
    mqttPassword: String(mqtt.password || data["mqtt.password"] || ""),
    mqttPrefix: String(mqtt.prefix || data["mqtt.prefix"] || ""),
    heartEn: Number(sys.heart_en ?? 0),
    mqttClientId: String(mqtt.clientId || ""),
  };
}

export async function setDeviceConfig(
  target: DeviceTarget,
  config: Record<string, unknown>,
): Promise<void> {
  await authedPost(target, "/setConfig", config);
}

export async function pullRecords(
  target: DeviceTarget,
  opts: {
    page?: number;
    size?: number;
    startTime?: number;
    endTime?: number;
    quiet?: boolean;
  } = {},
): Promise<ConnectorResult & { records?: DeviceRecord[] }> {
  const action = "getRecord";
  try {
    const envelope = await authedPost(target, "/getRecord", {
      page: opts.page ?? 0,
      size: opts.size ?? 50,
      ...(opts.startTime != null ? { startTime: opts.startTime } : {}),
      ...(opts.endTime != null ? { endTime: opts.endTime } : {}),
    });
    const payload = envelope.data as { content?: Record<string, unknown>[] } | null;
    const raw = Array.isArray(payload?.content) ? payload!.content! : [];
    const records: DeviceRecord[] = raw.map((r) => {
      const ts = Number(r.timeStamp);
      const recognizedAt = Number.isFinite(ts)
        ? new Date(ts * 1000).toISOString()
        : nowIso();
      return {
        id: r.id != null ? String(r.id) : undefined,
        userId: r.userId != null ? String(r.userId) : undefined,
        name: r.name != null ? String(r.name) : undefined,
        type: r.type as string | number | undefined,
        result: r.result != null ? Number(r.result) : undefined,
        timeStamp: Number.isFinite(ts) ? ts : undefined,
        code: r.code != null ? String(r.code) : undefined,
        message: r.message != null ? String(r.message) : undefined,
        modality: mapVoucherType(r.type as string | number | undefined),
        recognizedAt,
        success: resultOk(r.result),
      };
    });
    if (!opts.quiet) {
      await log(target.deviceId, action, {
        count: records.length,
        page: opts.page ?? 0,
      });
    }
    return {
      ok: true,
      stubbed: false,
      action,
      message: `Pulled ${records.length} record(s) from ${baseUrl(target)}`,
      records,
      data: {
        total: (payload as { total?: number } | null)?.total,
        totalPage: (payload as { totalPage?: number } | null)?.totalPage,
      },
    };
  } catch (err) {
    const result = failureResult(action, err);
    if (!opts.quiet) {
      await log(target.deviceId, action, {
        error: result.message,
        authFailed: Boolean(result.authFailed),
      });
    }
    return result;
  }
}

export function targetFromRow(row: Record<string, unknown>): DeviceTarget {
  return {
    deviceId: String(row.id),
    lanHost: String(row.lan_host),
    port: Number(row.port) || 8080,
    apiPassword: String(row.api_password || "password"),
  };
}

export async function recentConnectorLogs(limit = 40) {
  return sql(
    `SELECT id, device_id as "deviceId", action, detail, created_at as "createdAt"
     FROM device_connector_log ORDER BY id DESC LIMIT $1`,
    [limit],
  );
}
