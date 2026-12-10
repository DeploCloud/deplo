import { getTranslations } from "next-intl/server";

// The page is a client component, so its tab title lives here.
export async function generateMetadata() {
  const t = await getTranslations("auth.login");
  return { title: t("signIn") };
}

export default function LoginLayout({ children }: LayoutProps<"/login">) {
  return children;
}
