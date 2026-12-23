import type { Prisma } from "@prisma/client";

// Only the ten profiles included in the supplied export. No login secrets were exported.
export const staff = [
  {
    id: "cmxmpakv700m4f73p2wfspx5e",
    email: "aan.seo.sup5@gmail.com",
    name: "Oli Ullah Sifat",
    firstName: "Oli",
    lastName: "Ullah Sifat",
    role: "qc",
    status: "active",
    category: "QC Team",
    qcId: null,
    createdAt: "2026-12-14T03:16:07.075Z",
    updatedAt: "2026-12-21T11:27:23.805Z",
    lastSeenAt: "2026-12-21T11:27:23.804Z",
  },
  {
    id: "cmxix0urq00lhf73p9y3af31g",
    email: "fatemajannatnodia@gmail.com",
    name: "Fatema Jannat Nodia",
    firstName: "Fatema",
    lastName: "Jannat Nodia",
    role: "agent",
    status: "inactive",
    category: "Social Team",
    qcId: "cmoii1pbf0001f739ixneruif",
    phone: "",
    biography: "",
    createdAt: "2026-12-11T11:41:25.574Z",
    updatedAt: "2026-12-14T04:19:36.223Z",
  },
  {
    id: "cmxhi0ts800jof73p7om1bo53",
    email: "mosabbirchowdhury@gmail.com",
    name: "Mosabbir Chowdhury",
    firstName: "Mosabbir",
    lastName: "Chowdhury",
    role: "agent",
    status: "inactive",
    category: "Social Team",
    qcId: "cmoii1pbf0001f739ixneruif",
    phone: "",
    biography: "",
    createdAt: "2026-12-10T11:53:43.881Z",
    updatedAt: "2026-12-14T04:19:22.760Z",
  },
  {
    id: "cmxhg8rid00hhf73pslnm0b1o",
    email: "aan.seo.sup37@gmail.com",
    name: "Imran Sarkar",
    firstName: "Imran",
    lastName: "Sarkar",
    role: "agent",
    status: "active",
    category: "Asset Team",
    qcId: "cmxmpakv700m4f73p2wfspx5e",
    phone: "",
    biography: "",
    createdAt: "2026-12-10T11:03:54.949Z",
    updatedAt: "2026-12-15T08:35:02.159Z",
  },
  {
    id: "cmxhg3msr00gwf73pv8u0r3lh",
    email: "tabassumakter@gmail.com",
    name: "Tabassum Akter",
    firstName: "Tabassum",
    lastName: "Akter",
    role: "agent",
    status: "inactive",
    category: "Social Team",
    qcId: "cmoii1pbf0001f739ixneruif",
    phone: "",
    biography: "",
    createdAt: "2026-12-10T10:59:55.563Z",
    updatedAt: "2026-12-14T04:19:47.837Z",
  },
  {
    id: "cmxhfk5t900gnf73pl6r9nhud",
    email: "saidurrahman@gmail.com",
    name: "Saidur Rahman",
    firstName: "Saidur",
    lastName: "Rahman",
    role: "agent",
    status: "inactive",
    category: "Social Team",
    qcId: null,
    phone: "",
    biography: "",
    createdAt: "2026-12-10T10:44:47.085Z",
    updatedAt: "2026-12-14T04:20:16.738Z",
  },
  {
    id: "cmxejs94n00bff73pp2tbnc3q",
    email: "aan.seo.sup12@gmail.com",
    name: "Manira Mahal Jeba",
    firstName: "Manira",
    lastName: "Mahal Jeba",
    role: "agent",
    status: "inactive",
    category: "Social Team",
    qcId: "cmoii1pbf0001f739ixneruif",
    phone: "",
    biography: "",
    createdAt: "2026-12-08T10:19:44.568Z",
    updatedAt: "2026-12-14T04:20:34.353Z",
  },
  {
    id: "cmxd62lro0098f73pst4rajwu",
    email: "asibmahmud@gmail.com",
    name: "Asib Mahmud",
    firstName: "Asib",
    lastName: "Mahmud",
    role: "agent",
    status: "inactive",
    category: "Asset Team",
    qcId: "cmoii1pbf0001f739ixneruif",
    createdAt: "2026-12-07T11:08:06.708Z",
    updatedAt: "2026-12-07T11:08:06.708Z",
  },
  {
    id: "cmx8uk7pv005zf73pysk1ev9q",
    email: "aan.seo.sup55@gmail.com",
    name: "Sunzid Alam",
    firstName: "Sunzid",
    lastName: "Alam",
    role: "agent",
    status: "inactive",
    category: null,
    qcId: "cmoii1pbf0001f739ixneruif",
    createdAt: "2026-12-04T10:34:48.211Z",
    updatedAt: "2026-12-04T10:34:48.211Z",
  },
  {
    id: "cmx8rttnf005df73p3edujd2e",
    email: "Andrea.marchon@netreputation.com",
    name: "Andrea Marchon",
    firstName: "Andrea",
    lastName: "Marchon",
    role: "am",
    status: "active",
    category: null,
    qcId: null,
    createdAt: "2026-12-04T09:18:17.691Z",
    updatedAt: "2026-12-04T09:18:17.691Z",
  },
] satisfies (Pick<
  Prisma.UserUncheckedCreateInput,
  | "id"
  | "email"
  | "name"
  | "firstName"
  | "lastName"
  | "category"
  | "status"
  | "phone"
  | "biography"
  | "createdAt"
  | "updatedAt"
  | "lastSeenAt"
  | "qcId"
> & { role: string })[];

export async function seedStaff(tx: Prisma.TransactionClient) {
  const roles = await tx.role.findMany({ select: { id: true, name: true } });
  const roleIds = new Map(roles.map((role) => [role.name, role.id]));
  const qcIds = [
    ...new Set(staff.flatMap((user) => (user.qcId ? [user.qcId] : []))),
  ];
  const supervisors = await tx.user.findMany({
    where: { id: { in: qcIds }, role: { name: "qc" } },
    select: { id: true },
  });
  const qcMap = new Map(supervisors.map((user) => [user.id, user.id]));
  let created = 0;
  // Insert supervisors before agents. The other referenced QC is outside this page.
  const ordered = [
    ...staff.filter((u) => u.role === "qc"),
    ...staff.filter((u) => u.role !== "qc"),
  ];
  for (const { role, qcId, ...profile } of ordered) {
    const roleId = roleIds.get(role);
    if (!roleId) throw new Error(`Missing role ${role}`);
    const email = profile.email.toLowerCase();
    const existing = await tx.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, roleId: true },
    });
    if (existing) {
      if (role === "qc" && existing.roleId === roleId)
        qcMap.set(profile.id, existing.id);
      continue;
    }
    await tx.user.create({
      data: {
        ...profile,
        email,
        roleId,
        emailVerified: false,
        qcId: qcId ? (qcMap.get(qcId) ?? null) : null,
      },
    });
    if (role === "qc") qcMap.set(profile.id, profile.id);
    created++;
  }
  return { created, skipped: staff.length - created };
}
