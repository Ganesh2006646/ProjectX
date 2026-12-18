import { LoginPage } from "../../components/login-page";

export default async function LoginRoute({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[] }> }) {
  const { returnTo } = await searchParams;
  return <LoginPage returnTo={typeof returnTo === "string" ? returnTo : undefined} />;
}
