import { randomBytes, createHash, scryptSync, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { one, pool, transaction } from "./db.mjs";

const secret = Buffer.from(process.env.JWT_SECRET ?? "");
if (secret.length < 32) throw new Error("Set JWT_SECRET to at least 32 bytes.");
const secure = process.env.COOKIE_SECURE === "true";
const digest = token => createHash("sha256").update(token).digest("hex");
const credentials = z.object({ email: z.email().max(254), password: z.string().min(10).max(128) });

export function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
}
const timingHash = hashPassword("unused synthetic timing password");
function verifyPassword(password, stored) {
  return timingSafeEqual(Buffer.from(hashPassword(password, stored.split(":")[0])), Buffer.from(stored));
}

async function issue(res, account, refresh) {
  const access = await new SignJWT({ sid: account.session_id })
    .setProtectedHeader({ alg: "HS256" }).setIssuer("enterprisex").setAudience("enterprisex-web")
    .setSubject(account.id).setIssuedAt().setExpirationTime("15m").sign(secret);
  res.cookie("erp_access", access, { httpOnly: true, secure, sameSite: "strict", maxAge: 900000 });
  res.cookie("erp_refresh", refresh, { httpOnly: true, secure, sameSite: "strict", maxAge: 604800000, path: "/api/v1/auth" });
  res.json({ id: account.id, email: account.email, role: account.role });
}
export function authRoutes(app, route, fail) {
  app.post("/api/v1/auth/login", route(async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const account = await one(pool, "SELECT m.* FROM members m WHERE m.email=$1", [email.toLowerCase()]);
    const valid = verifyPassword(password, account?.password_hash ?? timingHash);
    if (!account || !valid) fail(401, "Invalid credentials.");
    const refresh = randomBytes(32).toString("hex");
    const session = await one(pool, "INSERT INTO sessions(account_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '7 days') RETURNING id", [account.id,digest(refresh)]);
    await issue(res, { ...account, session_id: session.id }, refresh);
  }));
  app.post("/api/v1/auth/refresh", route(async (req, res) => {
    const refresh = randomBytes(32).toString("hex");
    const account = await transaction(db => one(db, "UPDATE sessions s SET token_hash=$1 FROM members a WHERE a.id=s.account_id AND s.token_hash=$2 AND s.expires_at>now() RETURNING a.id,a.email,a.role,a.org_id,a.branch_id,a.department,a.warehouse_id,a.approval_limit,s.id AS session_id", [digest(refresh),digest(req.cookies.erp_refresh ?? "")]));
    if (!account) fail(401, "Session expired.");
    await issue(res, account, refresh);
  }));
  app.post("/api/v1/auth/logout", route(async (req, res) => {
    await pool.query("DELETE FROM sessions WHERE token_hash=$1", [digest(req.cookies.erp_refresh ?? "")]);
    res.clearCookie("erp_access", { httpOnly:true,secure,sameSite:"strict" });
    res.clearCookie("erp_refresh", { httpOnly:true,secure,sameSite:"strict",path:"/api/v1/auth" });
    res.sendStatus(204);
  }));
}

export async function currentAccount(req) {
  let payload;
  try {
    ({ payload } = await jwtVerify(req.cookies.erp_access ?? "", secret, { algorithms: ["HS256"], issuer: "enterprisex", audience: "enterprisex-web" }));
  } catch {
    return null;
  }
  return one(pool, "SELECT a.id,a.email,a.role,a.org_id,a.branch_id,a.department,a.warehouse_id,a.approval_limit FROM members a JOIN sessions s ON s.account_id=a.id WHERE a.id=$1 AND s.id=$2 AND s.expires_at>now()", [payload.sub,payload.sid]);
}
