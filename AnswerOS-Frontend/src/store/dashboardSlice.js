import { createSlice } from "@reduxjs/toolkit";
import { logout } from "./authSlice";

const STORAGE_KEY = "answeros_admin_dashboard_v1";

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.version === 2 ? parsed : null;
  } catch {
    return null;
  }
}

function persist(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, ...state }));
  } catch {
    // storage full or blocked: the in-memory copy still works
  }
}

const saved = loadSaved();

const initialState = {
  userKey: saved?.userKey || null, // who the cached data belongs to
  range: saved?.range || "all", // "7" | "14" | "30" | "all"
  daily: saved?.daily || null, // { "7": rows, "14": rows, "30": rows, all: rows }
  failing: saved?.failing || null, // { "7": docs, "14": docs, "30": docs, all: docs }
  reports: saved?.reports || [],
  fetchedAt: saved?.fetchedAt || null,
};

const dashboardSlice = createSlice({
  name: "dashboard",
  initialState,
  reducers: {
    setRange: (state, action) => {
      state.range = action.payload;
      persist(state);
    },
    setDashboardData: (state, action) => {
      const { userKey, daily, failing, reports } = action.payload;
      state.userKey = userKey;
      if (daily) state.daily = daily;
      if (failing) state.failing = failing;
      if (reports) state.reports = reports;
      state.fetchedAt = Date.now();
      persist(state);
    },
    upsertReport: (state, action) => {
      state.reports = state.reports.map((r) => (r._id === action.payload._id ? action.payload : r));
      persist(state);
    },
    clearDashboard: () => {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      return { userKey: null, range: "all", daily: null, failing: null, reports: [], fetchedAt: null };
    },
  },
  extraReducers: (builder) => {
    builder.addCase(logout, () => {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      return { userKey: null, range: "all", daily: null, failing: null, reports: [], fetchedAt: null };
    });
  },
});

export const { setRange, setDashboardData, upsertReport, clearDashboard } = dashboardSlice.actions;
export default dashboardSlice.reducer;
