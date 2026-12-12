import express from "express";
import { timingSafeEqual } from "node:crypto";

import {
  sendDailyBusinessReport,
  sendWeeklyBusinessReport,
} from "./jobs/businessReportSms.js";

const router = express.Router();

const isAuthorizedCronRequest = (req: express.Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
};

const handleCronRequest = async (
  req: express.Request,
  res: express.Response,
  run: () => Promise<{ sent: boolean; skipped?: boolean; reason?: string }>,
) => {
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const result = await run();
    const statusCode = result.sent || result.skipped ? 200 : 502;
    return res.status(statusCode).json({
      sent: result.sent,
      status: result.sent ? "sent" : result.skipped ? "skipped" : "failed",
      reason: result.reason,
    });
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
