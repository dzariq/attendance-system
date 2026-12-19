import { useEffect, useState } from "react";
import { api, formatTime, type Device, type Punch, type Student } from "../api";
import { scopeQuery, useTenant } from "../tenant";

export default function Attendance() {
  const tenant = useTenant();
  const [punches, setPunches] = useState<Punch[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [filters, setFilters] = useState({
    studentId: "",
    deviceId: "",
    modality: "",
    status: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  function scopedFilters() {
    return {
      ...filters,
      ...scopeQuery(tenant),
      deviceId: filters.deviceId || tenant.deviceId || undefined,
    };
  }

  async function load() {
    const scope = scopeQuery(tenant);
    const [p, s, d] = await Promise.all([
      api.listPunches({ ...filters, ...scope, deviceId: filters.deviceId || tenant.deviceId }),
      api.listStudents(scope),
      api.listDevices({
        schoolId: tenant.schoolId || undefined,
        classId: tenant.classId || undefined,
      }),
    ]);
    setPunches(p.punches);
    setStudents(s.students);
    setDevices(d.devices);
  }

  useEffect(() => {
    if (!tenant.ready) return;
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.ready, tenant.schoolId, tenant.classId, tenant.deviceId]);

  async function applyFilters() {
    setError(null);
    try {
      const p = await api.listPunches(scopedFilters());
      setPunches(p.punches);
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  async function voidPunch(id: string) {
    setError(null);
    try {
      await api.voidPunch(id);
      setFlash(`Voided ${id}`);
      await applyFilters();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Attendance</h1>
          <p>
            Punches for the selected school, class, and device. Filter further by
            student, modality, or status.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <div className="toolbar">
        <div className="field">
          <label htmlFor="f-student">Student</label>
          <select
            id="f-student"
            value={filters.studentId}
            onChange={(e) =>
              setFilters({ ...filters, studentId: e.target.value })
            }
          >
            <option value="">All</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-device">Device</label>
          <select
            id="f-device"
            value={filters.deviceId}
            onChange={(e) =>
              setFilters({ ...filters, deviceId: e.target.value })
            }
          >
            <option value="">All</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-mod">Modality</label>
          <select
            id="f-mod"
            value={filters.modality}
            onChange={(e) =>
              setFilters({ ...filters, modality: e.target.value })
            }
          >
            <option value="">All</option>
            <option value="face">face</option>
            <option value="passcode">passcode</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-status">Status</label>
          <select
            id="f-status"
            value={filters.status}
            onChange={(e) =>
              setFilters({ ...filters, status: e.target.value })
            }
          >
            <option value="">Active (hide voided)</option>
            <option value="accepted">accepted</option>
            <option value="accepted_late">accepted_late</option>
            <option value="rejected">rejected</option>
            <option value="voided">voided</option>
          </select>
        </div>
        <div className="field" style={{ justifyContent: "end" }}>
          <label>&nbsp;</label>
          <button className="btn btn-primary" type="button" onClick={applyFilters}>
            Apply filters
          </button>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>When (MYT)</th>
              <th>Student</th>
              <th>Device</th>
              <th>Modality</th>
              <th>Status</th>
              <th>Session</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {punches.map((p) => (
              <tr key={p.punchId}>
                <td>{formatTime(p.recognizedAt)}</td>
                <td>
                  {p.studentName || p.studentId}
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {p.studentId}
                  </div>
                </td>
                <td>{p.deviceName || p.deviceId}</td>
                <td>
                  <span className="badge">{p.modality}</span>
                </td>
                <td>
                  <span
                    className={`badge ${
                      p.status === "accepted"
                        ? "ok"
                        : p.status === "voided" || p.status === "rejected"
                          ? "bad"
                          : "warn"
                    }`}
                  >
                    {p.status}
                  </span>
                </td>
                <td>{p.sessionId || "—"}</td>
                <td>
                  {p.status !== "voided" && (
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={() => voidPunch(p.punchId)}
                    >
                      Void
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {punches.length === 0 && (
          <p className="empty">
            No punches yet — use the Simulator to post a recognition event.
          </p>
        )}
      </div>
    </main>
  );
}
