const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
export const API_URL =
  (import.meta.env.PROD && typeof window !== "undefined"
    ? window.location.origin
    : configuredApiUrl || "http://localhost:8000");
