CREATE TABLE "tls_certificate_kept" (
	"certificate_id" text NOT NULL,
	"server_id" text NOT NULL,
	CONSTRAINT "tls_certificate_kept_certificate_id_server_id_pk" PRIMARY KEY("certificate_id","server_id")
);
--> statement-breakpoint
CREATE TABLE "tls_certificate_teams" (
	"certificate_id" text NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "tls_certificate_teams_certificate_id_team_id_pk" PRIMARY KEY("certificate_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "tls_certificates" (
	"id" text PRIMARY KEY NOT NULL,
	"sha256" text NOT NULL,
	"cert_pem" text NOT NULL,
	"key_pem_enc" text NOT NULL,
	"all_teams" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"created_by" text
);
--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "certificates_imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tls_certificate_kept" ADD CONSTRAINT "tls_certificate_kept_certificate_id_tls_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."tls_certificates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tls_certificate_kept" ADD CONSTRAINT "tls_certificate_kept_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tls_certificate_teams" ADD CONSTRAINT "tls_certificate_teams_certificate_id_tls_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."tls_certificates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tls_certificate_teams" ADD CONSTRAINT "tls_certificate_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tls_certificates" ADD CONSTRAINT "tls_certificates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tls_certificates_sha256_idx" ON "tls_certificates" USING btree ("sha256");