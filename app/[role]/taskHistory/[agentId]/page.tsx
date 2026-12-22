import TaskHistory from "@/components/client-tasks-view/TaskHistory";

export default async function Page({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  return <TaskHistory agentId={agentId} />;
}
