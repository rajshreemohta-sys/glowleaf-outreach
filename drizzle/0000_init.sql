CREATE TABLE "batches" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"filename" text,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary_sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"batch_id" text,
	"invitation_id" integer,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "inbound_messages" (
	"message_id" text PRIMARY KEY NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"from_addr" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"invitation_id" integer,
	"outcome" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"invite_id" text NOT NULL,
	"row_number" integer NOT NULL,
	"creator_id" text NOT NULL,
	"creator_name" text NOT NULL,
	"creator_email" text NOT NULL,
	"niche" text DEFAULT '' NOT NULL,
	"standard_fee" integer NOT NULL,
	"max_fee" integer NOT NULL,
	"campaign" text NOT NULL,
	"deliverables" text NOT NULL,
	"post_deadline" text NOT NULL,
	"manager_email" text NOT NULL,
	"status" text NOT NULL,
	"offer" integer,
	"confirmed_fee" integer,
	"counter_sent" boolean DEFAULT false NOT NULL,
	"unclear_count" integer DEFAULT 0 NOT NULL,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"opted_out" boolean DEFAULT false NOT NULL,
	"last_outbound_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opt_outs" (
	"email" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbound_emails" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"batch_id" text,
	"invitation_id" integer,
	"to_addr" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"kind" text NOT NULL,
	"result" text NOT NULL,
	"detail" text
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_batch" ON "events" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inv_batch_invite" ON "invitations" USING btree ("batch_id","invite_id");--> statement-breakpoint
CREATE INDEX "inv_invite_id" ON "invitations" USING btree ("invite_id");