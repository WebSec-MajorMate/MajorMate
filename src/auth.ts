import { compare } from "bcryptjs";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { connectToDatabase } from "@/lib/mongodb";
import { loginSchema } from "@/lib/auth-validation";
import { getMyProfile } from "@/lib/profile";
import { checkLoginRateLimit } from "@/lib/login-rate-limit";
import User from "@/models/User";

class LoginRateLimited extends CredentialsSignin {
  code = "rate_limited";
}

export const { handlers, signIn, signOut, auth, unstable_update } = NextAuth({
  trustHost: true,
  // Cookies are shared across localhost ports; isolate this app's JWT session.
  cookies: {
    sessionToken: {
      name: `${process.env.NODE_ENV === "production" ? "__Secure-" : ""}majormate.session-token`,
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
  },
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7,
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      name: "이메일 로그인",
      credentials: {
        email: { label: "이메일", type: "email" },
        password: { label: "비밀번호", type: "password" },
      },
      async authorize(credentials) {
        const parsed = loginSchema.safeParse({
          email: credentials?.email,
          password: credentials?.password,
        });

        if (!parsed.success) {
          return null;
        }

        await connectToDatabase();

        // Credentials may also be submitted directly to the Auth.js endpoint.
        // Limit attempts here rather than only in the login form action.
        if (!await checkLoginRateLimit(parsed.data.email)) throw new LoginRateLimited();

        const user = await User.findOne({
          email: parsed.data.email.toLowerCase(),
        })
          .select("+passwordHash")
          .lean();

        if (!user || !user.passwordHash) {
          return null;
        }

        const isPasswordValid = await compare(parsed.data.password, user.passwordHash);

        if (!isPasswordValid) {
          return null;
        }

        return {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          nickname: user.nickname,
          major: user.major,
          grade: user.grade,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
        token.nickname = user.nickname;
        token.major = user.major;
        token.grade = user.grade;
      }

      if (trigger === "update") {
        // Auth.js update payloads are client-controlled. Reload the token owner's profile.
        if (typeof token.id !== "string") return null;
        const profile = await getMyProfile(token.id);
        if (!profile) return null;
        token.name = profile.name;
        token.nickname = profile.nickname;
        token.major = profile.major;
        token.grade = profile.grade;
      }

      return token;
    },
    session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id;
        session.user.nickname = token.nickname ?? session.user.name ?? "사용자";
        session.user.major = token.major ?? "";
        session.user.grade = token.grade ?? 0;
      }

      return session;
    },
  },
});
