export interface SessionIdentityTracker {
  prime: (userId: string | null) => void;
  update: (userId: string | null) => boolean;
}

export function createSessionIdentityTracker(onChange: (userId: string | null) => void): SessionIdentityTracker {
  let current: string | null | undefined;
  return {
    prime: (userId) => {
      if (current === undefined) current = userId;
    },
    update: (userId) => {
      if (current === userId) return false;
      current = userId;
      onChange(userId);
      return true;
    },
  };
}
