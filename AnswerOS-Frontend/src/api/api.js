import axios from "axios";
import store from "../store/store";
import { logout } from "../store/authSlice";

// Automatically use Vercel/Production URL or fallback to localhost for development
export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://answer-os-dusky.vercel.app";

const API = axios.create({
  baseURL: API_BASE_URL,
});

// Attach JWT token dynamically from localStorage
API.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Any 401 means the session is dead -> clear auth once and send the user to login
let handling401 = false;
const AUTH_WHITELIST = ["/auth/login", "/auth/signup"];

API.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const url = error.config?.url || "";
    const isAuthCall = AUTH_WHITELIST.some((path) => url.includes(path));

    if (status === 401 && !isAuthCall && !handling401) {
      handling401 = true;
      store.dispatch(logout());
      if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
        try {
          sessionStorage.setItem(
            "answeros_auth_toast",
            "Your session expired. Please sign in again."
          );
        } catch {
          // ignore storage failures
        }
        window.location.assign("/login?session=expired");
      }
      // allow later 401s (e.g. after a fresh login) to be handled again
      setTimeout(() => {
        handling401 = false;
      }, 1500);
    }

    return Promise.reject(error);
  }
);

export const authAPI = {
  login: (credentials) => API.post("/auth/login", credentials),
  signup: (userData) => API.post("/auth/signup", userData),
  getMe: () => API.get("/auth/me"),
  getUserDetails: () => API.get("/auth/userdetails"),
};

export const chatAPI = {
  sendMessage: (payload) => API.post("/chat", payload),
};

export const conversationAPI = {
  startConversation: () => API.post("/conversations/start"),
  getConversations: () => API.get("/conversations"),
  getMessages: (convoId) => API.get(`/conversations/${convoId}/messages`),
  endConversation: (convoId, data) => API.post(`/conversations/${convoId}/end`, data),
  submitFeedback: (payload) => API.post("/conversations/feedback", payload),
  submitHallucinationReport: (payload) => API.post("/conversations/hallucination-reports", payload),
  getHallucinationReports: (status, range) =>
    API.get("/conversations/hallucination-reports", {
      params: { ...(status ? { status } : {}), ...(range ? { range } : {}) },
    }),
  updateHallucinationReport: (id, payload) => API.patch(`/conversations/hallucination-reports/${id}`, payload),
  // No range -> one response with every window: { ranges: { "7", "14", "30", "all" } }
  getDailyAnalytics: (range) =>
    API.get("/conversations/analytics/daily", { params: range ? { range } : {} }),
  getFailingDocuments: (range) =>
    API.get("/conversations/analytics/failing-documents", { params: range ? { range } : {} }),
};

export const documentAPI = {
  uploadDocument: (formData) =>
    API.post("/documents/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
};

export default API;