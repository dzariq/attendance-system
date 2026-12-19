const BASE = "/api/v1";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail =
      (typeof data.message === "string" && data.message) ||
      (typeof data.error === "string" && data.error) ||
      `Request failed (${res.status})`;
    throw new Error(detail);
  }
  return data as T;
}

export type Enrollment = { face: boolean; passcode: boolean };

export type School = {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ClassRow = {
  id: string;
  schoolId: string;
  name: string;
  code: string | null;
  deviceId?: string | null;
  deviceName?: string | null;
  sessionId?: string | null;
  sessionStatus?: "open" | "none";
  sessionOpenedAt?: string | null;
};

export type Student = {
  id: string;
  userId?: string;
  name: string;
  schoolId?: string | null;
  classId: string | null;
  className: string | null;
  deviceId?: string | null;
  status: string;
  enrollment: Enrollment;
  hasPasscode: boolean;
};

export type Device = {
  id: string;
  name: string;
  lanHost: string;
  port: number;
  siteId: string | null;
  schoolId?: string | null;
  classId?: string | null;
  schoolName?: string | null;
  className?: string | null;
  hasDeviceKey?: boolean;
  hasApiPassword?: boolean;
  status: string;
  lastSeenAt: string | null;
  syncState: string | null;
};

export type Punch = {
  punchId: string;
  studentId: string;
  studentName?: string;
  deviceId: string;
  deviceName?: string;
  schoolId?: string | null;
  classId?: string | null;
  sessionId: string | null;
  modality: string;
  recognizedAt: string;
  status: string;
  dedupeKey: string;
};

export type Session = {
  id: string;
  title: string;
  classId: string | null;
  className: string | null;
  siteId: string | null;
  deviceId: string | null;
  status: string;
  openedAt: string;
  closedAt: string | null;
};

function withQuery(path: string, qs?: Record<string, string | undefined>) {
  if (!qs) return path;
  const params = new URLSearchParams();
  Object.entries(qs).forEach(([k, v]) => {
    if (v) params.set(k, v);
  });
  const q = params.toString();
  return `${path}${q ? `?${q}` : ""}`;
}

export const api = {
  listSchools: () => request<{ schools: School[] }>("/schools"),
  createSchool: (body: { name: string; id?: string }) =>
    request<School>("/schools", { method: "POST", body: JSON.stringify(body) }),
  listClasses: (qs?: Record<string, string | undefined>) =>
    request<{ classes: ClassRow[] }>(withQuery("/classes", qs)),
  createClass: (body: {
    schoolId: string;
    name: string;
    code?: string;
    id?: string;
  }) =>
    request<ClassRow>("/classes", { method: "POST", body: JSON.stringify(body) }),
  updateClass: (
    id: string,
    body: { name?: string; code?: string; schoolId?: string },
  ) =>
    request<ClassRow>(`/classes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  assignClassDevice: (id: string, deviceId: string | null) =>
    request<ClassRow>(`/classes/${id}/device`, {
      method: "POST",
      body: JSON.stringify({ deviceId }),
    }),
  deleteClass: (id: string) =>
    request<{ classId: string; deleted: boolean }>(`/classes/${id}`, {
      method: "DELETE",
    }),
  startClassSession: (id: string) =>
    request<ClassRow>(`/classes/${id}/sessions/start`, {
      method: "POST",
      body: "{}",
    }),
  endClassSession: (id: string) =>
    request<ClassRow>(`/classes/${id}/sessions/end`, {
      method: "POST",
      body: "{}",
    }),

  listStudents: (qs?: Record<string, string | undefined>) =>
    request<{ students: Student[] }>(withQuery("/students", qs)),
  createStudent: (body: {
    id?: string;
    name: string;
    classId?: string;
    className?: string;
  }) =>
    request<Student>("/students", { method: "POST", body: JSON.stringify(body) }),
  updateStudent: (id: string, body: Partial<Student> & { status?: string }) =>
    request<Student>(`/students/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deactivateStudent: (id: string) =>
    request(`/students/${id}?soft=1`, { method: "DELETE" }),
  deleteStudent: (id: string, opts?: { fromDevice?: boolean }) =>
    request<{
      studentId: string;
      deleted: boolean;
      message?: string;
      deviceResults?: { deviceId: string; ok: boolean; message: string }[];
    }>(`/students/${id}`, {
      method: "DELETE",
      body: JSON.stringify({
        fromDevice: opts?.fromDevice !== false,
      }),
    }),
  enrollFace: (id: string, replace = true, photoBase64?: string) =>
    request(`/students/${id}/enrollment/face`, {
      method: "POST",
      body: JSON.stringify({ replace, photoBase64 }),
    }),
  revokeFace: (id: string) =>
    request(`/students/${id}/enrollment/face`, { method: "DELETE" }),
  issuePasscode: (id: string) =>
    request<{ passcode: string }>(`/students/${id}/enrollment/passcode`, {
      method: "POST",
      body: JSON.stringify({ rotate: true }),
    }),
  revokePasscode: (id: string) =>
    request(`/students/${id}/enrollment/passcode`, { method: "DELETE" }),

  listDevices: (qs?: Record<string, string | undefined>) =>
    request<{ devices: Device[] }>(withQuery("/devices", qs)),
  createDevice: (body: {
    name: string;
    lanHost: string;
    port?: number;
    siteId?: string;
    schoolId?: string;
    classId?: string;
    deviceKey?: string;
    apiPassword?: string;
  }) =>
    request<Device>("/devices", { method: "POST", body: JSON.stringify(body) }),
  updateDevice: (
    id: string,
    body: {
      name?: string;
      lanHost?: string;
      port?: number;
      siteId?: string;
      schoolId?: string;
      classId?: string;
      deviceKey?: string;
      apiPassword?: string;
    },
  ) =>
    request<Device>(`/devices/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  bootstrapDevice: (id: string) =>
    request(`/devices/${id}/bootstrap`, { method: "POST", body: "{}" }),
  pushConfig: (id: string) =>
    request(`/devices/${id}/config`, { method: "POST", body: "{}" }),
  pingDevice: (id: string) =>
    request(`/devices/${id}/ping`, { method: "POST", body: "{}" }),
  pullRecords: (id: string, body?: { page?: number; size?: number }) =>
    request(`/devices/${id}/records/pull`, {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  pullUsers: (id: string, body?: { size?: number; maxPages?: number }) =>
    request(`/devices/${id}/users/pull`, {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  disableDevice: (id: string) =>
    request(`/devices/${id}?soft=1`, { method: "DELETE" }),
  deleteDevice: (id: string) =>
    request<{ deviceId: string; deleted: boolean; message?: string }>(
      `/devices/${id}`,
      { method: "DELETE", body: "{}" },
    ),

  listPunches: (qs: Record<string, string | undefined>) =>
    request<{ punches: Punch[] }>(withQuery("/attendance/punches", qs)),
  voidPunch: (id: string) =>
    request(`/attendance/punches/${id}/void`, { method: "POST", body: "{}" }),

  listSessions: () =>
    request<{ sessions: Session[] }>("/attendance/sessions"),
  openSession: (body: {
    title: string;
    classId?: string;
    className?: string;
    siteId?: string;
    deviceId?: string;
  }) =>
    request<Session>("/attendance/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  closeSession: (id: string) =>
    request(`/attendance/sessions/${id}/close`, {
      method: "POST",
      body: "{}",
    }),

  simulate: (body: {
    deviceId: string;
    studentId: string;
    modality: "face" | "passcode";
  }) =>
    request<{
      punch: Punch;
      duplicate: boolean;
      simulatedPayload: unknown;
    }>("/simulator/recognize", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  connectorLogs: () =>
    request<{
      logs: {
        id: number;
        deviceId: string;
        action: string;
        detail: string;
        createdAt: string;
      }[];
    }>("/simulator/connector-logs"),
};

export function formatTime(iso: string | null | undefined) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
