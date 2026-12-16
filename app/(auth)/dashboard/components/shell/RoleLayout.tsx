// The dashboard shell every role's layout.tsx draws: sidebar + top bar around the page.
//
// The role check here only decides whether to draw the shell. It reads the role from the
// session token; every page also checks the role against the database with withRole
// (lib/page-guard.tsx) and every server action with requireRole (lib/authz.ts).
import React, { ReactNode } from "react";
import type { Role } from "@/app/generated/prisma";
import { auth } from "@/auth";
import NotAuthorized from "../NotAuthorized";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./AppSidebar";
import { AppHeader } from "./AppHeader";
import { ROLE_SHELLS } from "./role-nav";

export async function RoleLayout({ role, children }: { role: Role; children: ReactNode }) {
	const session = await auth();

	if (!session || !session.user || !session.user.id || !session.user.name) {
		return <NotAuthorized />;
	}

	if (session.user.role !== role) {
		return <NotAuthorized />;
	}

	const shell = ROLE_SHELLS[role];

	return (
		<SidebarProvider
			style={
				{
					"--sidebar-width": `calc(var(--spacing) * ${shell.sidebarWidth})`,
					"--header-height": "calc(var(--spacing) * 12)",
				} as React.CSSProperties
			}>
			<AppSidebar groups={shell.groups} />
			<SidebarInset className='overflow-y-hidden'>
				<main className='h-full'>
					<AppHeader name={session.user.name} title={shell.title} base={shell.base} />
					{children}
				</main>
			</SidebarInset>
		</SidebarProvider>
	);
}
