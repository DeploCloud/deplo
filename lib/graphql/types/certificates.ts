import { builder } from "../builder";
import {
  certificateForHostname,
  type HostnameCertificate,
} from "@/lib/data/certificates/coverage";
import {
  addCertificate,
  listCertificates,
  removeCertificate,
  setCertificateTeams,
  type Certificate,
  type CertificateUse,
} from "@/lib/data/certificates/store";
import { syncCertificatesSoon } from "@/lib/data/certificates/sync";

const CertificateUseRef = builder
  .objectRef<CertificateUse>("CertificateUse")
  .implement({
    description: "A domain served with this certificate.",
    fields: (t) => ({
      domain: t.exposeString("domain"),
      appId: t.exposeString("appId"),
      appName: t.exposeString("appName"),
      teamName: t.exposeString("teamName"),
    }),
  });

const CertificateRef = builder.objectRef<Certificate>("Certificate").implement({
  description:
    "A TLS certificate an instance admin uploaded. Deplo installs it on every server that serves a domain it covers, " +
    "for the teams it is shared with. Its private key has no read path at all.",
  fields: (t) => ({
    id: t.exposeString("id"),
    fingerprint: t.exposeString("fingerprint", {
      description: "Its SHA-256 fingerprint.",
    }),
    subject: t.exposeString("subject", {
      description: "Its common name, or its first domain when it carries none.",
    }),
    domains: t.exposeStringList("domains", {
      description:
        "Every hostname it is valid for, read from the certificate itself.",
    }),
    issuer: t.exposeString("issuer", { description: "Who signed it." }),
    notBefore: t.exposeString("notBefore", {
      description: "Valid from (ISO-8601).",
    }),
    notAfter: t.exposeString("notAfter", {
      description: "Expires at (ISO-8601).",
    }),
    expired: t.exposeBoolean("expired"),
    expiresInDays: t.exposeInt("expiresInDays", {
      description: "Whole days left, negative once expired. Nothing renews it.",
    }),
    allTeams: t.exposeBoolean("allTeams", {
      description: "Shared with every team; otherwise only with `teamIds`.",
    }),
    teamIds: t.exposeStringList("teamIds"),
    keptOn: t.exposeStringList("keptOn", {
      description:
        "Servers whose proxy held it before this list existed. It stays on them until it is deleted, serving whatever it served there.",
    }),
    usedBy: t.field({
      type: [CertificateUseRef],
      description:
        "The domains set to their own certificate that this one serves.",
      resolve: (c) => c.usedBy,
    }),
  }),
});

const HostnameCertificateRef = builder
  .objectRef<HostnameCertificate>("HostnameCertificate")
  .implement({
    description:
      "The certificate a domain of the active team would be served with: names and dates only.",
    fields: (t) => ({
      subject: t.exposeString("subject"),
      domains: t.exposeStringList("domains"),
      notAfter: t.exposeString("notAfter"),
      expiresInDays: t.exposeInt("expiresInDays"),
    }),
  });

const CertificateInput = builder.inputType("CertificateInput", {
  description:
    "A certificate and the private key it was issued for, as PEM text.",
  fields: (t) => ({
    certificate: t.string({
      required: true,
      description:
        "The certificate in PEM form. Paste the FULL chain: the certificate followed by any intermediates, which browsers need.",
    }),
    privateKey: t.string({
      required: true,
      description:
        "The matching private key in PEM form, without a passphrase. It is stored encrypted and is never readable afterwards.",
    }),
  }),
});

const CertificateAccessInput = builder.inputType("CertificateAccessInput", {
  description: "Which teams may serve their domains with a certificate.",
  fields: (t) => ({
    allTeams: t.boolean({ required: true }),
    teamIds: t.stringList({ required: true }),
  }),
});

builder.queryFields((t) => ({
  certificates: t.field({
    type: [CertificateRef],
    authScopes: { instanceAdmin: true },
    description:
      "Every TLS certificate an instance admin uploaded, oldest first.",
    resolve: () => listCertificates(),
  }),
  certificateForHostname: t.field({
    type: HostnameCertificateRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "The uploaded certificate a domain of the active team with this name would be served with, or null when none shared with the team covers it.",
    args: { name: t.arg.string({ required: true }) },
    resolve: (_r, { name }) => certificateForHostname(name),
  }),
}));

builder.mutationFields((t) => ({
  addCertificate: t.field({
    type: [CertificateRef],
    authScopes: { instanceAdmin: true },
    description:
      "Upload a TLS certificate. The pair is checked first: a key that does not match, or a certificate already expired, is refused. " +
      "One whose every name it covers is replaced, and keeps its teams unless `access` says otherwise. Deplo then installs it on " +
      "the servers that need it, which restarts their proxy for a moment. Returns the whole list.",
    args: {
      input: t.arg({ type: CertificateInput, required: true }),
      access: t.arg({ type: CertificateAccessInput, required: false }),
    },
    resolve: async (_r, { input, access }) => {
      const list = await addCertificate(
        { certPem: input.certificate, keyPem: input.privateKey },
        access ?? undefined,
      );
      void syncCertificatesSoon();
      return list;
    },
  }),
  removeCertificate: t.field({
    type: [CertificateRef],
    authScopes: { instanceAdmin: true },
    description:
      "Delete an uploaded certificate. Refused, naming them, while domains still use it. Returns the whole list.",
    args: { id: t.arg.string({ required: true }) },
    resolve: async (_r, { id }) => {
      const list = await removeCertificate(id);
      void syncCertificatesSoon();
      return list;
    },
  }),
  setCertificateTeams: t.field({
    type: [CertificateRef],
    authScopes: { instanceAdmin: true },
    description:
      "Choose which teams may use a certificate. Refused, naming them, when a team still has domains it serves. Returns the whole list.",
    args: {
      id: t.arg.string({ required: true }),
      access: t.arg({ type: CertificateAccessInput, required: true }),
    },
    resolve: async (_r, { id, access }) => {
      const list = await setCertificateTeams(id, access);
      void syncCertificatesSoon();
      return list;
    },
  }),
}));
