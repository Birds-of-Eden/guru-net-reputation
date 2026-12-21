type QCProgress = { totalTasks: number; qcApproved: number };

export function isClientCompleted(stats: QCProgress) {
  // An agent's completed submission still needs QC review.
  return stats.totalTasks > 0 && stats.qcApproved >= stats.totalTasks;
}

type QueueEntry = QCProgress & {
  client: { id: string; name: string };
  latestArrival: number;
};

export function compareQCClients(a: QueueEntry, b: QueueEntry) {
  return (
    Number(isClientCompleted(a)) - Number(isClientCompleted(b)) ||
    b.latestArrival - a.latestArrival ||
    a.client.name.localeCompare(b.client.name) ||
    a.client.id.localeCompare(b.client.id)
  );
}
