type VercelRequest = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[]>;
};

type VercelResponse = {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => VercelResponse;
  send: (body: unknown) => void;
  json: (body: unknown) => void;
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const env = (globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env;
  const backendUrl = (env?.VITE_API_URL || "").trim().replace(/\/+$/, "");
  if (!backendUrl) {
    res.status(500).json({ error: "VITE_API_URL is not configured" });
    return;
  }

  const queryPath = Array.isArray(req.query?.path)
    ? req.query.path[0]
    : req.query?.path;
  const path = typeof queryPath === "string" && queryPath
    ? `/${queryPath.replace(/^\/+/, "")}`
    : "/";
  const targetUrl = new URL(`${backendUrl}/api${path}`);
  for (const [name, value] of Object.entries(req.query || {})) {
    if (name === "path") continue;
    if (Array.isArray(value)) {
      for (const item of value) targetUrl.searchParams.append(name, item);
    } else {
      targetUrl.searchParams.set(name, value);
    }
  }

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (
      typeof value === "string" &&
      !["host", "connection", "content-length"].includes(name.toLowerCase())
    ) {
      headers.set(name, value);
    }
  }

  const method = req.method || "GET";
  const upstream = await fetch(targetUrl, {
    method,
    headers,
    body: ["GET", "HEAD"].includes(method) ? undefined : JSON.stringify(req.body),
  }).catch(() => null);

  if (!upstream) {
    res.status(502).json({ error: "Unable to reach the backend" });
    return;
  }

  const contentType = upstream.headers.get("content-type") || "application/octet-stream";
  res.setHeader("content-type", contentType);
  const setCookie = upstream.headers.get("set-cookie");
  if (setCookie) res.setHeader("set-cookie", setCookie);
  const responseBody = await upstream.arrayBuffer();
  if (contentType.includes("application/json") || contentType.includes("text/")) {
    res.status(upstream.status).send(Buffer.from(responseBody).toString("utf8"));
  } else {
    res.status(upstream.status).send(Buffer.from(responseBody));
  }
}
