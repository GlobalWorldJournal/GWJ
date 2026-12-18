-- oxy:deploy-phase=pre
CREATE TABLE "engagement_daily" (
	"day" date NOT NULL,
	"language" text NOT NULL,
	"source" text NOT NULL,
	"event" text NOT NULL,
	"count" bigint NOT NULL,
	CONSTRAINT "engagement_daily_day_language_source_event_pk" PRIMARY KEY("day","language","source","event"),
	CONSTRAINT "engagement_daily_language_check" CHECK ("engagement_daily"."language" IN ('en', 'es', 'fr')),
	CONSTRAINT "engagement_daily_source_check" CHECK ("engagement_daily"."source" IN ('instagram', 'threads', 'telegram', 'newsletter', 'search', 'other')),
	CONSTRAINT "engagement_daily_event_check" CHECK ("engagement_daily"."event" IN ('open', 'read', 'next', 'signup')),
	CONSTRAINT "engagement_daily_count_check" CHECK ("engagement_daily"."count" > 0)
);
