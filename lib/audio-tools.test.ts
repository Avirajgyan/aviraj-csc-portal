import { afterEach, expect, it, vi } from "vitest";
import { PlaybackOwner } from "./audio-tools";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("allows only one Admin tab to own playback and transfers ownership after close", async () => {
  vi.useFakeTimers();
  let occupied = false;
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    request: async (_name: string, _opts: unknown, callback: (lock: object | null) => Promise<void>) => {
      if (occupied) return callback(null);
      occupied = true;
      await callback({});
      occupied = false;
    },
  } });
  const first = vi.fn(); const second = vi.fn();
  const a = new PlaybackOwner(first); const b = new PlaybackOwner(second);
  a.start(); b.start();
  expect(first).toHaveBeenLastCalledWith(true);
  expect(second).toHaveBeenLastCalledWith(false);
  a.stop();
  await Promise.resolve(); await Promise.resolve();
  await vi.advanceTimersByTimeAsync(2000);
  expect(second).toHaveBeenLastCalledWith(true);
  b.stop();
});