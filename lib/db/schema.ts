import { pgTable, text, integer, boolean, timestamp, jsonb, serial, uniqueIndex, index } from "drizzle-orm/pg-core";

export const batches = pgTable("batches", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  status: text("status").notNull(), // ACTIVE | BLOCKED | DONE
  filename: text("filename"),
  errors: jsonb("errors").notNull().default([]),
  summarySentAt: timestamp("summary_sent_at", { withTimezone: true }), // R11 atomic flag
});

export const invitations = pgTable("invitations", {
  id: serial("id").primaryKey(),
  batchId: text("batch_id").notNull().references(() => batches.id),
  inviteId: text("invite_id").notNull(),
  rowNumber: integer("row_number").notNull(),
  creatorId: text("creator_id").notNull(),
  creatorName: text("creator_name").notNull(),
  creatorEmail: text("creator_email").notNull(),
  niche: text("niche").notNull().default(""),
  standardFee: integer("standard_fee").notNull(),
  maxFee: integer("max_fee").notNull(),
  campaign: text("campaign").notNull(),
  deliverables: text("deliverables").notNull(),
  postDeadline: text("post_deadline").notNull(),
  managerEmail: text("manager_email").notNull(),
  // decide() state
  status: text("status").notNull(),
  offer: integer("offer"),
  confirmedFee: integer("confirmed_fee"),
  counterSent: boolean("counter_sent").notNull().default(false),
  unclearCount: integer("unclear_count").notNull().default(0),
  reminderSent: boolean("reminder_sent").notNull().default(false),
  optedOut: boolean("opted_out").notNull().default(false),
  lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("inv_batch_invite").on(t.batchId, t.inviteId),
  index("inv_invite_id").on(t.inviteId),
]);

/** Global opt-out list by email (R9). send() checks it at send time. */
export const optOuts = pgTable("opt_outs", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Inbound messages, keyed by message id so each is processed once (R15). */
export const inbound = pgTable("inbound_messages", {
  messageId: text("message_id").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  source: text("source").notNull(), // api | imap
  fromAddr: text("from_addr").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  invitationId: integer("invitation_id"),
  outcome: text("outcome").notNull(), // processed | unmatched | final | duplicate
});

/** Every email we tried to send, including dry-run and guard-blocked ones. */
export const outbound = pgTable("outbound_emails", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  batchId: text("batch_id"),
  invitationId: integer("invitation_id"),
  toAddr: text("to_addr").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  kind: text("kind").notNull(),
  result: text("result").notNull(), // sent | dry | blocked | failed | capped | sending (reserved, in flight)
  detail: text("detail"),
});

export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  batchId: text("batch_id"),
  invitationId: integer("invitation_id"),
  type: text("type").notNull(),
  message: text("message").notNull(),
  data: jsonb("data"),
}, (t) => [index("events_batch").on(t.batchId)]);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
