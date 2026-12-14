export class AccessError extends Error {
  constructor(
    message: string,
    public status = 403,
    public code?: string,
    public validation?: Record<string, string[]>,
  ) {
    super(message);
  }
}
