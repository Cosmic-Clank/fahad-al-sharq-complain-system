import { auth } from "@/auth";
import React from "react";
import NotAuthorized from "./components/NotAuthorized";
import { redirect } from "next/navigation";
import { roleHome } from "@/lib/role-home";

// /dashboard: send the user to their own role's dashboard.
export default async function page() {
	const session = await auth();
	const home = session?.user?.id ? roleHome(session.user.role) : null;
	if (!home) return <NotAuthorized />;
	redirect(home);
}
