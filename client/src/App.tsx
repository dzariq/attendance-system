import { NavLink, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Students from "./pages/Students";
import Attendance from "./pages/Attendance";
import Devices from "./pages/Devices";
import Sessions from "./pages/Sessions";
import Simulator from "./pages/Simulator";
import Schools from "./pages/Schools";
import Classes from "./pages/Classes";
import { useTenant } from "./tenant";

function ScopeBar() {
  const tenant = useTenant();
  const classes = tenant.classes.filter((c) => c.schoolId === tenant.schoolId);
  const devices = tenant.devices.filter(
    (d) =>
      (!tenant.schoolId || d.schoolId === tenant.schoolId) &&
      (!tenant.classId || d.classId === tenant.classId),
  );

  return (
    <div className="scope-bar">
      <div className="field">
        <label htmlFor="scope-school">School</label>
        <select
          id="scope-school"
          value={tenant.schoolId}
          onChange={(e) => tenant.setSchoolId(e.target.value)}
        >
          {tenant.schools.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="scope-class">Class</label>
        <select
          id="scope-class"
          value={tenant.classId}
          onChange={(e) => tenant.setClassId(e.target.value)}
        >
          <option value="">All classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="scope-device">Device</label>
        <select
          id="scope-device"
          value={tenant.deviceId}
          onChange={(e) => tenant.setDeviceId(e.target.value)}
        >
          <option value="">All devices</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <header className="topnav">
        <NavLink to="/" className="brand-mark">
          GateMark
        </NavLink>
        <nav className="nav-links">
          <NavLink
            to="/schools"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Schools
          </NavLink>
          <NavLink
            to="/classes"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Classes
          </NavLink>
          <NavLink
            to="/students"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Students
          </NavLink>
          <NavLink
            to="/attendance"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Attendance
          </NavLink>
          <NavLink
            to="/devices"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Devices
          </NavLink>
          <NavLink
            to="/sessions"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Sessions
          </NavLink>
          <NavLink
            to="/simulator"
            className={({ isActive }) => (isActive ? "active" : undefined)}
          >
            Simulator
          </NavLink>
        </nav>
      </header>
      <ScopeBar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/schools" element={<Schools />} />
        <Route path="/classes" element={<Classes />} />
        <Route path="/students" element={<Students />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/devices" element={<Devices />} />
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/simulator" element={<Simulator />} />
      </Routes>
    </div>
  );
}
