import {
  pgTable,
  text,
  boolean,
  primaryKey,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { teams, users } from "./identity";
import { servers } from "./servers";

// An admin's own certificate; Deplo installs it on the servers whose domains it covers.
// https://deplo.build/docs/operations/panel-address-and-certificates#add-a-certificate
export const tlsCertificates = pgTable(
  "tls_certificates",
  {
    id: text("id").primaryKey(),
    // Its SHA-256 fingerprint: the same pair uploaded twice is one row.
    sha256: text("sha256").notNull(),
    // Names, issuer and dates are read from the PEM, never stored beside it.
    certPem: text("cert_pem").notNull(),
    keyPemEnc: text("key_pem_enc").notNull(),
    allTeams: boolean("all_teams").notNull().default(true),
    createdAt: isoTimestamptz("created_at").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [uniqueIndex("tls_certificates_sha256_idx").on(t.sha256)],
);

export const tlsCertificateTeams = pgTable(
  "tls_certificate_teams",
  {
    certificateId: text("certificate_id")
      .notNull()
      .references(() => tlsCertificates.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.certificateId, t.teamId] })],
);

// Found on that server's proxy before the list existed: it stays there until the certificate is deleted.
export const tlsCertificateKept = pgTable(
  "tls_certificate_kept",
  {
    certificateId: text("certificate_id")
      .notNull()
      .references(() => tlsCertificates.id, { onDelete: "cascade" }),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.certificateId, t.serverId] })],
);
