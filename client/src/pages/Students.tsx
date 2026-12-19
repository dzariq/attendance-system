import { useEffect, useState } from "react";
import { api, type Student } from "../api";
import { scopeQuery, useTenant } from "../tenant";

export default function Students() {
  const tenant = useTenant();
  const [students, setStudents] = useState<Student[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api.listStudents(scopeQuery(tenant));
    setStudents(data.students);
  }

  useEffect(() => {
    if (!tenant.ready) return;
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.ready, tenant.schoolId, tenant.classId, tenant.deviceId]);

  async function pullUsers() {
    setError(null);
    setFlash(null);
    setBusy(true);
    try {
      const { devices } = await api.listDevices({
        schoolId: tenant.schoolId || undefined,
        classId: tenant.classId || undefined,
      });
      const targets = devices.filter(
        (d) =>
          d.status !== "disabled" &&
          d.lanHost !== "127.0.0.1" &&
          (!tenant.deviceId || d.id === tenant.deviceId),
      );
      if (targets.length === 0) {
        throw new Error("No VF105 device in this school/class. Add one on Devices first.");
      }
      const notes: string[] = [];
      for (const d of targets) {
        const result = (await api.pullUsers(d.id)) as { message?: string };
        notes.push(result.message || `Pulled users from ${d.name}`);
      }
      setFlash(notes.join(" · "));
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  async function deleteStudent(s: Student) {
    const ok = window.confirm(
      `Delete ${s.name} (${s.id})?\n\nThis removes the person from GateMark and from the VF105. Create or enroll people on the device, then Pull users.`,
    );
    if (!ok) return;
    setError(null);
    setFlash(null);
    setBusy(true);
    try {
      const result = await api.deleteStudent(s.id);
      setFlash(result.message || "Student deleted.");
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const schoolName =
    tenant.schools.find((s) => s.id === tenant.schoolId)?.name || "this school";
  const className =
    tenant.classes.find((c) => c.id === tenant.classId)?.name || "all classes";

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Students</h1>
          <p>
            People are created on the VF105. Showing {schoolName} · {className}.
            Pull users into this list, or Delete to remove them from GateMark and
            the device.
          </p>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          disabled={busy}
          onClick={() => void pullUsers()}
        >
          Pull users
        </button>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Class</th>
              <th>Device</th>
              <th>Face</th>
              <th>Passcode</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.userId || s.id}</td>
                <td>{s.name}</td>
                <td>{s.className || s.classId || "—"}</td>
                <td>{s.deviceId || "—"}</td>
                <td>
                  <span
                    className={`badge ${s.enrollment.face ? "ok" : "muted"}`}
                  >
                    {s.enrollment.face ? "enrolled" : "none"}
                  </span>
                </td>
                <td>
                  <span
                    className={`badge ${s.enrollment.passcode ? "ok" : "muted"}`}
                  >
                    {s.enrollment.passcode ? "enrolled" : "none"}
                  </span>
                </td>
                <td>
                  <span
                    className={`badge ${s.status === "active" ? "ok" : "muted"}`}
                  >
                    {s.status}
                  </span>
                </td>
                <td>
                  <div className="row-actions">
                    <button
                      className="btn btn-danger"
                      type="button"
                      disabled={busy}
                      onClick={() => void deleteStudent(s)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {students.length === 0 && (
          <p className="empty">
            No students in this school/class. Create people on the VF105, then
            Pull users.
          </p>
        )}
      </div>
    </main>
  );
}
