export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  requestId?: string;
  user?: AuthenticatedUser;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  user: AuthenticatedUser;
}
