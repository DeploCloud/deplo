import {
  AppExtensionPage,
  appExtensionTitle,
} from "@/components/extensions/app-extension-page";

type Props =
  PageProps<"/[team]/apps/[slug]/settings/extensions/[extension]/[[...path]]">;

export const generateMetadata = (props: Props) => appExtensionTitle(props);

export default function Page(props: Props) {
  return <AppExtensionPage area="settings" {...props} />;
}
