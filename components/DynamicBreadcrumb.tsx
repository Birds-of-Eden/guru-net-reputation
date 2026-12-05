"use client";

import { usePathname } from "next/navigation";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

// Optional: mapping for nicer titles
const titles: Record<string, string> = {
  admin: "Admin",
  agents: "Agents",
  users: "Users",
  packages: "Packages",
};

export default function DynamicBreadcrumb() {
  const pathname = usePathname(); 
  const segments = pathname.split("/").filter(Boolean);

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {segments.map((segment, index) => {
          const href = "/" + segments.slice(0, index + 1).join("/");
          const isLast = index === segments.length - 1;

          return (
            <BreadcrumbItem key={href} className={isLast ? "min-w-0" : "hidden shrink-0 lg:inline-flex"}>
              {!isLast ? (
                <>
                  <BreadcrumbLink href={href} className="max-w-24 truncate xl:max-w-36" title={segment}>
                    {titles[segment] || segment.charAt(0).toUpperCase() + segment.slice(1)}
                  </BreadcrumbLink>
                  <BreadcrumbSeparator className="mx-1" />
                </>
              ) : (
                <BreadcrumbPage className="truncate" title={segment}>
                  {titles[segment] || segment.charAt(0).toUpperCase() + segment.slice(1)}
                </BreadcrumbPage>
              )}
            </BreadcrumbItem>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
