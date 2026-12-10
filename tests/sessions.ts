import { makeSignature } from "better-auth/crypto";

export async function sessionCookie(token: string) {
  return `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, process.env.AUTH_SECRET!)}`)}`;
}
