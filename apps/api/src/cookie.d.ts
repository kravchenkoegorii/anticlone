declare module 'cookie' {
  export interface SetCookie {
    name: string;
    value: string;
    httpOnly?: boolean;
    maxAge?: number;
    path?: string;
    sameSite?: 'lax' | 'none' | 'strict';
    secure?: boolean;
  }

  export function parseCookie(value: string): Record<string, string | undefined>;
  export function stringifySetCookie(cookie: SetCookie): string;
}
