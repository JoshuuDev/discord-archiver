import NextAuth from "next-auth";
import Discord from "next-auth/providers/discord";

const adminUserIds = (process.env.ADMIN_USER_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Required when running behind Docker / any non-localhost proxy
  trustHost: true,
  providers: [
    Discord({
      clientId: process.env.DISCORD_CLIENT_ID,
      clientSecret: process.env.DISCORD_CLIENT_SECRET,
      // Must include the full authorize URL when overriding params.
      // Auth.js deep-merge replaces a string default endpoint with `{}` if only
      // `{ params }` is provided, which yields host "authjs.dev" and then
      // `new URL(undefined issuer)` → TypeError: Invalid URL on sign-in.
      authorization: {
        url: "https://discord.com/api/oauth2/authorize",
        params: { scope: "identify" },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, profile }) {
      if (profile) {
        token.discordId = profile.id;
        token.isAdmin = adminUserIds.includes(String(profile.id));
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).discordId = token.discordId;
        (session.user as any).isAdmin = token.isAdmin ?? false;
      }
      return session;
    },
  },
  // Sign-in UI lives on /admin itself — don't redirect to a missing page
  pages: {
    signIn: "/admin",
    error: "/admin",
  },
  secret: process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET,
});

export async function requireAdmin() {
  const session = await auth();
  if (!session?.user || !(session.user as any).isAdmin) {
    return null;
  }
  return session;
}
