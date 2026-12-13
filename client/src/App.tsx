import { NavLink, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Students from "./pages/Students";
import Attendance from "./pages/Attendance";
import Devices from "./pages/Devices";
import Sessions from "./pages/Sessions";
import Simulator from "./pages/Simulator";

export default function App() {
  return (
    <div className="app-shell">
      <header className="topnav">
        <NavLink to="/" className="brand-mark">
          GateMark
        </NavLink>
        <nav className="nav-links">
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
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/students" element={<Students />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/devices" element={<Devices />} />
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/simulator" element={<Simulator />} />
      </Routes>
    </div>
  );
}
