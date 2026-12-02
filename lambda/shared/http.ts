/** Minimal shape of the API Gateway (REST, proxy) events our handlers read. */
export interface ApiEvent {
  resource?: string;
  path?: string;
  headers?: Record<string, string | undefined> | null;
  pathParameters?: Record<string, string | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
}

export interface ApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
};

export const json = (statusCode: number, body: unknown): ApiResponse => ({
  statusCode,
  headers: HEADERS,
  body: JSON.stringify(body),
});

export const ok = (body: unknown) => json(200, body);

export const fail = (statusCode: number, error: string, extra: Record<string, unknown> = {}) =>
  json(statusCode, { error, ...extra });

/** Case-insensitive header lookup (API Gateway keeps whatever casing the client sent). */
export function getHeader(event: ApiEvent, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Parse a JSON body that may arrive as a string (API Gateway) or an object (direct invoke). */
export function parseBody<T>(body: unknown): T {
  return (typeof body === "string" ? JSON.parse(body) : body) as T;
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
