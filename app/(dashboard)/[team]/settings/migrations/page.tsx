import { redirect } from "next/navigation";

export default async function MigrationsRedirect(
  props: PageProps<"/[team]/settings/migrations">,
) {
  const { team } = await props.params;
  const { tab } = await props.searchParams;
  const view = tab === "move" ? "&view=move" : "";
  redirect(`/${team}/settings/platform?tab=migrations${view}`);
}
