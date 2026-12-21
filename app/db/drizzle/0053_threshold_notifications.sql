CREATE TABLE "threshold_event" (
	"id" text PRIMARY KEY NOT NULL,
	"rule_id" text NOT NULL,
	"kind" text NOT NULL,
	"time" timestamp (3) with time zone NOT NULL,
	"value" double precision NOT NULL,
	"direction" text NOT NULL,
	"threshold" double precision NOT NULL,
	"unit" text,
	"read_at" timestamp with time zone,
	"email_due" timestamp with time zone,
	"email_attempts" integer DEFAULT 0 NOT NULL,
	"emailed_at" timestamp with time zone,
	CONSTRAINT "threshold_event_rule_id_time_unique" UNIQUE("rule_id","time")
);
--> statement-breakpoint
CREATE TABLE "threshold_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"sensor_id" text NOT NULL,
	"unit" text,
	"direction" text NOT NULL,
	"threshold" double precision NOT NULL,
	"margin" double precision NOT NULL,
	"confirm" boolean NOT NULL,
	"email" boolean NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"phase" text DEFAULT 'normal' NOT NULL,
	"cursor" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "threshold_rule_user_id_sensor_id_unique" UNIQUE("user_id","sensor_id")
);
--> statement-breakpoint
ALTER TABLE "threshold_event" ADD CONSTRAINT "threshold_event_rule_id_threshold_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."threshold_rule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threshold_rule" ADD CONSTRAINT "threshold_rule_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threshold_rule" ADD CONSTRAINT "threshold_rule_sensor_id_sensor_id_fk" FOREIGN KEY ("sensor_id") REFERENCES "public"."sensor"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "threshold_email_idx" ON "threshold_event" USING btree ("email_due");--> statement-breakpoint
CREATE INDEX "threshold_sensor_idx" ON "threshold_rule" USING btree ("sensor_id");