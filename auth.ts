import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import prismaClient from "./lib/prisma";
import type { Role } from "./app/generated/prisma";

export const { handlers, signIn, signOut, auth } = NextAuth({
	providers: [
		Credentials({
			credentials: {
				username: {
					label: "Username",
					placeholder: "Enter your username address",
				},
				password: {
					type: "password",
					label: "Password",
					placeholder: "Enter your password",
				},
			},
			authorize: async (credentials) => {
				const user = await getUserFromDb(credentials.username as string, credentials.password as string);

				if (!user) {
					// Unknown username or wrong password
					console.log("No user found with the provided credentials.");
					throw new Error("Invalid credentials.");
				}

				return user;
			},
		}),
	],
	callbacks: {
		jwt({ token, user }) {
			if (user) {
				// User is available during sign-in
				token.id = user.id;
				token.role = user.role;
				token.username = user.username;
			}
			return token;
		},
		session({ session, token }) {
			session.user.id = token.id as string;
			session.user.role = token.role as Role; // Ensure role is included in the session
			session.user.username = token.username as string; // Ensure username is included in the session
			return session;
		},
	},
});

async function getUserFromDb(username: string, password: string) {
	const user = await prismaClient.user.findFirst({
		where: {
			username: username,
		},
	});
	if (user && (await bcrypt.compare(password, user.passwordHash))) {
		return {
			id: String(user.id),
			username: user.username,
			name: user.fullName,
			role: user.role,
		};
	}
	return null;
}
