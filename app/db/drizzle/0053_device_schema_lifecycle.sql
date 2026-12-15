ALTER TABLE "device" DROP CONSTRAINT "device_device_schema_version_id_device_schema_version_id_fk";
--> statement-breakpoint
ALTER TABLE "device_schema" DROP CONSTRAINT "device_schema_owner_user_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "device_schema_version" DROP CONSTRAINT "device_schema_version_created_by_user_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "device_schema" ALTER COLUMN "owner_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "device_schema_version" ALTER COLUMN "created_by_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "device_schema" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_device_schema_version_id_device_schema_version_id_fk" FOREIGN KEY ("device_schema_version_id") REFERENCES "public"."device_schema_version"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "device_schema" ADD CONSTRAINT "device_schema_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "device_schema_version" ADD CONSTRAINT "device_schema_version_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_schema_version_id_idx" ON "device" USING btree ("device_schema_version_id");