import { redirect } from "next/navigation";
import TaskHistory from "@/components/client-tasks-view/TaskHistory";
import { getAuthUser } from "@/lib/getAuthUser";

export default async function Page() {
  const user = await getAuthUser();
  if (!user?.id) redirect("/auth/sign-in");

  return <TaskHistory agentId={user.role === "admin" ? "all" : user.id} />;
}
