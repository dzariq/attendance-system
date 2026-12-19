import { FormEvent, useEffect, useState } from "react";
import {
  api,
  formatTime,
  type Device,
  type Punch,
  type Student,
} from "../api";
import { scopeQuery, useTenant } from "../tenant";

export default function Simulator() {
  const tenant = useTenant();
  const [students, setStudents] = useState<Student[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [logs, setLogs] = useState<
    { id: number; deviceId: string; action: string; detail: string; createdAt: string }[]
  >([]);
  const [form, setForm] = useState({
    deviceId: "",
    studentId: "",
    modality: "face" as "face" | "passcode",
  });
  const [lastPunch, setLastPunch] = useState<Punch | null>(null);
  const [payload, setPayload] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const scope = scopeQuery(tenant);
    const [s, d, l] = await Promise.all([
      api.listStudents(scope),
      api.listDevices({
        schoolId: tenant.schoolId || undefined,
        classId: tenant.classId || undefined,
      }),
      api.connectorLogs(),
    ]);
    const activeDevices = d.devices.filter((x) => x.status !== "disabled");
    const activeStudents = s.students.filter((x) => x.status === "active");
    setStudents(activeStudents);
    setDevices(activeDevices);
    setLogs(l.logs);
    const preferredDevice =
      activeDevices.find((x) => x.id === "dev_gate_a") || activeDevices[0];
    const preferredStudent =
      activeStudents.find((x) => x.id === "STU2024001") || activeStudents[0];
    setForm((f) => ({
      ...f,
      deviceId: f.deviceId || preferredDevice?.id || "",
      studentId: f.studentId || preferredStudent?.id || "",
    }));
  }

  useEffect(() => {
    if (!tenant.ready) return;
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.ready, tenant.schoolId, tenant.classId, tenant.deviceId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFlash(null);
    try {
      const result = await api.simulate({
        deviceId: form.deviceId,
        studentId: form.studentId,
        modality: form.modality,
      });
      setLastPunch(result.punch);
      setPayload(result.simulatedPayload);
      setFlash(
        result.duplicate
          ? "Duplicate recognition (deduped) — existing punch returned."
          : `Punch ${result.punch.status}: ${result.punch.punchId}`,
      );
      const l = await api.connectorLogs();
      setLogs(l.logs);
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  const selected = students.find((s) => s.id === form.studentId);

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Device simulator</h1>
          <p>
            Mock a VF terminal recognition and POST to the webhook ingest path —
            no hardware needed.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onSubmit}>
        <h2>Simulate recognition</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="sim-device">Device</label>
            <select
              id="sim-device"
              required
              value={form.deviceId}
              onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.lanHost})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sim-student">Student</label>
            <select
              id="sim-student"
              required
              value={form.studentId}
              onChange={(e) => setForm({ ...form, studentId: e.target.value })}
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.id}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sim-mod">Modality</label>
            <select
              id="sim-mod"
              value={form.modality}
              onChange={(e) =>
                setForm({
                  ...form,
                  modality: e.target.value as "face" | "passcode",
                })
              }
            >
              <option value="face">face</option>
              <option value="passcode">passcode</option>
            </select>
          </div>
        </div>
        {selected && (
          <p className="muted" style={{ marginTop: 0 }}>
            Enrollment: face{" "}
            <strong>{selected.enrollment.face ? "yes" : "no"}</strong>, passcode{" "}
            <strong>{selected.enrollment.passcode ? "yes" : "no"}</strong>
          </p>
        )}
        <button className="btn btn-primary" type="submit">
          Fire recognition
        </button>
      </form>

      {lastPunch && (
        <div className="panel">
          <h2>Last punch</h2>
          <p>
            <strong>{lastPunch.studentName || lastPunch.studentId}</strong> via{" "}
            {lastPunch.modality} at {formatTime(lastPunch.recognizedAt)} —{" "}
            <span className="badge ok">{lastPunch.status}</span>
          </p>
          <pre
            style={{
              margin: 0,
              overflow: "auto",
              fontSize: "0.85rem",
              background: "rgba(20,34,28,0.04)",
              padding: "0.75rem",
              borderRadius: 8,
            }}
          >
            {JSON.stringify(
              { simulatedPayload: payload, punch: lastPunch },
              null,
              2,
            )}
          </pre>
        </div>
      )}

      <div className="panel">
        <h2>Stub connector log</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Shows what the backend would send to LAN :8060 (stubbed).
        </p>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Device</th>
                <th>Action</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {logs.slice(0, 12).map((l) => (
                <tr key={l.id}>
                  <td>{formatTime(l.createdAt)}</td>
                  <td>{l.deviceId || "—"}</td>
                  <td>
                    <span className="badge">{l.action}</span>
                  </td>
                  <td>
                    <code style={{ fontSize: "0.8rem" }}>
                      {l.detail?.slice(0, 120)}
                    </code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.length === 0 && (
            <p className="empty">No connector actions yet.</p>
          )}
        </div>
      </div>
    </main>
  );
}
