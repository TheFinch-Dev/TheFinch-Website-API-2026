import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().email().max(191);
export const passwordMinLength = 8;
export const passwordMaxLength = 128;
export const passwordRules =
  "Use 8–128 characters with an uppercase letter, a lowercase letter, a number and a symbol.";
export const passwordReuseMessage =
  "Choose a password different from your last 5 passwords.";
export const passwordSchema = z
  .string()
  .min(passwordMinLength, passwordRules)
  .max(passwordMaxLength, passwordRules)
  .refine(
    (value) =>
      /\p{Lu}/u.test(value) &&
      /\p{Ll}/u.test(value) &&
      /\p{N}/u.test(value) &&
      /[^\p{L}\p{N}\s]/u.test(value),
    passwordRules,
  );
export const signInInput = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password.").max(passwordMaxLength),
});
export const resetRequestInput = z.object({ email: emailSchema });
export const passwordInput = z.object({ password: passwordSchema });
