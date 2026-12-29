import {
  ExtensionRows,
  ExtensionsHeader,
} from "@/components/settings/extensions/extension-list";

export default function Loading() {
  return (
    <div className="space-y-4">
      <ExtensionsHeader />
      <ExtensionRows extensions={null} />
    </div>
  );
}
