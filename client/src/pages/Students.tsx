import { FormEvent, useEffect, useState } from "react";
import { api, type Student } from "../api";

export default function Students() {
  const [students, setStudents] = useState<Student[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    id: "",
    name: "",
    classId: "FORM3-A",
    className: "Form 3A",
  });

  async function load() {
    const data = await api.listStudents();
    setStudents(data.students);
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createStudent({
        id: form.id || undefined,
        name: form.name,
        classId: form.classId || undefined,
        className: form.className || undefined,
      });
      setForm({ ...form, id: "", name: "" });
      setFlash("Student created.");
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  function pickJpegBase64(): Promise<string> {
    return new Promise((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/jpg,image/png";
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) {
          reject(new Error("No photo selected"));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read photo"));
        reader.readAsDataURL(file);
      };
      input.click();
    });
  }

  async function run(
    label: string,
    fn: () => Promise<unknown>,
    successMsg?: string,
  ) {
    setError(null);
    setFlash(null);
    try {
      const result = await fn();
      setFlash(
        successMsg ||
          (typeof result === "object" &&
          result &&
          "passcode" in result &&
          typeof (result as { passcode: string }).passcode === "string"
            ? `Passcode issued: ${(result as { passcode: string }).passcode} (show once)`
            : label),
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
          <h1>Students</h1>
          <p>
            CRUD roster and face / passcode enrollment status. Enrollment never
            writes attendance rows.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onCreate}>
        <h2>Add student</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="sid">Student ID</label>
            <input
              id="sid"
              placeholder="STU2024010"
              value={form.id}
              onChange={(e) => setForm({ ...form, id: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sname">Name</label>
            <input
              id="sname"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cid">Class ID</label>
            <input
              id="cid"
              value={form.classId}
              onChange={(e) => setForm({ ...form, classId: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cname">Class name</label>
            <input
              id="cname"
              value={form.className}
              onChange={(e) => setForm({ ...form, className: e.target.value })}
            />
          </div>
        </div>
        <button className="btn btn-primary" type="submit">
          Create
        </button>
      </form>

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Class</th>
              <th>Face</th>
              <th>Passcode</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.id}</td>
                <td>{s.name}</td>
                <td>{s.className || s.classId || "—"}</td>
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
                    {!s.enrollment.face ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          run("Face enrolled on device(s).", async () => {
                            const photoBase64 = await pickJpegBase64();
                            return api.enrollFace(s.id, true, photoBase64);
                          })
                        }
                      >
                        Enroll face
                      </button>
                    ) : (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          run("Face revoked.", () => api.revokeFace(s.id))
                        }
                      >
                        Revoke face
                      </button>
                    )}
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Passcode issued.", () => api.issuePasscode(s.id))
                      }
                    >
                      Issue passcode
                    </button>
                    {s.enrollment.passcode && (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          run("Passcode revoked.", () =>
                            api.revokePasscode(s.id),
                          )
                        }
                      >
                        Revoke passcode
                      </button>
                    )}
                    {s.status === "active" && (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          run("Student deactivated.", () =>
                            api.deactivateStudent(s.id),
                          )
                        }
                      >
                        Deactivate
                      </button>
                    )}
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={async () => {
                        const ok = window.confirm(
                          `Delete ${s.name} (${s.id}) from GateMark?\n\nThis removes the student from the list and their local punches. They will also be removed from connected VF105 devices when possible.`,
                        );
                        if (!ok) return;
                        setError(null);
                        setFlash(null);
                        try {
                          const result = await api.deleteStudent(s.id, {
                            fromDevice: true,
                          });
                          setFlash(result.message || "Student deleted.");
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
            ))}
          </tbody>
        </table>
        {students.length === 0 && (
          <p className="empty">No students yet.</p>
        )}
      </div>
    </main>
  );
}
