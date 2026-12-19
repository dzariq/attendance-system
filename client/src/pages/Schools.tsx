import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ClassRow, type School } from "../api";
import { useTenant } from "../tenant";

export default function Schools() {
  const tenant = useTenant();
  const [schools, setSchools] = useState<School[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [schoolName, setSchoolName] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [s, c] = await Promise.all([api.listSchools(), api.listClasses()]);
    setSchools(s.schools);
    setClasses(c.classes);
    await tenant.refresh();
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onCreateSchool(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createSchool({ name: schoolName.trim() });
      setSchoolName("");
      setFlash(`Added school ${created.name}.`);
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Schools</h1>
          <p>
            Each school is a tenant. Create classes and assign a VF device on{" "}
            <Link to="/classes">Classes</Link>.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onCreateSchool}>
        <h2>Add school</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="school-name">School name</label>
            <input
              id="school-name"
              required
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
            />
          </div>
        </div>
        <button className="btn btn-primary" type="submit">
          Add school
        </button>
      </form>

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>School</th>
              <th>Classes</th>
            </tr>
          </thead>
          <tbody>
            {schools.map((s) => {
              const rows = classes.filter((c) => c.schoolId === s.id);
              return (
                <tr key={s.id}>
                  <td>
                    {s.name}
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {s.id}
                    </div>
                  </td>
                  <td>
                    {rows.length === 0
                      ? "—"
                      : rows
                          .map((c) =>
                            c.code ? `${c.name} (${c.code})` : c.name,
                          )
                          .join(", ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {schools.length === 0 && (
          <p className="empty">No schools yet. Add one to start a tenant.</p>
        )}
      </div>
    </main>
  );
}
