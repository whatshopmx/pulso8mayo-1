import { Suspense } from "react";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { branches, companies, users } from "@/lib/db/schema";
import { ProfileClient } from "./profile-client";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
    const session = await getSession();
    if (!session?.user) {
        redirect("/sign-in");
    }

    const userPromise = db.query.users
        .findFirst({ where: eq(users.id, session.user.id) })
        .then(async (dbUser) => {
            const base = dbUser ?? {
                id: session.user.id,
                name: session.user.name ?? null,
                email: session.user.email,
                image: session.user.image ?? null,
                role: (session.user as { role?: string | null }).role ?? null,
                phone: null,
                companyId: (session.user as { companyId?: string | null }).companyId ?? null,
                branchId: (session.user as { branchId?: string | null }).branchId ?? null,
            };

            const [companyRow, branchRow] = await Promise.all([
                base.companyId
                    ? db
                        .select({ name: companies.name })
                        .from(companies)
                        .where(eq(companies.id, base.companyId))
                        .limit(1)
                    : Promise.resolve([]),
                base.branchId
                    ? db
                        .select({ name: branches.name })
                        .from(branches)
                        .where(eq(branches.id, base.branchId))
                        .limit(1)
                    : Promise.resolve([]),
            ]);

            return {
                id: base.id,
                name: base.name ?? null,
                email: base.email,
                image: base.image ?? null,
                role: base.role ?? null,
                phone: base.phone ?? null,
                companyId: base.companyId ?? null,
                branchId: base.branchId ?? null,
                companyName: companyRow[0]?.name ?? null,
                branchName: branchRow[0]?.name ?? null,
            };
        });

    return (
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Cargando perfil...</div>}>
            <ProfileClient userPromise={userPromise} />
        </Suspense>
    );
}
