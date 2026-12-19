import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { listExtensionPages } from "@/lib/data/extension-pages";
import { withTeam } from "@/lib/team-path";

// The sidebar's Extensions entry lands on the first page it lists.
export default async function ExtensionsPage(
  props: PageProps<"/[team]/extensions">,
) {
  const { team } = await props.params;
  const [first] = await listExtensionPages(await getLocale());
  if (!first) notFound();
  redirect(withTeam(first.pages[0].href, team));
}
