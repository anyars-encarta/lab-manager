export const API_URL =
  import.meta.env.PROD && typeof window !== "undefined"
    ? window.location.origin
    : import.meta.env.VITE_API_URL?.trim() || "http://localhost:8000";
