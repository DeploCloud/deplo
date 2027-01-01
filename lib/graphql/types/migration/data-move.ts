import { builder } from "../../builder";
import { WorkloadKindEnum } from "../enums";
import { ConnectInputRef } from "./inputs";
import {
  moveMigrationServiceData,
  type DataMoveResult,
} from "@/lib/data/migration-data/move";
import {
  planMigrationDataMove,
  type DataMoveService,
  type DataMoveVolume,
} from "@/lib/data/migration-data/plan";
import { type RecopySource } from "@/lib/data/migration-data/recopy";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const DataMoveVolumeRef = builder
  .objectRef<DataMoveVolume>("MigrationDataVolume")
  .implement({
    description:
      "One source volume and the Deplo volume it would be copied into, paired by the path they are mounted at.",
    fields: (t) => ({
      sourceVolume: t.exposeString("sourceVolume"),
      targetVolume: t.exposeString("targetVolume"),
      mountPath: t.exposeString("mountPath"),
      note: t.string({
        nullable: true,
        description:
          "Set when the pairing rests on something weaker than an equal path - a database whose data directory moved between engine versions, for instance.",
        resolve: (r) => r.note && localizeErrorText(currentLocale(), r.note),
      }),
    }),
  });

export const RecopySourceRef = builder
  .objectRef<RecopySource>("MigrationRecopySource")
  .implement({
    description:
      "The panel service a blocked app or database was imported from. Its key is NOT here: a run wipes the token the moment it ends, so copying the data again asks for it once more.",
    fields: (t) => ({
      runId: t.exposeID("runId"),
      sourceUrl: t.exposeString("sourceUrl"),
      platform: t.exposeString("platform"),
      sourceKind: t.exposeString("sourceKind"),
      sourceId: t.exposeID("sourceId"),
      sourceName: t.exposeString("sourceName"),
    }),
  });

const DataMoveServiceRef = builder
  .objectRef<DataMoveService>("MigrationDataService")
  .implement({
    description:
      "An already-imported service whose data can still be moved over from the panel.",
    fields: (t) => ({
      path: t.exposeString("path"),
      sourceKind: t.exposeString("sourceKind"),
      sourceId: t.exposeID("sourceId"),
      sourceName: t.exposeString("sourceName"),
      sourceServerId: t.exposeID("sourceServerId"),
      targetKind: t.field({
        type: WorkloadKindEnum,
        resolve: (x) => x.targetKind,
      }),
      targetId: t.exposeID("targetId"),
      targetName: t.exposeString("targetName"),
      targetServerId: t.exposeID("targetServerId"),
      running: t.exposeBoolean("running", {
        description:
          "Still up over there. Moving the data stops it, which is the point of a cutover.",
      }),
      sourceReachable: t.exposeBoolean("sourceReachable", {
        description:
          "Whether the machine holding this data ANSWERS Deplo right now - a live Hello, not the stored status, which can be minutes old. False means the copy cannot start at all, and the caller must not begin it: one unreachable machine is one refusal, not one failure per service.",
      }),
      volumes: t.field({
        type: [DataMoveVolumeRef],
        resolve: (s) => s.volumes,
      }),
      notes: t.stringList({
        resolve: (r) =>
          r.notes.map((n) => localizeErrorText(currentLocale(), n)),
      }),
    }),
  });

const DataMoveResultRef = builder
  .objectRef<DataMoveResult>("MigrationDataMoveResult")
  .implement({
    fields: (t) => ({
      moved: t.exposeInt("moved"),
      failed: t.exposeInt("failed"),
      notes: t.stringList({
        resolve: (r) =>
          r.notes.map((n) => localizeErrorText(currentLocale(), n)),
      }),
      sourceGone: t.exposeBoolean("sourceGone", {
        description:
          "The source machine stopped answering part way through - a connection that died, not a volume that could not be read. The caller MUST stop: every service still to come is on the same machine, each one gets stopped on the other platform before its copy is attempted, and carrying on turns one broken host into a whole organisation with no data and its services down on both sides.",
      }),
    }),
  });

builder.mutationFields((t) => ({
  planMigrationDataMove: t.field({
    type: [DataMoveServiceRef],
    authScopes: { capability: "create_projects" },
    description:
      "Beta: The services THIS RUN imported whose DATA can still be moved, with each volume paired to the Deplo one that would receive it (paired by container path, the only identity the two platforms share). Reads both sides and writes nothing. Scoped to the run because the copy WIPES its target before writing: what a service became is a fact the run recorded, never a name that happens to match.",
    args: {
      input: t.arg({ type: ConnectInputRef, required: true }),
      runId: t.arg.id({ required: true }),
    },
    resolve: (_r, { input, runId }) =>
      planMigrationDataMove({
        url: input.url,
        apiKey: input.apiKey,
        kind: input.kind ?? undefined,
        runId,
      }),
  }),
  moveMigrationItemData: t.field({
    type: DataMoveResultRef,
    authScopes: { capability: "create_projects" },
    description:
      "Beta: Cut ONE service's data over: STOP it on the panel (and leave it stopped - a volume read while its container writes cannot be trusted), then copy every paired volume into the app or database imported from it. A database is started again afterwards and checked, so the report says the engine reads the copied data rather than only that bytes moved. Additionally gated on `restore_backups` on the target, which is what overwriting a resource's data already requires. NEITHER side is taken from the caller: the volumes are derived from the service and the app, and the host the data is read from is derived from that machine's address - naming either would be an instruction to copy any volume on any host over any other one.",
    args: {
      input: t.arg({ type: ConnectInputRef, required: true }),
      runId: t.arg.id({ required: true }),
      sourceKind: t.arg.string({ required: true }),
      sourceId: t.arg.id({ required: true }),
    },
    resolve: (_r, { input, runId, sourceKind, sourceId }) =>
      moveMigrationServiceData({
        url: input.url,
        apiKey: input.apiKey,
        kind: input.kind ?? undefined,
        runId,
        sourceKind,
        sourceId,
      }),
  }),
}));
