import { redirect } from "next/navigation";

// Settings -> Deplo became Settings -> Platform (DEP-298); old links and stored alerts keep working.
export default async function DeploSettingsRedirect(
  props: PageProps<"/[team]/settings/deplo">,
) {
  const { team } = await props.params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await props.searchParams))
    for (const v of [value ?? []].flat()) query.append(key, v);
  const qs = query.toString();
  redirect(`/${team}/settings/platform${qs ? `?${qs}` : ""}`);
}
