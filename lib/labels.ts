import type { DeviceState } from "./rtc";

export const DEVICE_LABEL: Record<DeviceState, string> = {
  live: "ON Hai",
  off: "Band Hai",
  starting: "Chalu ho raha…",
  error: "Dhoondh raha… (har 3 sec)",
};
