import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, type ClassRow, type Device, type School } from "./api";

const STORAGE_KEY = "gatemark.scope";

export type Scope = {
  schoolId: string;
  classId: string;
  deviceId: string;
};

type TenantState = Scope & {
  schools: School[];
  classes: ClassRow[];
  devices: Device[];
  ready: boolean;
  setSchoolId: (id: string) => void;
  setClassId: (id: string) => void;
  setDeviceId: (id: string) => void;
  refresh: () => Promise<void>;
};

const TenantContext = createContext<TenantState | null>(null);

function readStored(): Scope {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { schoolId: "", classId: "", deviceId: "" };
    const parsed = JSON.parse(raw) as Partial<Scope>;
    return {
      schoolId: parsed.schoolId || "",
      classId: parsed.classId || "",
      deviceId: parsed.deviceId || "",
    };
  } catch {
    return { schoolId: "", classId: "", deviceId: "" };
  }
}

export function TenantProvider({ children }: { children: ReactNode }) {
  const stored = readStored();
  const [schoolId, setSchoolIdState] = useState(stored.schoolId);
  const [classId, setClassIdState] = useState(stored.classId);
  const [deviceId, setDeviceIdState] = useState(stored.deviceId);
  const [schools, setSchools] = useState<School[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [ready, setReady] = useState(false);

  const persist = useCallback((next: Scope) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }, []);

  const refresh = useCallback(async () => {
    const [s, c, d] = await Promise.all([
      api.listSchools(),
      api.listClasses(),
      api.listDevices(),
    ]);
    setSchools(s.schools);
    setClasses(c.classes);
    setDevices(d.devices);

    setSchoolIdState((prev) => {
      const school =
        s.schools.find((row) => row.id === prev) ||
        s.schools.find((row) => row.id === "sch_collinz") ||
        s.schools[0];
      return school?.id || "";
    });
  }, []);

  useEffect(() => {
    refresh()
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, [refresh]);

  useEffect(() => {
    if (!schoolId) return;
    const schoolClasses = classes.filter((row) => row.schoolId === schoolId);
    if (classId && schoolClasses.some((row) => row.id === classId)) return;
    const next =
      schoolClasses.find((row) => row.id === "cls_form3a") || schoolClasses[0];
    setClassIdState(next?.id || "");
  }, [schoolId, classId, classes]);

  useEffect(() => {
    if (!deviceId) return;
    const stillThere = devices.some(
      (row) =>
        row.id === deviceId &&
        (!schoolId || row.schoolId === schoolId) &&
        (!classId || row.classId === classId),
    );
    if (!stillThere) setDeviceIdState("");
  }, [deviceId, devices, schoolId, classId]);

  useEffect(() => {
    persist({ schoolId, classId, deviceId });
  }, [schoolId, classId, deviceId, persist]);

  const value = useMemo<TenantState>(
    () => ({
      schoolId,
      classId,
      deviceId,
      schools,
      classes,
      devices,
      ready,
      setSchoolId: (id: string) => {
        setSchoolIdState(id);
        setClassIdState("");
        setDeviceIdState("");
      },
      setClassId: (id: string) => {
        setClassIdState(id);
        setDeviceIdState("");
      },
      setDeviceId: (id: string) => setDeviceIdState(id),
      refresh,
    }),
    [schoolId, classId, deviceId, schools, classes, devices, ready, refresh],
  );

  return (
    <TenantContext.Provider value={value}>{children}</TenantContext.Provider>
  );
}

export function useTenant() {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error("useTenant must be used inside TenantProvider");
  return ctx;
}

export function scopeQuery(scope: Scope) {
  const qs: Record<string, string> = {};
  if (scope.schoolId) qs.schoolId = scope.schoolId;
  if (scope.classId) qs.classId = scope.classId;
  if (scope.deviceId) qs.deviceId = scope.deviceId;
  return qs;
}
