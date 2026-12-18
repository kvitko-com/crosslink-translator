export function parseStart(value: string) {
  const match = /^(?:(\d{1,4}):([0-5]\d)|(\d{1,5})):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? match[3]) * 60 + Number(match[4]);
}
export function clock(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const digits = [Math.floor(value / 60) % 60, value % 60];
  if (value >= 3600) digits.unshift(Math.floor(value / 3600));
  return digits.map((n) => String(n).padStart(2, "0")).join(":");
}
