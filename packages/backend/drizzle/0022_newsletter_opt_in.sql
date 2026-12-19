-- oxy:deploy-phase=post
-- All senders now filter by briefing. Allow independent opt-ins per language and briefing.
ALTER TABLE "newsletter_subscribers" DROP CONSTRAINT "newsletter_subscribers_email_unique";--> statement-breakpoint
ALTER TABLE "newsletter_subscribers" DROP CONSTRAINT "newsletter_subscribers_rollout";