/** Remote push is a native-build feature; Expo Go must never initialize its APIs. */
export function supportsRemoteChatNotifications(
  platform: string,
  runningInExpoGo: boolean,
): boolean {
  return (platform === "android" || platform === "ios") && !runningInExpoGo;
}

export function shouldPresentChatNotification(
  notificationChatId: string | null,
  focusedChatId: string | null,
  appState: string,
): boolean {
  return (
    !notificationChatId ||
    appState !== "active" ||
    notificationChatId !== focusedChatId
  );
}

/** Retry transient failures while active; signals during registration request another pass. */
export function createPushRegistrationController(
  register: () => Promise<unknown>,
  onError: (error: unknown) => void,
) {
  let stopped = false;
  let enabled = false;
  let running = false;
  let requested = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearRetry = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const run = async () => {
    if (stopped || !enabled || running) return;
    running = true;
    requested = false;
    clearRetry();
    try {
      await register();
      attempts = 0;
    } catch (error) {
      if (!stopped) {
        onError(error);
        // A failure is retried with backoff, even if a signal arrived during the request.
        requested = false;
        if (enabled) {
          timer = setTimeout(
            () => {
              timer = undefined;
              void run();
            },
            Math.min(60_000, 2_000 * 2 ** attempts++),
          );
        }
      }
    } finally {
      running = false;
      if (requested && enabled && !stopped) void run();
    }
  };
  return {
    request() {
      requested = true;
      void run();
    },
    setEnabled(value: boolean) {
      const wasEnabled = enabled;
      enabled = value;
      if (!value) clearRetry();
      else if (!wasEnabled) {
        requested = true;
        void run();
      }
    },
    stop() {
      stopped = true;
      clearRetry();
    },
  };
}

/** Expo token acquisition has no built-in timeout; a stuck request must not block retries. */
export async function withPushTokenTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Push token registration timed out")),
          15_000,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
