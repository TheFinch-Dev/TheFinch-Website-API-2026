import nodemailer from "nodemailer";
export function mailTransport() {
  if (!process.env.SMTP_URL || !process.env.EMAIL_FROM)
    throw new Error("SMTP_URL and EMAIL_FROM are required");
  return nodemailer.createTransport(process.env.SMTP_URL);
}
export function appUrl() {
  if (!process.env.AUTH_URL) throw new Error("AUTH_URL is required");
  const url = new URL(process.env.AUTH_URL);
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    throw new Error("HTTPS required outside localhost");
  return url.origin;
}
