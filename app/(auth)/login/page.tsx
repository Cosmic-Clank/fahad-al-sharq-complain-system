import { auth } from "@/auth";
import React from "react";
import LoginForm from "./components/LoginForm";
import { redirect } from "next/navigation";
import { roleHome } from "@/lib/role-home";

async function page() {
	const session = await auth();
	if (!session || !session.user || !session.user.id || !session.user.name) {
		return <LoginForm />;
	}
	const home = roleHome(session.user.role);
	if (home) redirect(home);
	// Session exists but role is unrecognized (e.g. stale token); let the user log in again
	return <LoginForm />;
}

export default page;
