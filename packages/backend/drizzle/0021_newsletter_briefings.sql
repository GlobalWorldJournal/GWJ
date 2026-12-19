-- oxy:deploy-phase=pre
-- Existing rows and the previous sender only know morning delivery. Keep evening opt-ins closed until rollout completes.
ALTER TABLE "newsletter_subscribers" ADD COLUMN "briefing" text DEFAULT 'morning' NOT NULL;--> statement-breakpoint
ALTER TABLE "newsletter_subscribers" ADD CONSTRAINT "newsletter_subscribers_edition_unique" UNIQUE("email","language","briefing");--> statement-breakpoint
ALTER TABLE "newsletter_subscribers" ADD CONSTRAINT "newsletter_subscribers_rollout" CHECK ("newsletter_subscribers"."briefing" = 'morning');--> statement-breakpoint
ALTER TABLE "newsletter_subscribers" ADD CONSTRAINT "newsletter_subscribers_briefing_check" CHECK ("newsletter_subscribers"."briefing" IN ('morning', 'evening'));