import type { Request, Response, NextFunction } from "express";
import { getIdentity } from "../cursor/identity.js";

/** Require a verified Cursor viewer (simulated locally via identity.dev). */
export async function requireViewer(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const identity = await getIdentity(req);
  if (!identity.verified) {
    return res.status(401).json({
      error: "unauthorized",
      reason: "reason" in identity ? identity.reason : "unverified",
    });
  }
  (req as Request & { identity: typeof identity }).identity = identity;
  next();
}
