import { FormEvent, useEffect, useMemo, useState } from "react";
import { api, type ClassRow, type Device, type School } from "../api";
import { useTenant } from "../tenant";

export default function Classes() {
  const tenant = useTenant();
  const [schools, setSchools] = useState<School[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    schoolId: "",
    name: "",
    code: "",
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<Record<string, string>>({});

  async function load() {
    const [s, c, d] = await Promise.all([
      api.listSchools(),
      api.listClasses(
        tenant.schoolId ? { schoolId: tenant.schoolId } : undefined,
      ),
      api.listDevices(),
    ]);
    setSchools(s.schools);
    setClasses(c.classes);
    setDevices(d.devices);
    setForm((f) => ({
      ...f,
      schoolId: f.schoolId || tenant.schoolId || s.schools[0]?.id || "",
    }));
    const nextAssign: Record<string, string> = {};
    for (const row of c.classes) {
      nextAssign[row.id] = row.deviceId || "";
    }
    setAssigning(nextAssign);
    await tenant.refresh();
  }

  useEffect(() => {
    if (!tenant.ready) return;
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.ready, tenant.schoolId]);

  const schoolName = useMemo(
    () => schools.find((s) => s.id === tenant.schoolId)?.name || "this school",
    [schools, tenant.schoolId],
  );

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (editingId) {
        const updated = await api.updateClass(editingId, {
          schoolId: form.schoolId,
          name: form.name.trim(),
          code: form.code.trim(),
        });
        setFlash(`Updated class ${updated.name}.`);
        setEditingId(null);
      } else {
        const created = await api.createClass({
          schoolId: form.schoolId,
          name: form.name.trim(),
          code: form.code.trim() || undefined,
        });
        setFlash(`Added class ${created.name}.`);
      }
      setForm({ ...form, name: "", code: "" });
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  function startEdit(row: ClassRow) {
    setEditingId(row.id);
    setForm({
      schoolId: row.schoolId,
      name: row.name,
      code: row.code || "",
    });
  }

  async function assign(row: ClassRow) {
    setError(null);
    try {
      const deviceId = assigning[row.id] || null;
      const updated = await api.assignClassDevice(row.id, deviceId);
      setFlash(
        deviceId
          ? `${updated.name} now owns ${updated.deviceName || deviceId}.`
          : `${updated.name} has no device.`,
      );
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Classes</h1>
          <p>
            Create and edit classes under a school. Each class owns one VF
            device. Start and end a GateMark-local session for that class
            device. Showing classes for {schoolName}.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onSave}>
        <h2>{editingId ? "Edit class" : "Add class"}</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="class-school">School</label>
            <select
              id="class-school"
              required
              value={form.schoolId}
              onChange={(e) => setForm({ ...form, schoolId: e.target.value })}
            >
              {schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="class-name">Class name</label>
            <input
              id="class-name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="class-code">Code</label>
            <input
              id="class-code"
              placeholder="FORM3-A"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </div>
        </div>
        <div className="row-actions">
          <button className="btn btn-primary" type="submit">
            {editingId ? "Save class" : "Add class"}
          </button>
          {editingId && (
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm({ ...form, name: "", code: "" });
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>Class</th>
              <th>School</th>
              <th>Device</th>
              <th>Session</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {classes.map((row) => {
              const school = schools.find((s) => s.id === row.schoolId);
              const sessionOpen = row.sessionStatus === "open";
              return (
                <tr key={row.id}>
                  <td>
                    {row.name}
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {row.code || row.id}
                    </div>
                  </td>
                  <td>{school?.name || row.schoolId}</td>
                  <td>
                    <select
                      aria-label={`Device for ${row.name}`}
                      value={assigning[row.id] ?? ""}
                      onChange={(e) =>
                        setAssigning({ ...assigning, [row.id]: e.target.value })
                      }
                    >
                      <option value="">No device</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.lanHost})
                          {d.classId && d.classId !== row.id
                            ? " · assigned"
                            : ""}
                        </option>
                      ))}
                    </select>
                    {devices.length === 0 && (
                      <div className="muted" style={{ fontSize: "0.8rem" }}>
                        Register a VF device first.
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${sessionOpen ? "ok" : "muted"}`}>
                      {sessionOpen ? "open" : "none"}
                    </span>
                    <div className="row-actions" style={{ marginTop: "0.4rem" }}>
                      <button
                        className="btn btn-primary"
                        type="button"
                        disabled={sessionOpen || !row.deviceId}
                        onClick={async () => {
                          setError(null);
                          try {
                            await api.startClassSession(row.id);
                            setFlash(`Started session for ${row.name}.`);
                            await load();
                          } catch (err) {
                            setError(String((err as Error).message));
                          }
                        }}
                      >
                        Start session
                      </button>
                      <button
                        className="btn btn-secondary"
                        type="button"
                        disabled={!sessionOpen}
                        onClick={async () => {
                          setError(null);
                          try {
                            await api.endClassSession(row.id);
                            setFlash(`Ended session for ${row.name}.`);
                            await load();
                          } catch (err) {
                            setError(String((err as Error).message));
                          }
                        }}
                      >
                        End session
                      </button>
                    </div>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => startEdit(row)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-primary"
                        type="button"
                        onClick={() => void assign(row)}
                      >
                        Assign device
                      </button>
                      <button
                        className="btn btn-danger"
                        type="button"
                        onClick={async () => {
                          const ok = window.confirm(
                            `Delete ${row.name}? Unassign its device first.`,
                          );
                          if (!ok) return;
                          setError(null);
                          try {
                            await api.deleteClass(row.id);
                            setFlash(`Deleted class ${row.name}.`);
                            await load();
                          } catch (err) {
                            setError(String((err as Error).message));
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {classes.length === 0 && (
          <p className="empty">No classes for this school yet. Add one above.</p>
        )}
      </div>
    </main>
  );
}
