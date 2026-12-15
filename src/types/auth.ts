export type AuthenticatedUser = {
  id: number;
  username: string;
  email: string;
  createdAt: string;
};

export type AuthSessionPayload = {
  userId: number;
  expiresAt: number;
};
