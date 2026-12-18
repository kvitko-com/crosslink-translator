import type { Channel, Assessment } from "../../packages/contracts/index.ts";

// Monotonic event times stay in memory. Only summaries leave the worker.
export class HealthWindow {
  private events: { at: number; delay?: number; gaps: number }[] = [];
  private previousGaps = 0;
  played(delay: number, at = performance.now()) {
    this.events.push({ at, delay, gaps: 0 });
  }
  assess(channel: Channel, requested: boolean, at = performance.now()): Assessment {
    const delta = channel.gaps - this.previousGaps;
    this.previousGaps = channel.gaps;
    if (delta > 0) this.events.push({ at, gaps: delta });
    while (this.events.length && this.events[0].at <= at - 60000) this.events.shift();
    let gaps = 0,
      played = 0,
      total = 0;
    for (const e of this.events) {
      gaps += e.gaps;
      if (e.delay !== undefined) {
        played++;
        total += e.delay;
      }
    }
    const average = played ? total / played : undefined;
    const connected = channel.code === "en" || requested;
    const status =
      channel.state === "failed"
        ? "Failed"
        : !connected
          ? "Idle"
          : channel.reconnecting || gaps > 0 || (average !== undefined && average > 12000)
            ? "Degraded"
            : average !== undefined && average >= 8000
              ? "Elevated delay"
              : channel.state === "starting" ||
                  (channel.code !== "en" && !played && channel.timing !== undefined) ||
                  channel.firstAudioMs === undefined
                ? "Waiting"
                : "Healthy";
    return { status, gaps, played, average };
  }
}
