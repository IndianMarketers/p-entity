export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "bad_request",
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Record") => new AppError(`${what} not found.`, 404, "not_found");
export const forbidden = (msg = "You do not have access to this resource.") => new AppError(msg, 403, "forbidden");
export const unauthorized = () => new AppError("Please sign in.", 401, "unauthorized");
export const conflict = (msg: string) => new AppError(msg, 409, "conflict");
export const badRequest = (msg: string, details?: unknown) => new AppError(msg, 400, "bad_request", details);
