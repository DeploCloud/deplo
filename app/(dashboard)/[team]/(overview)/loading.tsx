import { cookies } from "next/headers";
import { OVERVIEW_SHAPE_COOKIE } from "@/lib/apps/overview-shape";
import { OverviewSkeleton } from "@/components/apps/overview-skeleton";

export default async function Loading() {
  const cookie = (await cookies()).get(OVERVIEW_SHAPE_COOKIE)?.value ?? "";
  return <OverviewSkeleton cookie={cookie} />;
}
