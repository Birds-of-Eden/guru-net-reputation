/** Server-only setting shared by the timer and role permissions APIs. */
export function pausedTasksPerClient(raw = process.env.PAUSED_TASKS_PER_CLIENT): number | null {
  const value = raw?.trim();
  if (value === "") return null;
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return 5;
  return Number(value);
}
