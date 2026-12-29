import * as React from "react";
import Link from "@/components/ui/link";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { type Said } from "./activity-timeline";
import { type AppLinks, type DatabaseLinks } from "./activity-item";

export function mentionAt(message: string, name: string): number {
  const edge = (c: string | undefined) => c === undefined || !/[\w-]/.test(c);
  for (let i = message.indexOf(name); i >= 0; i = message.indexOf(name, i + 1))
    if (edge(message[i - 1]) && edge(message[i + name.length])) return i;
  return -1;
}

// A keyed entry knows where its name landed; trust it only while the name is still there.
function keyedMention(item: Said, name: string): number | null {
  const at = item.mentionAt;
  if (at == null || item.message.slice(at, at + name.length) !== name)
    return null;
  return at;
}

function mentioned(
  item: Said,
  appLinks: AppLinks | undefined,
  databaseLinks: DatabaseLinks | undefined,
): { name: string; href: string; mark: React.ReactNode } | undefined {
  const app = item.appId ? appLinks?.[item.appId] : undefined;
  if (app)
    return {
      name: app.name,
      href: `/apps/${app.slug}`,
      mark: <AppLogo logo={app.logo ?? null} size={16} />,
    };
  const db = item.databaseId ? databaseLinks?.[item.databaseId] : undefined;
  if (db)
    return {
      name: db.name,
      href: `/storage/databases/${item.databaseId}`,
      mark: <DatabaseLogo type={db.type} logo={db.logo} size={16} />,
    };
  return undefined;
}

export function messageWithLink(
  item: Said,
  appLinks: AppLinks | undefined,
  databaseLinks: DatabaseLinks | undefined,
  showMark: boolean,
): React.ReactNode {
  const target = mentioned(item, appLinks, databaseLinks);
  if (!target) return item.message;
  const at =
    keyedMention(item, target.name) ?? mentionAt(item.message, target.name);
  if (at < 0) return item.message;
  return (
    <>
      {item.message.slice(0, at)}
      <Link
        href={target.href}
        className="font-medium text-foreground underline-offset-2 hover:underline"
      >
        {showMark && (
          <span className="mr-1 inline-block align-text-bottom">
            {target.mark}
          </span>
        )}
        {target.name}
      </Link>
      {item.message.slice(at + target.name.length)}
    </>
  );
}
