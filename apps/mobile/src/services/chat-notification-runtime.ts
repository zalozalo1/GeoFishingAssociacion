/** Remote push is a native-build feature; Expo Go must never initialize its APIs. */
export function supportsRemoteChatNotifications(
  platform: string,
  runningInExpoGo: boolean,
): boolean {
  return (platform === "android" || platform === "ios") && !runningInExpoGo;
}
