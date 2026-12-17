import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { api, get, patch, post, type User } from "../lib/api";

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
export type ThemePref = "light" | "dark" | "system";

type ThemeValue = {
  pref: ThemePref;
  resolved: "light" | "dark";
  setPref: (pref: ThemePref) => void;
  applyAccountTheme: (pref: string | null | undefined) => void;
  cycle: () => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

function resolveTheme(pref: ThemePref): "light" | "dark" {
  if (pref === "dark") return "dark";
  if (pref === "light") return "light";
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function readStoredPref(): ThemePref {
  try {
    const v = localStorage.getItem("tb-theme");
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* ignore */
  }
  const attr = document.documentElement.getAttribute("data-theme-pref");
  return attr === "light" || attr === "dark" || attr === "system" ? attr : "system";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(() => readStoredPref());
  const [resolved, setResolved] = useState<"light" | "dark">(() => resolveTheme(readStoredPref()));

  const applyDom = useCallback((p: ThemePref) => {
    const r = resolveTheme(p);
    const el = document.documentElement;
    el.setAttribute("data-theme", r);
    el.setAttribute("data-theme-pref", p);
    el.style.colorScheme = r;
    setResolved(r);
  }, []);

  useEffect(() => {
    applyDom(pref);
  }, [pref, applyDom]);

  useEffect(() => {
    if (pref !== "system") return;
    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia("(prefers-color-scheme: dark)");
    } catch {
      return;
    }
    const handler = () => applyDom("system");
    mq.addEventListener?.("change", handler);
    return () => mq?.removeEventListener?.("change", handler);
  }, [pref, applyDom]);

  const persist = useCallback((p: ThemePref) => {
    try {
      localStorage.setItem("tb-theme", p);
    } catch {
      /* ignore */
    }
  }, []);

  const setPref = useCallback(
    (p: ThemePref) => {
      setPrefState(p);
      persist(p);
      applyDom(p);
      window.dispatchEvent(new CustomEvent("tb-theme-pref", { detail: p }));
    },
    [persist, applyDom]
  );

  const applyAccountTheme = useCallback(
    (raw: string | null | undefined) => {
      if (raw !== "light" && raw !== "dark" && raw !== "system") return;
      setPrefState(raw);
      persist(raw);
      applyDom(raw);
    },
    [persist, applyDom]
  );

  const cycle = useCallback(() => {
    const next: ThemePref = pref === "light" ? "dark" : pref === "dark" ? "system" : "light";
    setPref(next);
  }, [pref, setPref]);

  const value = useMemo(() => ({ pref, resolved, setPref, applyAccountTheme, cycle }), [pref, resolved, setPref, applyAccountTheme, cycle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme outside ThemeProvider");
  return ctx;
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
type ToastKind = "success" | "error" | "info";
type ToastItem = { id: number; message: string; kind: ToastKind };
type ToastValue = { toast: (message: string, kind?: ToastKind) => void };

const ToastContext = createContext<ToastValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(1);
  const remove = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (message: string, kind: ToastKind = "info") => {
      const id = idRef.current++;
      setItems((prev) => [...prev.slice(-3), { id, message, kind }]);
      window.setTimeout(() => remove(id), kind === "error" ? 6000 : 3800);
    },
    [remove]
  );
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[160] flex flex-col items-center gap-2 px-4 sm:bottom-32">
        <AnimatePresence>
          {items.map((it) => (
            <motion.div
              key={it.id}
              initial={{ opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className={`pointer-events-auto flex max-w-lg items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm shadow-lift backdrop-blur ${
                it.kind === "error" ? "border-danger/40 bg-danger/95 text-white" : it.kind === "success" ? "border-success/40 bg-surface/95 text-ink" : "border-line bg-surface/95 text-ink"
              }`}
              role="status"
            >
              {it.kind === "error" ? <AlertCircle size={18} className="mt-0.5 shrink-0" /> : it.kind === "success" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-success" /> : <Info size={18} className="mt-0.5 shrink-0 text-brand" />}
              <span className="leading-6">{it.message}</span>
              <button onClick={() => remove(it.id)} className="ms-1 rounded-full p-0.5 opacity-70 hover:opacity-100" aria-label="close">
                <X size={15} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast outside ToastProvider");
  return ctx;
}

// ---------------------------------------------------------------------------
// Public auth
// ---------------------------------------------------------------------------
type AuthValue = {
  user: User | null;
  loading: boolean;
  refresh: () => Promise<User | null>;
  setUser: (u: User | null) => void;
  login: (email: string, password: string) => Promise<User>;
  register: (payload: { email: string; password: string; name: string; locale: string }) => Promise<{ user: User; verification?: any }>;
  logout: () => Promise<void>;
  patchMe: (payload: Record<string, any>) => Promise<User>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const theme = useTheme();
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const setUser = useCallback((u: User | null) => {
    setUserState(u);
    if (u?.theme) themeRef.current.applyAccountTheme(u.theme);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const d = await get<{ user: User | null }>("/api/auth/me");
      setUser(d.user);
      return d.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [setUser]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const pref = (ev as CustomEvent).detail;
      if (!pref || !userRef.current) return;
      if (/^\/(ar|en)\/staff(\/|$)/.test(window.location.pathname)) return;
      patch("/api/me", { theme: pref }).catch(() => undefined);
    };
    window.addEventListener("tb-theme-pref", handler);
    return () => window.removeEventListener("tb-theme-pref", handler);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const d = await post<{ user: User }>("/api/auth/login", { email, password });
      setUser(d.user);
      return d.user;
    },
    [setUser]
  );

  const register = useCallback(
    async (payload: { email: string; password: string; name: string; locale: string }) => {
      const d = await post<{ user: User; verification?: any }>("/api/auth/register", payload);
      setUser(d.user);
      return d;
    },
    [setUser]
  );

  const logout = useCallback(async () => {
    try {
      await post("/api/auth/logout", {});
    } catch {
      /* ignore */
    }
    setUser(null);
  }, [setUser]);

  const patchMe = useCallback(
    async (payload: Record<string, any>) => {
      const d = await patch<{ user: User }>("/api/me", payload);
      setUser(d.user);
      return d.user;
    },
    [setUser]
  );

  const value = useMemo<AuthValue>(() => ({ user, loading, refresh, setUser, login, register, logout, patchMe }), [user, loading, refresh, setUser, login, register, logout, patchMe]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

// ---------------------------------------------------------------------------
// Staff auth (separate cookie/session)
// ---------------------------------------------------------------------------
type StaffAuthValue = {
  staff: User | null;
  staffLoading: boolean;
  refreshStaff: () => Promise<User | null>;
  staffLogin: (email: string, password: string) => Promise<User>;
  staffLogout: () => Promise<void>;
  patchStaff: (payload: Record<string, any>) => Promise<User>;
  setStaff: (u: User | null) => void;
};

const StaffAuthContext = createContext<StaffAuthValue | null>(null);

export function StaffAuthProvider({ children }: { children: React.ReactNode }) {
  const [staff, setStaffState] = useState<User | null>(null);
  const [staffLoading, setStaffLoading] = useState(true);
  const theme = useTheme();
  const staffRef = useRef<User | null>(null);
  staffRef.current = staff;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const setStaff = useCallback((u: User | null) => {
    setStaffState(u);
    if (u?.theme) themeRef.current.applyAccountTheme(u.theme);
  }, []);

  const refreshStaff = useCallback(async () => {
    try {
      const d = await get<{ user: User | null }>("/api/staff/auth/me");
      setStaff(d.user);
      return d.user;
    } catch {
      setStaff(null);
      return null;
    } finally {
      setStaffLoading(false);
    }
  }, [setStaff]);

  useEffect(() => {
    refreshStaff();
  }, [refreshStaff]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const pref = (ev as CustomEvent).detail;
      if (!pref || !staffRef.current) return;
      if (!/^\/(ar|en)\/staff(\/|$)/.test(window.location.pathname)) return;
      patch("/api/staff/me", { theme: pref }).catch(() => undefined);
    };
    window.addEventListener("tb-theme-pref", handler);
    return () => window.removeEventListener("tb-theme-pref", handler);
  }, []);

  const staffLogin = useCallback(
    async (email: string, password: string) => {
      const d = await post<{ user: User }>("/api/staff/auth/login", { email, password });
      setStaff(d.user);
      return d.user;
    },
    [setStaff]
  );

  const staffLogout = useCallback(async () => {
    try {
      await post("/api/staff/auth/logout", {});
    } catch {
      /* ignore */
    }
    setStaffState(null);
  }, []);

  const patchStaff = useCallback(
    async (payload: Record<string, any>) => {
      const d = await patch<{ user: User }>("/api/staff/me", payload);
      setStaff(d.user);
      return d.user;
    },
    [setStaff]
  );

  const value = useMemo<StaffAuthValue>(() => ({ staff, staffLoading, refreshStaff, staffLogin, staffLogout, patchStaff, setStaff }), [staff, staffLoading, refreshStaff, staffLogin, staffLogout, patchStaff, setStaff]);
  return <StaffAuthContext.Provider value={value}>{children}</StaffAuthContext.Provider>;
}

export function useStaffAuth(): StaffAuthValue {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) throw new Error("useStaffAuth outside StaffAuthProvider");
  return ctx;
}
