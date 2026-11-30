import express from "express";

import {
  sendDailyBusinessReport,
  sendWeeklyBusinessReport,
} from "./jobs/businessReportSms.js";

const router = express.Router();

const isAuthorizedCronRequest = (req: express.Request) => {
  if (req.headers["x-vercel-cron"] === "1") return true;

  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = req.headers.authorization;
  return header === `Bearer ${secret}`;
};

const handleCronRequest = async (
  req: express.Request,
  res: express.Response,
  run: () => Promise<{ sent: boolean; reason?: string }>,
) => {
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const result = await run();
    return res.status(result.sent ? 200 : 502).json(result);
  } catch (error) {
    const err = error as Error;
    console.error("Cron business report failed", { message: err?.message });
    return res.status(500).json({ error: "Business report job failed." });
  }
};

router.get("/daily-report", (req, res) =>
  handleCronRequest(req, res, () => sendDailyBusinessReport()),
);

router.get("/weekly-report", (req, res) =>
  handleCronRequest(req, res, () => sendWeeklyBusinessReport()),
);

export default router;
