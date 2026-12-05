// app/[role]/layout.tsx
import { AppSidebar } from "@/components/app-sidebar";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { redirect } from "next/navigation";
import { Toaster } from "sonner";
import DynamicBreadcrumb from "@/components/DynamicBreadcrumb";
import ImpersonationBanner from "@/components/auth/ImpersonationBanner";
import { getAuthUser } from "@/lib/getAuthUser";
import { ThemeToggle } from "@/components/theme-toggle";

type Role =
  | "admin"
  | "manager"
  | "agent"
  | "qc"
  | "am"
  | "am_ceo"
  | "data_entry"
  | "client";

const ALLOWED: Role[] = [
  "admin",
  "manager",
  "agent",
  "qc",
  "am",
  "am_ceo",
  "data_entry",
  "client",
];

export default async function UnifiedLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ role: string }>;
}) {
  const user = await getAuthUser();
  if (!user) redirect("/auth/sign-in");

  // ✅ params আগে await করুন
  const { role } = await params;
  const segment = role as Role;

  if (!ALLOWED.includes(segment)) redirect("/");

  // আপনার session.user.role এখন string, তাই .name লাগবে না
  const userRole = (user.role || "client") as Role;
  // if (segment !== userRole && userRole !== "admin") redirect(`/${userRole}`);

  return (
    <SidebarProvider className="flex-col [--app-topbar-height:3.5rem] md:flex-row md:[--app-topbar-height:0rem]">
      <AppSidebar />
      <SidebarInset className="[--app-header-height:3rem] md:[--app-header-height:4rem]">
        <ImpersonationBanner />
        <header className="flex h-(--app-header-height) min-w-0 shrink-0 items-center justify-between gap-2 px-3 transition-[width,height] ease-linear sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <SidebarTrigger className="-ml-1 hidden shrink-0 md:inline-flex" />
            <Separator
              orientation="vertical"
              className="mr-2 hidden shrink-0 data-[orientation=vertical]:h-4 md:block"
            />
            <DynamicBreadcrumb />
          </div>
          <div className="shrink-0">
            <ThemeToggle />
          </div>
        </header>
        <div>
          {children}
          <Toaster richColors closeButton />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
