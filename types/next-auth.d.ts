// What auth.ts puts on the session (see its jwt / session callbacks), so code can read
// session.user.role / .username without casts. The role here is the one in the JWT (it
// lives 30 days): server actions and pages must still check it against the database
// with requireRole / withRole (lib/authz.ts, lib/page-guard.tsx).
import type { DefaultSession } from "next-auth";
import type { Role } from "@/app/generated/prisma";

declare module "next-auth" {
	interface Session {
		user: {
			id: string;
			/** Missing on a token issued before roles were added to it. */
			role?: Role;
			username?: string;
		} & DefaultSession["user"];
	}

	interface User {
		role?: Role;
		username?: string;
	}
}
