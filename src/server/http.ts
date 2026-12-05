export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}

export function httpError(status: number, message: string): AppError {
  return new AppError(status, message);
}
