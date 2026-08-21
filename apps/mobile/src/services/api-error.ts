export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown,
    public sessionGeneration?: number) {
    super(message);
    this.name = 'ApiError';
  }
}
